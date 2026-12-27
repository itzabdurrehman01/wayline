import type { Express, Request } from 'express'
import { z } from 'zod'
import { tellBooking, tellUser } from './tell.ts'
import { assertQueueAccess, requireRole } from './auth.ts'
import { findFiles, identity, joinFiles, saveIdentity } from './files.ts'
import { findPerson } from './people.ts'
import { getTicket } from './queue.ts'
import { background, broadcast, refreshPatient } from './realtime.ts'
import * as records from './records.ts'
import { TESTS } from './tests.ts'
import { day, id, name, phone, time } from './validate.ts'

export function recordRoutes(app: Express) {
  const care = requireRole('nurse', 'staff'), desk = requireRole('reception', 'admin'), patient = requireRole('patient')
  const refresh = async (where: { visit: number } | { file: number }) => {
    const { queueIds, owner } = await records.touched(where)
    await broadcast({ queueIds })
    refreshPatient(owner)
  }
  const nothing = {}

  // ---- Reception: who the patient is, never their health ----
  app.get('/api/staff/files', desk, async (req, res) => {
    const text = z.string().trim().max(80).parse(req.query.q ?? '')
    res.json(text.length < 2 ? [] : await findFiles(text))
  })
  app.get('/api/staff/tickets/:id/file', desk, async (req, res) => { res.json(await identity(id.parse(req.params.id))) })
  app.post('/api/staff/tickets/:id/file', desk, async (req, res) => {
    const { queueIds, owner } = await joinFiles(id.parse(req.params.id), z.object({ fileId: id }).parse(req.body).fileId)
    await broadcast({ queueIds })
    refreshPatient(owner)
    res.json(nothing)
  })
  app.put('/api/staff/files/:id', desk, async (req, res) => {
    const fileId = id.parse(req.params.id)
    await saveIdentity(fileId, { ...z.object({ name, phone }).parse(req.body), ...records.detailsBody.parse(req.body) })
    await refresh({ file: fileId })
    res.json(nothing)
  })

  // ---- Doctors, nurses, laboratory and pharmacy ----
  app.get('/api/care/tests', care, (_req, res) => { res.json(Object.entries(TESTS).map(([key, t]) => ({ key, ...t }))) })
  app.get('/api/care/waiting', requireRole('nurse'), async (_req, res) => { res.json(await records.nurseList()) })
  app.get('/api/care/queues/:id', requireRole('staff'), async (req, res) => {
    const queueId = id.parse(req.params.id)
    await assertQueueAccess(req.user, queueId)
    res.json(await records.queueWork(queueId))
  })
  app.get('/api/care/files/:id', care, async (req, res) => { res.json(await records.readFile(req.user, id.parse(req.params.id))) })
  const onFile = (path: string, method: 'post' | 'put' | 'delete', work: (req: Request, fileId: number) => Promise<unknown>) => app[method](`/api/care/files/:id${path}`, care, async (req, res) => {
    const fileId = id.parse(req.params.id)
    await work(req, fileId)
    await refresh({ file: fileId })
    res.json(await records.readFile(req.user, fileId))
  })
  const blood = z.object({ bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).nullable().default(null) })
  onFile('/details', 'put', (req, f) => records.staffDetails(req.user, f, records.detailsBody.parse(req.body), blood.parse(req.body).bloodGroup))
  onFile('/vitals', 'post', (req, f) => records.addVitals(req.user, f, records.vitalsBody.parse(req.body)))
  onFile('/notes', 'post', (req, f) => records.staffNote(req.user, f, records.noteBody.parse(req.body)))
  onFile('/notes/:note', 'delete', (req, f) => records.removeNote(req.user, f, id.parse(req.params.note)))

  const doctor = requireRole('staff')
  app.put('/api/care/tickets/:id/consultation', doctor, async (req, res) => {
    await records.saveConsultation(req.user, id.parse(req.params.id), records.consultationBody.parse(req.body))
    res.json(nothing) // saved as the doctor types, so nobody else's screen is disturbed
  })
  const ticketFile = async (ticketId: number) => refresh({ visit: (await getTicket(ticketId)).visit_id })
  app.post('/api/care/tickets/:id/prescriptions', doctor, async (req, res) => {
    const ticketId = id.parse(req.params.id)
    const warning = await records.prescribe(req.user, ticketId, records.prescriptionBody.parse(req.body))
    if (!warning) await ticketFile(ticketId)
    res.json({ saved: !warning, warning })
  })
  app.post('/api/care/tickets/:id/tests', doctor, async (req, res) => {
    const ticketId = id.parse(req.params.id)
    await records.orderTests(req.user, ticketId, z.object({ tests: z.array(z.string().refine((t) => t in TESTS, 'That test isn’t on the list.')).min(1, 'Choose a test.').max(20) }).parse(req.body).tests)
    await ticketFile(ticketId)
    res.json(nothing)
  })
  app.post('/api/care/tickets/:id/follow-up', doctor, async (req, res) => {
    const { bookingId, ...change } = await records.followUp(req.user, id.parse(req.params.id), z.object({ day, time }).parse(req.body))
    await broadcast(change)
    background(tellBooking(bookingId, 'booked'))
    await ticketFile(id.parse(req.params.id))
    res.json(nothing)
  })
  app.delete('/api/care/:what/:id', doctor, async (req, res) => {
    const what = z.enum(['prescriptions', 'tests']).parse(req.params.what)
    await refresh({ visit: await records.withdraw(req.user, what === 'tests' ? 'lab_orders' : 'prescriptions', id.parse(req.params.id)) })
    res.json(nothing)
  })
  const note = z.string().trim().max(300).default('')
  app.post('/api/care/tests/:id/result', doctor, async (req, res) => {
    const body = z.object({ values: z.record(z.string().max(60), z.string().max(40)), note, correct: z.boolean().default(false) }).parse(req.body)
    const done = await records.saveResult(req.user, id.parse(req.params.id), body.values, body.note, body.correct)
    await refresh(done)
    if (done.owner) background(tellUser(done.owner, body.correct ? 'corrected' : 'result', { person: done.person }))
    res.json(nothing)
  })
  app.post('/api/care/prescriptions/:id/handled', doctor, async (req, res) => {
    const body = z.object({ given: z.boolean(), note, packs: z.number().int().min(1, 'Enter at least 1 pack.').max(50).default(1) }).parse(req.body)
    await refresh(await records.dispense(req.user, id.parse(req.params.id), body.given, body.note, body.packs))
    res.json(nothing)
  })

  // ---- The patient's own record ----
  const member = id.nullish()
  const personIn = (req: Request) => findPerson(req.user, member.parse((req.method === 'GET' || req.method === 'DELETE' ? req.query.member : req.body?.memberId) || null))
  app.get('/api/my/health', patient, async (req, res) => { res.json(await records.readHealth(req.user, await personIn(req))) })
  const mine = (path: string, method: 'post' | 'put' | 'delete', work: (req: Request, fileId: number) => Promise<unknown>) => app[method](`/api/my/health${path}`, patient, async (req, res) => {
    const person = await personIn(req), fileId = await records.ownFile(req.user, person)
    await work(req, fileId)
    await refresh({ file: fileId })
    res.json(await records.readHealth(req.user, person))
  })
  mine('/details', 'put', (req, f) => records.saveDetails(f, records.detailsBody.parse(req.body)))
  mine('/notes', 'post', (req, f) => records.addNote(req.user, f, records.noteBody.parse(req.body)))
  mine('/notes/:note', 'delete', (req, f) => records.removeNote(req.user, f, id.parse(req.params.note)))

  app.get('/api/admin/file-views', requireRole('admin'), async (_req, res) => { res.json(await records.recentViews()) })
}

