import cors from 'cors'
import express, { type ErrorRequestHandler, type Request } from 'express'
import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import helmet from 'helmet'
import { z } from 'zod'
import * as setup from './admin.ts'
import { assertQueueAccess, checkPassword, hashPassword, requireRole, signToken, type User } from './auth.ts'
import { config } from './config.ts'
import { pool } from './db.ts'
import { DEMO_ROLES, demoUser } from './demo.ts'
import { HttpError } from './errors.ts'
import * as queue from './queue.ts'
import { readInsights, recentActivity } from './insights.ts'
import { announce, background, broadcast, disconnectUser, notify, refreshPatient } from './realtime.ts'
import * as booking from './appointments.ts'
import { assertKiosk, hospitalBody, hospitalInfo, kioskCode, newKioskCode, saveHospital } from './hospital.ts'
import { addPerson, findPerson, listPeople, removePerson } from './people.ts'
import { billingRoutes } from './billing-routes.ts'
import { recordRoutes } from './records-routes.ts'
import { resetPassword, sendResetCode } from './reset.ts'
import { serveSites } from './static.ts'
import { email, id, name, password, phone, day, time } from './validate.ts'

// 15-minute limits per visitor.
const limitBy = (limit: number, error: string, skipSuccessfulRequests = false) => rateLimit({
  windowMs: 15 * 60_000, limit, skipSuccessfulRequests, standardHeaders: true, legacyHeaders: false, message: { error },
  keyGenerator: (req: Request) => ipKeyGenerator((config.clientIpHeader && req.get(config.clientIpHeader)) || req.ip || ''),
})

export function createApp(demo = config.demo) {
  const app = express()
  app.set('trust proxy', config.trustProxy)
  // HTTPS is the host's job. Forcing it here would break http://localhost.
  app.use(helmet({ contentSecurityPolicy: { directives: {
    upgradeInsecureRequests: null,
    // In a browser, the patient app's QR scanner fetches its decoder from here.
    connectSrc: ["'self'", 'https://fastly.jsdelivr.net'],
    scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
  } } }), cors({ origin: config.webOrigins }), express.json({ limit: '20kb' }))
  const loginLimit = limitBy(20, 'Too many attempts. Try again in 15 minutes.', true)

  app.get('/api/health', async (_req, res) => { await pool.query('SELECT 1'); res.json({ ok: true }) })

  app.get('/api/config', async (_req, res) => { res.json({ demo, ...(demo && { kiosk: await kioskCode() }) }) })
  app.get('/api/hospital', async (_req, res) => { res.json(await hospitalInfo()) })

  if (demo) {
    const off = () => { throw new HttpError(403, 'This is switched off in the public demo.') }
    app.post(['/api/auth/register', '/api/auth/forgot', '/api/auth/reset'], off)
    app.use('/api/admin', (req, _res, next) => req.method === 'GET' ? next() : off())
    const demoLimit = limitBy(60, 'The demo is busy. Try again in 15 minutes.')
    app.post('/api/auth/demo', demoLimit, async (req, res) => {
      const { user, version } = await demoUser(z.object({ role: z.enum(DEMO_ROLES) }).parse(req.body).role)
      res.json({ token: signToken(user, version), user })
    })
  }

  // ---- Accounts ----
  app.post('/api/auth/register', loginLimit, async (req, res) => {
    const body = z.object({ name, email, phone, password }).parse(req.body)
    const { rows: [user] } = await pool.query(
      `INSERT INTO users (name, email, phone, password_hash, role) VALUES ($1, $2, $3, $4, 'patient')
       ON CONFLICT (email) DO NOTHING RETURNING id, name, email, phone, role`,
      [body.name, body.email, body.phone, await hashPassword(body.password)])
    if (!user) throw new HttpError(409, 'That email already has an account. Log in instead.')
    res.status(201).json({ token: signToken(user, 0), user })
  })
  app.post('/api/auth/login', loginLimit, async (req, res) => {
    const body = z.object({ email, password: z.string() }).parse(req.body)
    const { rows: [row] } = await pool.query('SELECT * FROM users WHERE email = $1 AND active', [body.email])
    if (!row || !(await checkPassword(body.password, row.password_hash))) throw new HttpError(401, 'That email and password don’t match.')
    const user: User = { id: row.id, name: row.name, email: row.email, phone: row.phone, role: row.role }
    res.json({ token: signToken(user, row.token_version), user })
  })
  const forgotLimit = limitBy(10, 'Too many attempts. Try again in 15 minutes.')
  // Answers the same, and as fast, whether or not the address has an account.
  app.post('/api/auth/forgot', forgotLimit, (req, res) => {
    background(sendResetCode(z.object({ email }).parse(req.body).email))
    res.json({})
  })
  app.post('/api/auth/reset', loginLimit, async (req, res) => {
    const body = z.object({ email, code: z.string().trim(), password }).parse(req.body)
    disconnectUser(await resetPassword(body.email, body.code, body.password))
    res.json({})
  })
  app.get('/api/auth/me', requireRole(), (req, res) => { res.json(req.user) })

  // ---- Public ----
  app.get('/api/departments', async (_req, res) => { res.json(await queue.listDepartments()) })
  app.get('/api/display/:id', async (req, res) => { res.json(await queue.displayBoard(id.parse(req.params.id))) })

  app.get('/api/queues/:id/slots', async (req, res) => { res.json(await booking.freeSlots(id.parse(req.params.id))) })
  app.get('/api/map', async (_req, res) => { res.json(await queue.hospitalMap()) })
  app.post('/api/kiosk/:code', limitBy(150, 'The kiosk is busy. Please go to reception.'), async (req, res) => {
    await assertKiosk(req.params.code as string)
    const { queueId, ...patientDetails } = z.object({ queueId: id, name, phone }).parse(req.body)
    const change = await queue.addWalkIn(null, queueId, patientDetails)
    await announce(change)
    const { rows: [v] } = await pool.query('SELECT v.code FROM visits v JOIN tickets t ON t.visit_id = v.id WHERE t.id = $1', [change.ticketId])
    const visit = await queue.trackVisit(v.code)
    res.status(201).json({ code: v.code, token: visit.active.token, ahead: visit.active.ahead, wait: visit.active.wait })
  })
  const code = z.string().regex(/^[0-9a-f]{32}$/, 'That link isn’t valid.')
  app.get('/api/track/:code', async (req, res) => { res.json(await queue.trackVisit(code.parse(req.params.code))) })
  app.post('/api/track/:code/feedback', async (req, res) => {
    const { rating } = z.object({ rating: z.number().int().min(1).max(5) }).parse(req.body)
    res.json(await queue.rateVisit(code.parse(req.params.code), rating))
  })

  // ---- Patients ----
  const patient = requireRole('patient')
  // Every request can be for someone else on the account: ?member=3 or { memberId: 3 }.
  const memberId = id.nullish()
  const personIn = async (req: Request) => findPerson(req.user, req.method === 'GET' ? memberId.parse(req.query.member || null) : memberId.parse(req.body?.memberId))
  const visitOf = async (req: Request) => queue.currentVisit(req.user.id, (await personIn(req)).memberId)
  app.get('/api/my/people', patient, async (req, res) => { res.json(await listPeople(req.user)) })
  app.post('/api/my/people', patient, async (req, res) => {
    const added = await addPerson(req.user, z.object({ name }).parse(req.body).name)
    res.status(201).json({ id: added, people: await listPeople(req.user) })
  })
  app.delete('/api/my/people/:id', patient, async (req, res) => { await removePerson(req.user, id.parse(req.params.id)); res.json(await listPeople(req.user)) })
  app.get('/api/my/visit', patient, async (req, res) => { res.json(await visitOf(req)) })
  app.get('/api/my/history', patient, async (req, res) => { res.json(await queue.visitHistory(req.user.id)) })
  app.post('/api/my/push-token', patient, async (req, res) => {
    const { token } = z.object({ token: z.string().regex(/^Expo(nent)?PushToken\[.+\]$/).max(200) }).parse(req.body)
    await pool.query('INSERT INTO push_tokens VALUES ($1, $2) ON CONFLICT (token) DO UPDATE SET user_id = $2', [token, req.user.id])
    res.sendStatus(204)
  })
  app.delete('/api/my/push-token', patient, async (req, res) => {
    const { token } = z.object({ token: z.string().max(200) }).parse(req.body)
    await pool.query('DELETE FROM push_tokens WHERE token = $1 AND user_id = $2', [token, req.user.id])
    res.sendStatus(204)
  })
  app.post('/api/my/join', patient, async (req, res) => {
    const { queueId } = z.object({ queueId: id }).parse(req.body)
    await announce(await queue.joinQueue(req.user, queueId, await personIn(req)))
    res.status(201).json(await visitOf(req))
  })
  app.post('/api/my/scan', patient, async (req, res) => {
    const { code } = z.object({ code: z.string().max(200) }).parse(req.body)
    await announce(await queue.scan(req.user, code, await personIn(req)))
    res.json(await visitOf(req))
  })
  app.post('/api/my/leave', patient, async (req, res) => {
    const { ticketId } = z.object({ ticketId: id }).parse(req.body)
    const ticket = await queue.getTicket(ticketId)
    if (ticket.patient_id !== req.user.id) throw new HttpError(404, 'That token isn’t yours.')
    await announce(await queue.act(req.user, ticketId, 'leave'))
    res.json(await queue.currentVisit(req.user.id, ticket.member_id))
  })

  const when = z.object({ day, time })
  const mine = async (req: Request) => {
    const found = await booking.getBooking(id.parse(req.params.id))
    if (found.patient_id !== req.user.id) throw new HttpError(404, 'That appointment isn’t yours.')
    return found
  }
  app.get('/api/my/appointments', patient, async (req, res) => { res.json(await booking.myAppointments(req.user.id, (await personIn(req)).memberId)) })
  app.post('/api/my/appointments', patient, async (req, res) => {
    const { queueId, ...w } = when.extend({ queueId: id }).parse(req.body)
    const { rowCount } = await pool.query('SELECT 1 FROM queues q JOIN departments d ON d.id = q.department_id WHERE q.id = $1 AND d.self_join', [queueId])
    if (!rowCount) throw new HttpError(403, 'You need a referral for this department.')
    const person = await personIn(req)
    await announce(await booking.book(req.user, queueId, { patientId: req.user.id, ...person, phone: req.user.phone }, w))
    res.status(201).json(await booking.myAppointments(req.user.id, person.memberId))
  })
  app.post('/api/my/appointments/:id/:action', patient, async (req, res) => {
    const action = z.enum(['move', 'late', 'cancel']).parse(req.params.action)
    const b = await mine(req)
    await announce(action === 'move' ? await booking.move(req.user, b, when.parse(req.body))
      : action === 'late' ? await booking.runLate(req.user, b, z.object({ minutes: z.number().int().min(5).max(30) }).parse(req.body).minutes)
      : await booking.cancel(req.user, b))
    res.json(await booking.myAppointments(req.user.id, b.member_id))
  })

  recordRoutes(app)
  billingRoutes(app, demo)

  // ---- Staff ----
  const staff = requireRole('reception', 'staff', 'admin')
  app.get('/api/staff/queues', staff, async (req, res) => {
    const { rows } = await pool.query(
      `SELECT q.id, q.name, q.prefix, d.id AS "departmentId", d.name AS department, d.color FROM queues q JOIN departments d ON d.id = q.department_id
       WHERE q.archived_at IS NULL AND ($2 OR EXISTS (SELECT 1 FROM staff_queues s WHERE s.queue_id = q.id AND s.user_id = $1)) ORDER BY d.id, q.id`,
      [req.user.id, req.user.role !== 'staff'])
    res.json(rows)
  })
  app.get('/api/staff/search', staff, async (req, res) => {
    const text = z.string().trim().max(80).parse(req.query.q ?? '')
    res.json(text.length < 2 ? [] : await queue.searchPatients(req.user, text))
  })
  app.get('/api/staff/kiosk', requireRole('reception', 'admin'), async (_req, res) => { res.json({ code: await kioskCode() }) })
  app.use('/api/staff/queues/:id', staff, async (req, _res, next) => {
    await assertQueueAccess(req.user, id.parse(req.params.id))
    next()
  })
  app.get('/api/staff/queues/:id', async (req, res) => { res.json(await queue.queueBoard(id.parse(req.params.id))) })
  app.get('/api/staff/queues/:id/qr', async (req, res) => {
    const { rows: [row] } = await pool.query('SELECT qr_token AS code FROM queues WHERE id = $1', [id.parse(req.params.id)])
    if (!row) throw new HttpError(404, 'That queue doesn’t exist.')
    res.json(row)
  })
  app.post('/api/staff/queues/:id/walk-in', requireRole('reception', 'admin'), async (req, res) => {
    const body = z.object({ name, phone, fileId: id.optional(), priorityReason: z.string().trim().max(120).optional().transform((v) => v || undefined) }).parse(req.body)
    const queueId = id.parse(req.params.id)
    const change = await queue.addWalkIn(req.user, queueId, body)
    await announce(change)
    const board = await queue.queueBoard(queueId)
    const ticket = board.tickets.find((t: { id: number }) => t.id === change.ticketId)
    res.status(201).json({ token: ticket?.token, code: ticket?.code, board })
  })
  app.post('/api/staff/queues/:id/call-next', async (req, res) => {
    const { counterId } = z.object({ counterId: id }).parse(req.body)
    const queueId = id.parse(req.params.id)
    await announce(await queue.callNext(req.user, queueId, counterId), 'called')
    res.json(await queue.queueBoard(queueId))
  })
  app.post('/api/staff/queues/:id/status', async (req, res) => {
    const { status } = z.object({ status: z.enum(['open', 'paused', 'closed']) }).parse(req.body)
    const queueId = id.parse(req.params.id)
    await announce(await queue.setQueueStatus(req.user, queueId, status))
    if (status === 'paused') {
      const { rows } = await pool.query(
        `SELECT t.patient_id, q.name FROM tickets t JOIN queues q ON q.id = t.queue_id
         WHERE q.id = $1 AND t.day = current_date AND t.status = 'waiting' AND t.patient_id IS NOT NULL`, [queueId])
      for (const r of rows) background(notify(r.patient_id, 'Your queue is paused', `${r.name} is delayed. You keep your place.`))
    }
    res.json(await queue.queueBoard(queueId))
  })
  app.post('/api/staff/queues/:id/arrival', async (req, res) => {
    const body = z.object({ arrived: z.boolean(), lateMinutes: z.number().int().min(0).max(300).default(0) }).parse(req.body)
    const queueId = id.parse(req.params.id)
    const before = (await queue.queueBoard(queueId)).arrival
    if (!before) throw new HttpError(409, 'This queue doesn’t track arrivals.')
    await announce(await queue.setArrival(req.user, queueId, body))
    if (body.arrived ? !before.arrived : body.lateMinutes > 0 && body.lateMinutes !== before.lateMinutes) {
      const { rows } = await pool.query(
        `SELECT t.patient_id, q.name FROM tickets t JOIN queues q ON q.id = t.queue_id
         WHERE q.id = $1 AND t.day = current_date AND t.status = 'waiting' AND t.patient_id IS NOT NULL`, [queueId])
      for (const r of rows) background(body.arrived
        ? notify(r.patient_id, `${r.name} has arrived`, 'Patients are being seen now.')
        : notify(r.patient_id, `${r.name} is running late`, `Expect a delay of about ${body.lateMinutes} minutes. You keep your place.`))
    }
    res.json(await queue.queueBoard(queueId))
  })
  app.post('/api/staff/queues/:id/move', async (req, res) => {
    const { to, ticketIds } = z.object({ to: id, ticketIds: z.array(id).min(1).max(200).optional() }).parse(req.body)
    const queueId = id.parse(req.params.id)
    const { moved, ...change } = await queue.moveTickets(req.user, queueId, to, ticketIds)
    await announce(change)
    const { rows } = await pool.query(
      `SELECT t.patient_id, q.name, q.prefix || '-' || lpad(t.number::text, 3, '0') AS token, (SELECT name FROM members m WHERE m.id = t.member_id) AS person
       FROM tickets t JOIN queues q ON q.id = t.queue_id WHERE t.id = ANY($1) AND t.patient_id IS NOT NULL`, [moved])
    for (const r of rows) background(notify(r.patient_id, `${r.person ? `${r.person} is` : 'You’re'} now with ${r.name}`, `The new token is ${r.token}. You don’t need to do anything.`))
    res.json(await queue.queueBoard(queueId))
  })
  app.post('/api/staff/queues/:id/appointments', requireRole('reception', 'admin'), async (req, res) => {
    const { name: patientName, phone: patientPhone, ...w } = z.object({ name, phone, day, time }).parse(req.body)
    const queueId = id.parse(req.params.id)
    await announce(await booking.book(req.user, queueId, { patientId: null, name: patientName, phone: patientPhone }, w))
    res.status(201).json(await queue.queueBoard(queueId))
  })
  app.post('/api/staff/appointments/:id/:action', staff, async (req, res) => {
    const action = z.enum(['arrive', 'cancel']).parse(req.params.action)
    const b = await booking.getBooking(id.parse(req.params.id))
    await assertQueueAccess(req.user, b.queue_id)
    await announce(action === 'arrive' ? await booking.arrive(req.user, b.id) : await booking.cancel(req.user, b))
    if (action === 'cancel' && b.patient_id) background(notify(b.patient_id, b.member_id ? `${b.patient_name}’s appointment was cancelled` : 'Your appointment was cancelled', `${b.queue}, ${b.day} at ${b.time}. Book another time in the app, or call the hospital.`))
    refreshPatient(b.patient_id)
    res.json(await queue.queueBoard(b.queue_id))
  })
  app.post('/api/staff/tickets/:id/:action', staff, async (req, res) => {
    const action = z.enum(['check-in', 'recall', 'start', 'complete', 'skip', 'restore', 'no-show']).parse(req.params.action)
    const body = z.object({ route: z.array(id).max(6).optional(), advice: z.string().trim().max(500, 'Keep the advice under 500 characters.').optional() }).parse(req.body ?? {})
    const ticketId = id.parse(req.params.id)
    const { queue_id: queueId } = await queue.getTicket(ticketId)
    await assertQueueAccess(req.user, queueId)
    await announce(await queue.act(req.user, ticketId, action, body.route, body.advice), action)
    res.json(await queue.queueBoard(queueId))
  })

  // ---- Administration ----
  const admin = requireRole('admin')
  app.get('/api/admin/overview', admin, async (_req, res) => {
    const { rows: queues } = await pool.query(
      `SELECT q.id, q.name, d.name AS department, d.color, q.status,
              count(t.id) FILTER (WHERE t.status = 'waiting') AS waiting, count(t.id) FILTER (WHERE t.status = 'done') AS served,
              count(t.id) FILTER (WHERE t.status = 'no_show') AS "noShows",
              round(avg(extract(epoch FROM t.called_at - t.joined_at) / 60) FILTER (WHERE t.status = 'done')) AS "averageWait"
       FROM queues q JOIN departments d ON d.id = q.department_id LEFT JOIN tickets t ON t.queue_id = q.id AND t.day = current_date
       WHERE q.archived_at IS NULL GROUP BY q.id, d.id ORDER BY d.id, q.id`)
    res.json({ queues })
  })
  app.get('/api/admin/insights', admin, async (req, res) => {
    const days = z.coerce.number().refine((n) => [7, 30, 90].includes(n), 'Choose 7, 30 or 90 days.').parse(req.query.days ?? 30)
    res.json(await readInsights(days))
  })
  app.get('/api/admin/activity', admin, async (_req, res) => { res.json(await recentActivity()) })
  app.get('/api/admin/setup', admin, async (_req, res) => { res.json(await setup.readSetup()) })
  app.put('/api/admin/hospital', admin, async (req, res) => { await saveHospital(hospitalBody.parse(req.body)); res.json({}) })
  app.post('/api/admin/kiosk', admin, async (_req, res) => { await newKioskCode(); res.json({}) })
  app.post('/api/admin/days', admin, async (req, res) => {
    const body = z.object({
      queueIds: z.array(id).min(1, 'Choose at least one queue.').max(200), day, opens: time.nullable(), closes: time.nullable(),
      note: z.string().trim().max(80).default(''), cancelBooked: z.boolean().default(false),
    }).refine((b) => (b.opens === null) === (b.closes === null) && (b.opens === null || b.closes! > b.opens), 'Closing time must be after opening time.').parse(req.body)
    if ((await pool.query('SELECT $1::date < current_date AS past', [body.day])).rows[0].past) throw new HttpError(400, 'Choose today or a later day.')
    const { inTheWay, cancelled } = await booking.changeDay(req.user, body)
    if (!inTheWay) await announce({ queueIds: body.queueIds })
    for (const b of cancelled) if (b.patient_id) {
      background(notify(b.patient_id, b.member_id ? `${b.patient_name}’s appointment was cancelled` : 'Your appointment was cancelled', `${b.queue} isn’t available on ${b.day} at ${b.time}. Book another time in the app.`))
      refreshPatient(b.patient_id)
    }
    res.json({ saved: !inTheWay, inTheWay, toCall: cancelled.filter((b) => !b.patient_id).length })
  })
  app.delete('/api/admin/days/:queueId/:day', admin, async (req, res) => {
    const queueId = id.parse(req.params.queueId)
    await booking.restoreDay(req.user, queueId, day.parse(req.params.day))
    await announce({ queueIds: [queueId] })
    res.json({})
  })
  app.post('/api/admin/departments', admin, async (req, res) => { res.status(201).json({ id: await setup.saveDepartment(null, setup.departmentBody.parse(req.body)) }) })
  app.put('/api/admin/departments/:id', admin, async (req, res) => { res.json({ id: await setup.saveDepartment(id.parse(req.params.id), setup.departmentBody.parse(req.body)) }) })
  app.delete('/api/admin/departments/:id', admin, async (req, res) => { await setup.removeDepartment(id.parse(req.params.id)); res.json({}) })

  app.post('/api/admin/queues', admin, async (req, res) => { res.status(201).json({ id: await setup.saveQueue(null, setup.queueBody.parse(req.body)) }) })
  app.put('/api/admin/queues/:id', admin, async (req, res) => {
    const queueId = await setup.saveQueue(id.parse(req.params.id), setup.queueBody.parse(req.body))
    await broadcast({ queueIds: [queueId] })
    res.json({ id: queueId })
  })
  app.delete('/api/admin/queues/:id', admin, async (req, res) => { await setup.removeQueue(id.parse(req.params.id)); res.json({}) })

  app.post('/api/admin/staff', admin, async (req, res) => { res.status(201).json({ id: (await setup.saveStaff(req.user, null, setup.staffBody.parse(req.body))).id }) })
  app.put('/api/admin/staff/:id', admin, async (req, res) => {
    const saved = await setup.saveStaff(req.user, id.parse(req.params.id), setup.staffBody.parse(req.body))
    if (saved.signedOut) disconnectUser(saved.id)
    res.json({ id: saved.id })
  })
  app.delete('/api/admin/staff/:id', admin, async (req, res) => {
    const userId = id.parse(req.params.id)
    await setup.removeStaff(req.user, userId)
    disconnectUser(userId)
    res.json({})
  })

  app.use('/api', () => { throw new HttpError(404, 'Not found.') })
  serveSites(app)

  const CONFLICTS: Record<string, string> = {
    one_active_ticket_per_patient: 'This person is already in a queue. Leave it before joining another.',
    one_patient_per_counter: 'Finish with the current patient first.',
    one_booking_per_slot: 'Someone has just booked that time. Choose another.',
    one_booking_per_patient_day: 'This person already has an appointment here that day.',
    one_open_shift: 'Your cash drawer is already open.',
    one_note_per_name: 'That’s already in the file.',
    one_file_per_person: 'This person already has a file.',
    users_email_key: 'That email already has an account.',
    departments_name_key: 'A department with that name already exists.',
    queues_prefix_key: 'Another queue already uses that token prefix.',
    counters_queue_id_name_key: 'Each room needs a different name.',
  }
  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message })
    if (err instanceof z.ZodError) return void res.status(400).json({ error: err.issues[0].message })
    if (err.code === '23505') return void res.status(409).json({ error: CONFLICTS[err.constraint] ?? 'That already exists.' })
    if (err.code === '23503') return void res.status(400).json({ error: 'That refers to something that doesn’t exist.' })
    if (err.status >= 400 && err.status < 500) return void res.status(err.status).json({ error: 'The request couldn’t be read.' })
    console.error(err)
    res.status(500).json({ error: 'Something went wrong on the server. Try again.' })
  }
  app.use(onError)
  return app
}
