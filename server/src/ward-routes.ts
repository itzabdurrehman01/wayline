import type { Express, Request } from 'express'
import { z } from 'zod'
import { requireRole } from './auth.ts'
import { HOUSE, only } from './duty.ts'
import { pool } from './db.ts'
import { findPerson } from './people.ts'
import { background, broadcast, refreshPatient } from './realtime.ts'
import { openFile } from './records.ts'
import { tellUser } from './tell.ts'
import * as theatre from './theatre.ts'
import { TESTS } from './tests.ts'
import { emergencyList, triage, triageBody } from './triage.ts'
import * as visitors from './visitors.ts'
import * as wards from './wards.ts'
import { day, id } from './validate.ts'

export function wardRoutes(app: Express) {
  const care = requireRole('nurse', 'staff'), doctor = requireRole('staff'), admin = requireRole('admin')
  const changed = () => broadcast({ queueIds: [wards.WARDS, HOUSE] })
  const owner = async (stayId: number) => (await pool.query('SELECT f.owner_id FROM stays s JOIN patient_files f ON f.id = s.file_id WHERE s.id = $1', [stayId])).rows[0]?.owner_id ?? null

  // ---- Emergency ----
  app.get('/api/care/emergency', requireRole('nurse'), async (_req, res) => { res.json(await emergencyList()) })
  app.post('/api/care/tickets/:id/triage', care, async (req, res) => {
    await broadcast(await triage(req.user, id.parse(req.params.id), triageBody.parse(req.body)))
    res.json({})
  })

  // ---- Wards ----
  app.get('/api/care/wards', requireRole('nurse', 'staff', 'admin'), async (req, res) => {
    if (req.user.role !== 'admin') await wards.assertWardStaff(req.user)
    res.json(await wards.bedMap(req.user))
  })
  app.get('/api/care/wards/:id', care, async (req, res) => {
    await wards.assertWardStaff(req.user)
    res.json(await wards.wardWork(id.parse(req.params.id)))
  })
  app.post('/api/care/tickets/:id/admit', doctor, async (req, res) => {
    await wards.askForBed(req.user, id.parse(req.params.id), wards.admitBody.parse(req.body))
    await changed()
    res.json({})
  })
  app.post('/api/care/beds/:id', requireRole('nurse'), async (req, res) => {
    await wards.setBed(id.parse(req.params.id), z.object({ state: z.enum(['ready', 'cleaning', 'closed']) }).parse(req.body).state)
    await changed()
    res.json({})
  })
  app.get('/api/care/stays/:id', care, async (req, res) => {
    const stay = await wards.readStay(req.user, id.parse(req.params.id))
    await openFile(req.user, stay.fileId)
    res.json(stay)
  })
  const onStay = (path: string, work: (req: Request, stayId: number) => Promise<unknown>) => app.post(`/api/care/stays/:id/${path}`, care, async (req, res) => {
    const stayId = id.parse(req.params.id)
    const answer = await work(req, stayId)
    await changed()
    refreshPatient(await owner(stayId))
    res.json(answer ?? {})
  })
  onStay('bed', async (req, s) => { await wards.placeInBed(req.user, s, z.object({ bedId: id }).parse(req.body).bedId) })
  onStay('cancel', (req, s) => wards.cancelRequest(req.user, s))
  onStay('take-over', (req, s) => wards.takeOver(req.user, s))
  onStay('medicines', async (req, s) => { const warning = await wards.orderMedicine(req.user, s, wards.medicineBody.parse(req.body)); return { saved: !warning, warning } })
  onStay('tests', (req, s) => wards.orderWardTests(req.user, s, z.object({ tests: z.array(z.string().refine((t) => t in TESTS, 'That test isn’t on the list.')).min(1, 'Choose a test.').max(20) }).parse(req.body).tests))
  app.post('/api/care/ward-medicines/:id/ask', care, async (req, res) => { await wards.askForMore(req.user, id.parse(req.params.id)); await changed(); res.json({}) })
  app.post('/api/care/ward-supplies/:id', doctor, async (req, res) => {
    await only(req.user, 'pharmacy', 'Only the pharmacy can do this.')
    await wards.sendToWard(req.user, id.parse(req.params.id), wards.supplyBody.parse(req.body))
    await changed()
    res.json({})
  })
  onStay('tasks', (req, s) => wards.addTask(req.user, s, wards.taskBody.parse(req.body)))
  onStay('notes', (req, s) => wards.addStayNote(req.user, s, wards.stayNoteBody.parse(req.body)))
  onStay('leave', async (req, s) => {
    const { owner } = await wards.leaveHospital(req.user, s, wards.leaveBody.parse(req.body))
    if (owner) background(tellUser(owner, 'summary', {}))
  })
  app.post('/api/care/ward-medicines/:id/stop', doctor, async (req, res) => { await wards.stopMedicine(req.user, id.parse(req.params.id)); await changed(); res.json({}) })
  app.post('/api/care/ward-medicines/:id/doses', care, async (req, res) => {
    const { warning } = await wards.recordDose(req.user, id.parse(req.params.id), wards.doseBody.parse(req.body))
    if (!warning) await changed()
    res.json({ saved: !warning, warning })
  })
  app.post('/api/care/ward-tasks/:id', care, async (req, res) => {
    await wards.finishTask(req.user, id.parse(req.params.id), z.object({ remove: z.boolean().default(false) }).parse(req.body ?? {}).remove)
    await changed()
    res.json({})
  })

  // ---- Theatres ----
  app.get('/api/care/theatres', care, async (req, res) => {
    await wards.assertWardStaff(req.user)
    res.json(await theatre.theatreDay(req.user, day.parse(req.query.day)))
  })
  app.post('/api/care/operations', doctor, async (req, res) => { await theatre.bookOperation(req.user, theatre.operationBody.parse(req.body)); await changed(); res.status(201).json({}) })
  app.post('/api/care/operations/:id', doctor, async (req, res) => {
    await theatre.endOperation(req.user, id.parse(req.params.id), z.object({ done: z.boolean() }).parse(req.body).done)
    await changed()
    res.json({})
  })

  // ---- Reception: visitors ----
  const desk = requireRole('reception', 'admin')
  app.get('/api/staff/visitors', desk, async (_req, res) => { res.json(await visitors.visitorDesk()) })
  app.post('/api/staff/visitors', desk, async (req, res) => { const pass = await visitors.givePass(req.user, visitors.passBody.parse(req.body)); await changed(); res.status(201).json(pass) })
  app.post('/api/staff/visitors/:id/back', desk, async (req, res) => { await visitors.returnPass(id.parse(req.params.id)); await changed(); res.json({}) })

  app.get('/api/my/stay', requireRole('patient'), async (req, res) => {
    res.json(await wards.myStay(req.user.id, (await findPerson(req.user, id.nullish().parse(req.query.member || null))).memberId))
  })

  // ---- Administration ----
  const setup = (method: 'post' | 'put' | 'delete', path: string, work: (req: Request) => Promise<unknown>) => app[method](`/api/admin/${path}`, admin, async (req, res) => { await work(req); await changed(); res.json(await wards.wardSetup()) })
  app.get('/api/admin/wards', admin, async (_req, res) => { res.json(await wards.wardSetup()) })
  setup('post', 'wards', (req) => wards.saveWard(null, wards.wardBody.parse(req.body)))
  setup('put', 'wards/:id', (req) => wards.saveWard(id.parse(req.params.id), wards.wardBody.parse(req.body)))
  setup('delete', 'wards/:id', (req) => wards.removeWard(id.parse(req.params.id)))
  setup('post', 'theatre-things', (req) => wards.addThing(wards.thingBody.parse(req.body)))
  setup('delete', 'theatre-things/:id', (req) => wards.removeThing(id.parse(req.params.id)))
}
