import cors from 'cors'
import express, { type ErrorRequestHandler, type Request } from 'express'
import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import helmet from 'helmet'
import { z } from 'zod'
import * as setup from './admin.ts'
import { assertQueueAccess, checkPassword, hashPassword, requireRole, userById } from './auth.ts'
import { publicKey, subscribe, subscription, unsubscribe } from './browser-alerts.ts'
import { paying } from './checkout.ts'
import { config } from './config.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'
import * as queue from './queue.ts'
import { readInsights, recentActivity } from './insights.ts'
import { announce, background, broadcast, disconnectUser, refreshPatient } from './realtime.ts'
import { earlierTimes, wantEarlier, whoWantsEarlier } from './between.ts'
import { betweenRoutes } from './between-routes.ts'
import * as booking from './appointments.ts'
import { deskRoutes } from './desk-routes.ts'
import { familyRoutes } from './family-routes.ts'
import { calendarFor, calendarPath } from './calendar.ts'
import { clerkHost, wrongPortal } from './clerk.ts'
import { portalRoutes } from './portal-routes.ts'
import { PORTAL_KEYS } from './portals.ts'
import { wardRoutes } from './ward-routes.ts'
import { report } from './problems.ts'
import { requirePermission } from './permissions.ts'
import { runningRoutes } from './running-routes.ts'
import { halfway } from './twostep.ts'
import { houseRoutes } from './house-routes.ts'
import { confirmPhone, sendPhoneCode } from './phones.ts'
import { assertKiosk, hospitalBody, hospitalInfo, kioskCode, newKioskCode, saveHospital } from './hospital.ts'
import { addPerson, findPerson, listPeople, removePerson } from './people.ts'
import { billingRoutes } from './billing-routes.ts'
import { begin, end, endOther, mySessions, renew } from './sessions.ts'
import { describe } from './api-docs.ts'
import { recordRoutes } from './records-routes.ts'
import { scanRoutes } from './scan-routes.ts'
import { resetPassword, sendResetCode } from './reset.ts'
import { serveSites } from './static.ts'
import { tellBooking, tellTicket, tellWaiting, tellUser } from './tell.ts'
import { fullNumber, recentTexts, textsOn } from './texts.ts'
import { saveWording, showCareUrdu, showUrdu, urduNames, wordingSetup } from './wording.ts'
import { email, id, name, password, phone, day, time } from './validate.ts'

// 15-minute limits per visitor.
const limitBy = (limit: number, error: string, skipSuccessfulRequests = false) => rateLimit({
  windowMs: 15 * 60_000, limit, skipSuccessfulRequests, standardHeaders: true, legacyHeaders: false, message: { error },
  keyGenerator: (req: Request) => ipKeyGenerator((config.clientIpHeader && req.get(config.clientIpHeader)) || req.ip || ''),
})

const language = z.enum(['en', 'ur'])
/** How to reach someone added at the desk or kiosk. Texts need a number that can really receive them. */
const contact = { name, phone, language: language.default('en'), texts: z.boolean().default(false) }
function assertTextable(p: { phone?: string | null; texts?: boolean }) {
  if (!p.texts) return
  if (!textsOn()) throw new HttpError(409, 'Text messages aren’t set up at this hospital.')
  if (!p.phone || !fullNumber(p.phone)) throw new HttpError(400, 'To get texts, enter the full phone number with its country code, like +92 300 1234567.')
}

export function createApp(demo = config.demo) {
  const app = express()
  let description: ReturnType<typeof describe> | undefined
  app.set('trust proxy', config.trustProxy)
  const clerkAt = config.clerk && clerkHost(config.clerk.publishableKey), robots = 'https://challenges.cloudflare.com', guards = 'https://*.protect.clerk.com'
  // HTTPS is the host's job. Forcing it here would break http://localhost.
  app.use(helmet({ contentSecurityPolicy: { directives: {
    upgradeInsecureRequests: null,
    // In a browser, the patient app's QR scanner fetches its decoder from here.
    connectSrc: ["'self'", 'https://fastly.jsdelivr.net', ...(clerkAt ? [clerkAt, `${guards}:*`] : [])],
    scriptSrc: ["'self'", "'wasm-unsafe-eval'", ...(clerkAt ? [clerkAt, robots, guards] : [])],
    // Scans are fetched with the reader's login, then shown from memory.
    imgSrc: ["'self'", 'data:', 'blob:', ...(clerkAt ? ['https://img.clerk.com'] : [])],
    ...(clerkAt && { frameSrc: ["'self'", robots, guards], workerSrc: ["'self'", 'blob:'] }),
  } } }), cors({ origin: config.webOrigins }), express.json({ limit: '20kb', verify: (req, _res, buf) => { if (req.url === '/api/payments/safepay') (req as { raw?: Buffer }).raw = buf } }))
  const loginLimit = limitBy(20, 'Too many attempts. Try again in 15 minutes.', true)

  app.get('/api/health', async (_req, res) => { await pool.query('SELECT 1'); res.json({ ok: true }) })

  app.get('/api/config', async (_req, res) => { res.json({ demo, payments: paying(), texts: textsOn(), clerk: config.clerk?.publishableKey ?? null, ...(demo && { kiosk: await kioskCode() }) }) })
  app.get('/api/hospital', async (_req, res) => { res.json(await hospitalInfo()) })
  app.get('/api/names', async (_req, res) => { res.json(await urduNames()) })

  // ---- Accounts ----
  app.post('/api/auth/register', loginLimit, async (req, res) => {
    const body = z.object({ name, email, phone, password }).parse(req.body)
    const { rows: [user] } = await pool.query(
      `INSERT INTO users (name, email, phone, password_hash, role) VALUES ($1, $2, $3, $4, 'patient')
       ON CONFLICT (email) DO NOTHING RETURNING id, role`,
      [body.name, body.email, body.phone, await hashPassword(body.password)])
    if (!user) throw new HttpError(409, 'That email already has an account. Log in instead.')
    res.status(201).json({ ...await begin(req, res, user, 0), user: await userById(user.id) })
  })
  app.post('/api/auth/login', loginLimit, async (req, res) => {
    const body = z.object({ email, password: z.string(), portal: z.enum(PORTAL_KEYS).optional() }).parse(req.body)
    const { rows: [row] } = await pool.query('SELECT * FROM users WHERE email = $1 AND active', [body.email])
    if (!row || !(await checkPassword(body.password, row.password_hash))) throw new HttpError(401, 'That email and password don’t match.')
    const user = (await userById(row.id))!
    if (body.portal && body.portal !== user.portal) return void res.status(409).json({ error: wrongPortal(user), portal: user.portal })
    if (row.totp_on_at) return void res.json({ needsCode: halfway(row.id, row.token_version) })
    res.json({ ...await begin(req, res, row, row.token_version), user })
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
  // Many people can share one address, so this is generous. The code itself can't be guessed.
  app.post('/api/auth/renew', limitBy(600, 'Too many attempts. Try again in 15 minutes.'), async (req, res) => {
    const body = z.object({ who: z.enum(['staff', 'patient']), renew: z.string().max(100).optional() }).parse(req.body)
    res.json(await renew(req, res, body.who, body.renew))
  })
  app.post('/api/auth/logout', requireRole(), async (req, res) => { await end(req, res); res.json({}) })
  app.get('/api/auth/sessions', requireRole(), async (req, res) => { res.json(await mySessions(req)) })
  app.delete('/api/auth/sessions/:id', requireRole(), async (req, res) => { await endOther(req, id.parse(req.params.id)); disconnectUser(req.user.id); res.json(await mySessions(req)) })
  app.get('/api/openapi.json', (_req, res) => { res.json(description ??= describe(app)) })

  portalRoutes(app, loginLimit)
  deskRoutes(app)

  // ---- Public ----
  app.get('/api/departments', async (_req, res) => { res.json(await queue.listDepartments()) })
  app.get('/api/display/:id', async (req, res) => { res.json(await queue.displayBoard(id.parse(req.params.id))) })

  app.get('/api/queues/:id/slots', async (req, res) => { res.json(await booking.freeSlots(id.parse(req.params.id))) })
  app.get('/api/map', async (_req, res) => { res.json(await queue.hospitalMap()) })
  app.post('/api/kiosk/:code', limitBy(150, 'The kiosk is busy. Please go to reception.'), async (req, res) => {
    await assertKiosk(req.params.code as string)
    const { queueId, ...patientDetails } = z.object({ queueId: id, ...contact }).parse(req.body)
    assertTextable(patientDetails)
    const change = await queue.addWalkIn(null, queueId, patientDetails)
    await announce(change)
    if (patientDetails.texts) background(tellTicket(change.ticketId!, 'joined'))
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
  // Every text carries this link, so whoever gets them by mistake can end them too.
  app.post('/api/track/:code/texts-off', async (req, res) => {
    const link = code.parse(req.params.code)
    await pool.query('UPDATE visits SET texts = false WHERE id = $1', [(await queue.trackVisit(link)).id])
    res.json(await queue.trackVisit(link))
  })

  // ---- Patients ----
  const patient = requireRole('patient')
  // Every request can be for someone else on the account: ?member=3 or { memberId: 3 }.
  const memberId = id.nullish()
  const personIn = async (req: Request) => findPerson(req.user, req.method === 'GET' ? memberId.parse(req.query.member || null) : memberId.parse(req.body?.memberId))
  const visitOf = async (req: Request) => queue.currentVisit(req.user.id, (await personIn(req)).memberId)
  const settings = async (userId: number) => ({ ...(await pool.query('SELECT language, texts, phone FROM users WHERE id = $1', [userId])).rows[0], textsOn: textsOn() })
  app.get('/api/my/settings', patient, async (req, res) => { res.json(await settings(req.user.id)) })
  app.get('/api/my/alerts', patient, async (_req, res) => { res.json({ key: await publicKey() }) })
  app.post('/api/my/alerts', patient, async (req, res) => { await subscribe(req.user.id, subscription.parse(req.body)); res.json({}) })
  app.post('/api/my/alerts/off', patient, async (req, res) => { await unsubscribe(req.user.id, z.object({ endpoint: z.string().max(1000) }).parse(req.body).endpoint); res.json({}) })
  app.put('/api/my/settings', patient, async (req, res) => {
    const body = z.object({ language: language.optional(), texts: z.boolean().optional(), phone }).parse(req.body)
    if (body.texts) {
      const number = body.phone ?? req.user.phone
      assertTextable({ texts: true, phone: number })
      const now = await settings(req.user.id)
      if (!config.demo && !(now.texts && now.phone === number)) { // the demo never sends anything, so there'd be no code to read
        await sendPhoneCode(req.user.id, number!, body.language ?? now.language)
        return void res.json({ ...now, confirming: number })
      }
    }
    // A new number means asking again, so texts never follow to someone who didn't agree.
    await pool.query(
      `UPDATE users SET language = coalesce($2, language), texts = coalesce($3, CASE WHEN $4::text IS DISTINCT FROM phone AND $4 IS NOT NULL THEN false END, texts), phone = coalesce($4, phone) WHERE id = $1`,
      [req.user.id, body.language ?? null, body.texts ?? null, body.phone ?? null])
    res.json(await settings(req.user.id))
  })
  app.post('/api/my/settings/confirm', patient, async (req, res) => {
    await confirmPhone(req.user.id, z.object({ code: z.string().trim().max(10) }).parse(req.body).code)
    res.json(await settings(req.user.id))
  })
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
    // A phone with a weak signal may send this again, not knowing the first one arrived.
    if (ticket.status !== 'cancelled') await announce(await queue.act(req.user, ticketId, 'leave'))
    res.json(await queue.currentVisit(req.user.id, ticket.member_id))
  })

  const when = z.object({ day, time })
  const mine = async (req: Request) => {
    const found = await booking.getBooking(id.parse(req.params.id))
    if (found.patient_id !== req.user.id) throw new HttpError(404, 'That appointment isn’t yours.')
    return found
  }
  const appointmentsOf = async (userId: number, member: number | null) => {
    const list = await booking.myAppointments(userId, member), wanting = list.filter((a) => a.wantsEarlier).map((a) => a.id)
    const sooner = wanting.length ? await earlierTimes(wanting) : new Map()
    return list.map((a) => ({ ...a, calendar: calendarPath(a.id), earlier: sooner.get(a.id) ?? null }))
  }
  /** A booked time was given up, so tell whoever is waiting for one. */
  const freed = async (b: { queue_id: number; day: string; time: string }) => { for (const { owner, ...facts } of await whoWantsEarlier(b.queue_id, b.day, b.time)) { refreshPatient(owner); await tellUser(owner, 'earlier', facts) } }
  app.get('/api/calendar/:id/:key.ics', async (req, res) => {
    const file = await calendarFor(id.parse(req.params.id), String(req.params.key))
    res.type('text/calendar; charset=utf-8').set({ 'content-disposition': 'attachment; filename="appointment.ics"', 'cache-control': 'no-store' }).send(file)
  })
  app.get('/api/my/appointments', patient, async (req, res) => { res.json(await appointmentsOf(req.user.id, (await personIn(req)).memberId)) })
  app.post('/api/my/appointments', patient, async (req, res) => {
    const { queueId, byVideo, ...w } = when.extend({ queueId: id, byVideo: z.boolean().default(false) }).parse(req.body)
    const { rowCount } = await pool.query('SELECT 1 FROM queues q JOIN departments d ON d.id = q.department_id WHERE q.id = $1 AND d.self_join', [queueId])
    if (!rowCount) throw new HttpError(403, 'You need a referral for this department.')
    const person = await personIn(req)
    const { bookingId, ...change } = await booking.book(req.user, queueId, { patientId: req.user.id, ...person, phone: req.user.phone, byVideo }, w)
    await announce(change)
    background(tellBooking(bookingId, 'booked', true))
    res.status(201).json(await appointmentsOf(req.user.id, person.memberId))
  })
  // Checks them in from home, close to their time. The doctor then calls them like anyone else.
  app.post('/api/my/appointments/:id/join', patient, async (req, res) => {
    const b = await mine(req)
    await announce(await booking.joinByVideo(req.user, b, demo))
    refreshPatient(req.user.id)
    res.json(await queue.currentVisit(req.user.id, b.member_id))
  })
  app.post('/api/my/appointments/:id/:action', patient, async (req, res) => {
    const action = z.enum(['move', 'late', 'cancel', 'earlier']).parse(req.params.action)
    if (action === 'cancel') { // the same request again, after its first answer was lost
      const { rows: [done] } = await pool.query(`SELECT member_id FROM appointments WHERE id = $1 AND patient_id = $2 AND status = 'cancelled'`, [id.parse(req.params.id), req.user.id])
      if (done) return void res.json(await appointmentsOf(req.user.id, done.member_id))
    }
    const b = await mine(req)
    if (action === 'earlier') {
      await wantEarlier(b.id, z.object({ on: z.boolean() }).parse(req.body).on)
      return void res.json(await appointmentsOf(req.user.id, b.member_id))
    }
    await announce(action === 'move' ? await booking.move(req.user, b, when.parse(req.body))
      : action === 'late' ? await booking.runLate(req.user, b, z.object({ minutes: z.number().int().min(5).max(30) }).parse(req.body).minutes)
      : await booking.cancel(req.user, b))
    if (action !== 'late') { background(tellBooking(b.id, action === 'move' ? 'rebooked' : 'cancelled', true)); background(freed(b)) }
    res.json(await appointmentsOf(req.user.id, b.member_id))
  })

  familyRoutes(app) // before the general /api/care/files and /api/care/:what/:id routes
  scanRoutes(app, limitBy(60, 'Too many letters opened. Try again in 15 minutes.'))
  betweenRoutes(app, limitBy(60, 'Too many records opened. Try again in 15 minutes.'))
  recordRoutes(app)
  billingRoutes(app, demo)
  wardRoutes(app)
  houseRoutes(app, limitBy, demo)
  runningRoutes(app, demo, { login: loginLimit, reports: limitBy(20, 'Too many reports.') })

  // ---- Staff ----
  const staff = requireRole('reception', 'staff', 'admin')
  app.get('/api/staff/queues', staff, async (req, res) => {
    const { rows } = await pool.query(
      `SELECT q.id, q.name, q.prefix, d.id AS "departmentId", d.name AS department, d.color, d.branch_id AS "branchId" FROM queues q JOIN departments d ON d.id = q.department_id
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
    const body = z.object({ ...contact, fileId: id.optional(), priorityReason: z.string().trim().max(120).optional().transform((v) => v || undefined) }).parse(req.body)
    const queueId = id.parse(req.params.id)
    assertTextable(body)
    const change = await queue.addWalkIn(req.user, queueId, body)
    await announce(change)
    if (body.texts) background(tellTicket(change.ticketId!, 'joined'))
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
    if (status === 'paused') background(tellWaiting(queueId, 'paused'))
    res.json(await queue.queueBoard(queueId))
  })
  app.post('/api/staff/queues/:id/arrival', async (req, res) => {
    const body = z.object({ arrived: z.boolean(), lateMinutes: z.number().int().min(0).max(300).default(0) }).parse(req.body)
    const queueId = id.parse(req.params.id)
    const before = (await queue.queueBoard(queueId)).arrival
    if (!before) throw new HttpError(409, 'This queue doesn’t track arrivals.')
    await announce(await queue.setArrival(req.user, queueId, body))
    if (body.arrived ? !before.arrived : body.lateMinutes > 0 && body.lateMinutes !== before.lateMinutes) background(tellWaiting(queueId, body.arrived ? 'arrived' : 'late', { minutes: body.lateMinutes }))
    res.json(await queue.queueBoard(queueId))
  })
  app.post('/api/staff/queues/:id/move', async (req, res) => {
    const { to, ticketIds } = z.object({ to: id, ticketIds: z.array(id).min(1).max(200).optional() }).parse(req.body)
    const queueId = id.parse(req.params.id)
    const { moved, ...change } = await queue.moveTickets(req.user, queueId, to, ticketIds)
    await announce(change)
    for (const ticketId of moved) background(tellTicket(ticketId, 'moved'))
    res.json(await queue.queueBoard(queueId))
  })
  app.post('/api/staff/queues/:id/appointments', requireRole('reception', 'admin'), async (req, res) => {
    const { day: on, time: at, ...person } = z.object({ ...contact, day, time }).parse(req.body)
    assertTextable(person)
    const queueId = id.parse(req.params.id)
    const { bookingId, ...change } = await booking.book(req.user, queueId, { patientId: null, ...person }, { day: on, time: at })
    await announce(change)
    if (person.texts) background(tellBooking(bookingId, 'booked'))
    res.status(201).json(await queue.queueBoard(queueId))
  })
  app.post('/api/staff/appointments/:id/:action', staff, async (req, res) => {
    const action = z.enum(['arrive', 'cancel']).parse(req.params.action)
    const b = await booking.getBooking(id.parse(req.params.id))
    await assertQueueAccess(req.user, b.queue_id)
    await announce(action === 'arrive' ? await booking.arrive(req.user, b.id) : await booking.cancel(req.user, b))
    if (action !== 'arrive') background(freed(b))
    if (action === 'cancel') background(tellBooking(b.id, 'cancelled'))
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
      `SELECT q.id, q.name, d.name || branch_tail(d.branch_id) AS department, d.color, q.status,
              count(t.id) FILTER (WHERE t.status = 'waiting') AS waiting, count(t.id) FILTER (WHERE t.status = 'done') AS served,
              count(t.id) FILTER (WHERE t.status = 'no_show') AS "noShows",
              round(avg(extract(epoch FROM t.called_at - t.joined_at) / 60) FILTER (WHERE t.status = 'done')) AS "averageWait"
       FROM queues q JOIN departments d ON d.id = q.department_id LEFT JOIN tickets t ON t.queue_id = q.id AND t.day = current_date
       WHERE q.archived_at IS NULL GROUP BY q.id, d.id ORDER BY d.id, q.id`)
    res.json({ queues })
  })
  app.get('/api/admin/insights', requirePermission('insights'), async (req, res) => {
    const days = z.coerce.number().refine((n) => [7, 30, 90].includes(n), 'Choose 7, 30 or 90 days.').parse(req.query.days ?? 30)
    res.json(await readInsights(days))
  })
  app.get('/api/admin/activity', admin, async (_req, res) => { res.json(await recentActivity()) })
  app.get('/api/admin/setup', admin, async (_req, res) => { res.json(await setup.readSetup()) })
  app.put('/api/admin/hospital', admin, async (req, res) => { await saveHospital(hospitalBody.parse(req.body)); res.json({}) })
  app.get('/api/admin/texts', admin, async (_req, res) => { res.json(await recentTexts()) })
  app.get('/api/admin/names', admin, async (_req, res) => { res.json(await wordingSetup()) })
  app.put('/api/admin/names', admin, async (req, res) => {
    const body = z.union([z.object({ show: z.boolean() }), z.object({ care: z.boolean() }), z.object({ english: z.string().min(1).max(200), urdu: z.string().trim().max(400) })]).parse(req.body)
    await ('show' in body ? showUrdu(body.show) : 'care' in body ? showCareUrdu(body.care) : saveWording(body.english, body.urdu))
    res.json(await wordingSetup())
  })
  app.post('/api/admin/kiosk', admin, async (_req, res) => { await newKioskCode(); res.json({}) })
  app.post('/api/admin/days', admin, async (req, res) => {
    const body = z.object({
      queueIds: z.array(id).min(1, 'Choose at least one queue.').max(200), day, opens: time.nullable(), closes: time.nullable(),
      note: z.string().trim().max(80).default(''), cancelBooked: z.boolean().default(false),
    }).refine((b) => (b.opens === null) === (b.closes === null) && (b.opens === null || b.closes! > b.opens), 'Closing time must be after opening time.').parse(req.body)
    if ((await pool.query('SELECT $1::date < current_date AS past', [body.day])).rows[0].past) throw new HttpError(400, 'Choose today or a later day.')
    const { inTheWay, cancelled } = await booking.changeDay(req.user, body)
    if (!inTheWay) await announce({ queueIds: body.queueIds })
    for (const b of cancelled) {
      background(tellBooking(b.id, 'cancelled'))
      refreshPatient(b.patient_id)
    }
    res.json({ saved: !inTheWay, inTheWay, toCall: await booking.toPhone(cancelled) })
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
    one_open_repeat: 'You’ve already asked for this medicine.',
    one_open_shift: 'Your cash drawer is already open.',
    one_stay_per_person: 'This patient already has a bed, or is waiting for one.',
    one_patient_per_bed: 'Someone has just been given that bed. Choose another.',
    one_record_per_dose: 'Someone has already recorded this dose.',
    one_ward_per_name: 'A ward with that name already exists.',
    one_monitor_per_stay: 'This patient already has a monitor.',
    one_bed_per_name: 'Each bed needs a different name.',
    one_theatre_thing_per_name: 'That’s already on the list.',
    one_medicine_per_name: 'That medicine is already on the list.',
    one_supplier_per_name: 'That supplier is already on the list.',
    one_equipment_per_name: 'Equipment with that name is already on the list. Add a number to tell them apart.',
    one_ambulance_per_name: 'An ambulance with that name already exists.',
    one_call_per_ambulance: 'That ambulance is already out.',
    blood_bags_number_key: 'A bag with that number is already recorded.',
    one_blood_request_per_person: 'Blood has already been asked for. Cancel that request first.',
    one_swap_per_shift: 'You’ve already asked someone to take this shift.',
    one_note_per_name: 'That’s already in the file.',
    one_file_per_person: 'This person already has a file.',
    users_email_key: 'That email already has an account.',
    departments_name_key: 'This branch already has a department with that name.',
    one_branch_per_name: 'A branch with that name already exists.',
    queues_prefix_key: 'Another queue already uses that token prefix.',
    counters_queue_id_name_key: 'Each room needs a different name.',
  }
  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message })
    if (err instanceof z.ZodError) return void res.status(400).json({ error: err.issues[0].message })
    if (err.code === '23505') return void res.status(409).json({ error: CONFLICTS[err.constraint] ?? 'That already exists.' })
    if (err.code === '23P01') return void res.status(409).json({ error: err.constraint === 'one_shift_at_a_time' ? 'This person already works at that time.' : err.constraint === 'one_leave_at_a_time' ? 'You’ve already asked for some of these days.' : 'Someone has just booked that time. Choose another.' })
    if (err.code === '23503') return void res.status(400).json({ error: 'That refers to something that doesn’t exist.' })
    if (err.status >= 400 && err.status < 500) return void res.status(err.status).json({ error: 'The request couldn’t be read.' })
    report('server', err, `${req.method} ${req.path}`)
    res.status(500).json({ error: 'Something went wrong on the server. Try again.' })
  }
  app.use(onError)
  return app
}
