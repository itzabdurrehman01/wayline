import type { Express, Request } from 'express'
import { z } from 'zod'
import { requireRole } from './auth.ts'
import { HOUSE } from './duty.ts'
import { findPerson } from './people.ts'
import { currentVisit } from './queue.ts'
import { announce, background, broadcast, refreshPatient } from './realtime.ts'
import * as requests from './requests.ts'
import { tellUser } from './tell.ts'
import { day, id } from './validate.ts'
import * as lists from './worklists.ts'

/** What patients ask for, and the page of work behind each portal. */
export function deskRoutes(app: Express) {
  const patient = requireRole('patient'), doctor = requireRole('staff'), desk = requireRole('reception', 'admin'), admin = requireRole('admin')
  const everyone = requireRole('reception', 'nurse', 'cashier', 'staff', 'support', 'admin')
  const personIn = (req: Request) => findPerson(req.user, id.nullish().parse((req.method === 'GET' ? req.query.member : req.body?.memberId) || null))
  const param = (req: Request) => id.parse(req.params.id)
  const changed = () => broadcast({ queueIds: [HOUSE] })

  // ---- Patients ----
  app.get('/api/prices', async (_req, res) => { res.json(await requests.publicPrices()) })
  app.get('/api/my/visits/:id', patient, async (req, res) => { res.json(await requests.readVisit(req.user, param(req))) })
  app.get('/api/my/questions', patient, async (req, res) => { res.json(await requests.myQuestions(req.user)) })
  app.post('/api/my/questions', patient, async (req, res) => {
    await requests.askQuestion(req.user, await personIn(req), requests.questionBody.parse(req.body))
    await changed()
    res.status(201).json(await requests.myQuestions(req.user))
  })
  app.delete('/api/my/questions/:id', patient, async (req, res) => { await requests.takeBack(req.user, param(req)); await changed(); res.json(await requests.myQuestions(req.user)) })
  app.get('/api/my/repeats', patient, async (req, res) => { res.json(await requests.myRepeats(req.user, await personIn(req))) })
  app.post('/api/my/repeats', patient, async (req, res) => {
    const person = await personIn(req)
    await requests.askRepeat(req.user, requests.repeatBody.parse(req.body))
    await changed()
    res.status(201).json(await requests.myRepeats(req.user, person))
  })
  app.post('/api/my/repeats/:id/cancel', patient, async (req, res) => { await requests.cancelRepeat(req.user, param(req)); await changed(); res.json({}) })
  app.post('/api/my/repeats/:id/collect', patient, async (req, res) => {
    const { memberId, ...change } = await requests.collectRepeat(req.user, param(req))
    await announce(change)
    res.status(201).json(await currentVisit(req.user.id, memberId))
  })

  // ---- Answering patients ----
  app.get('/api/staff/questions', desk, async (_req, res) => { res.json(await requests.questionDesk()) })
  app.post('/api/staff/questions/:id/answer', desk, async (req, res) => {
    const owner = await requests.answerQuestion(req.user, param(req), requests.answerBody.parse(req.body).answer)
    await changed()
    refreshPatient(owner)
    background(tellUser(owner, 'answered', {}))
    res.json({})
  })
  app.get('/api/care/repeats', doctor, async (req, res) => { res.json(await requests.repeatDesk(req.user)) })
  app.post('/api/care/repeats/:id', doctor, async (req, res) => {
    const body = requests.decideBody.parse(req.body), done = await requests.decideRepeat(req.user, param(req), body)
    await changed()
    refreshPatient(done.owner)
    background(tellUser(done.owner, body.yes ? 'repeatReady' : 'repeatRefused', { person: done.person }))
    res.json({})
  })

  // ---- Each portal's work ----
  app.get('/api/staff/on-duty', everyone, async (_req, res) => { res.json(await lists.onDuty()) })
  app.get('/api/staff/arrivals', desk, async (_req, res) => { res.json(await lists.arrivals()) })
  app.get('/api/care/round', requireRole('nurse'), async (_req, res) => { res.json(await lists.nursingRound()) })
  app.get('/api/care/results', doctor, async (req, res) => { res.json(await lists.resultsInbox(req.user)) })
  app.get('/api/care/results/:id', doctor, async (req, res) => { res.json(await lists.openResult(req.user, param(req))) })
  app.post('/api/care/results/:id/read', doctor, async (req, res) => { await lists.markRead(req.user, param(req)); res.json({}) })
  app.get('/api/care/emergency-board', requireRole('nurse', 'staff'), async (req, res) => { res.json(await lists.emergencyBoard(req.user)) })
  app.get('/api/care/worklist', doctor, async (req, res) => { res.json(await lists.serviceWork(req.user)) })
  app.get('/api/billing/books', requireRole('cashier'), async (req, res) => { res.json(await lists.cashierBooks(req.user)) })
  app.get('/api/upkeep/machines', requireRole('support', 'admin'), async (_req, res) => { res.json(await lists.machineHistory()) })
  app.get('/api/admin/voice', admin, async (_req, res) => { res.json(await lists.patientVoice()) })
  app.get('/api/admin/audit', admin, async (req, res) => {
    const f = z.object({ actor: id.nullable().catch(null), action: z.string().max(40).default(''), from: day.nullable().catch(null), to: day.nullable().catch(null), limit: z.coerce.number().int().min(1).max(5000).default(100) }).parse({ actor: null, from: null, to: null, ...req.query })
    res.json(await lists.auditTrail(f))
  })
}
