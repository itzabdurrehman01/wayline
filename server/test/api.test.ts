// Runs against real PostgreSQL (start it with `npm run db`), because the
// guarantees being tested come from its locks and unique indexes.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5433/hospital_queue_test'
// It's always about noon at the test hospital, so tests about "20 minutes ago" never cross midnight.
const ahead = 12 - new Date().getUTCHours()
process.env.HOSPITAL_TZ = `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, test } from 'node:test'
import { io as connect } from 'socket.io-client'

const { createApp } = await import('../src/app.ts')
const { pool } = await import('../src/db.ts')
const { startRealtime } = await import('../src/realtime.ts')
const { seed, DEMO_PASSWORD } = await import('../src/seed.ts')
const { estimateWait } = await import('../src/queue.ts')
const { config } = await import('../src/config.ts')
const { mailer } = await import('../src/mail.ts')
const { fullNumber, provider, sendText } = await import('../src/texts.ts')
const { signToken } = await import('../src/auth.ts')
const { seedHistory } = await import('../src/history.ts')
const { autopilotUser, step } = await import('../src/autopilot.ts')
const { fillWards, wardStep } = await import('../src/demo-wards.ts')
const { fillHouse, houseStep, tidyHouse } = await import('../src/demo-house.ts')
const { donors } = await import('../src/blood.ts')

const server = createServer(createApp())
const io = startRealtime(server)
let base = ''
const tokens: Record<string, string> = {}
const queues: Record<string, number> = {}
const rooms: Record<string, number> = {}

async function call(who: string | null, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', ...(who && { authorization: `Bearer ${tokens[who]}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  return { status: res.status, body: text.startsWith('{') || text.startsWith('[') || text === 'null' ? JSON.parse(text) : text }
}
const walkIn = async (prefix: string, name: string, priorityReason?: string) =>
  (await call('reception', 'POST', `/api/staff/queues/${queues[prefix]}/walk-in`, { name, priorityReason })).body.token
const callNext = (who: string, prefix: string, room = rooms[prefix]) =>
  call(who, 'POST', `/api/staff/queues/${queues[prefix]}/call-next`, { counterId: room })
const active = (board: any) => board.tickets.find((t: any) => ['called', 'serving'].includes(t.status))

before(async () => {
  assert.match(process.env.DATABASE_URL!, /_test$/)
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
  await seed()
  await new Promise<void>((r) => server.listen(0, r))
  base = `http://localhost:${(server.address() as AddressInfo).port}`
  for (const who of ['admin', 'reception', 'nurse', 'cashier', 'doctor', 'emergency', 'lab', 'pharmacy', 'support', 'nurse2', 'doctor3', 'patient']) {
    const res = await call(null, 'POST', '/api/auth/login', { email: `${who}@demo.test`, password: DEMO_PASSWORD })
    assert.equal(res.status, 200)
    tokens[who] = res.body.token
  }
  for (const r of (await pool.query('SELECT q.id, q.prefix, min(c.id) AS room FROM queues q JOIN counters c ON c.queue_id = q.id GROUP BY q.id')).rows) {
    queues[r.prefix] = r.id
    rooms[r.prefix] = r.room
  }
})
beforeEach(async () => {
  await pool.query('TRUNCATE batches, stock_moves, purchase_orders, purchase_lines, work_shifts, leave_requests, shift_swaps, jobs, blood_bags, blood_requests, ambulance_calls, ambulance_steps, stays, bed_uses, ward_medicines, ward_doses, ward_tasks, stay_notes, discharge_summaries, operations, theatre_claims, visitor_passes, triages, visits, tickets, queue_days, audit_log, feedback, appointments, queue_exceptions, patient_files, health_notes, vitals, consultations, prescriptions, lab_orders, file_views, bills, charges, discounts, payments, shifts RESTART IDENTITY')
  await pool.query(`UPDATE queues SET status = 'open', daily_limit = 40, arrived_on = NULL, late_on = NULL, late_minutes = 0, book_from = '00:00', book_to = '23:59', slot_minutes = 30`)
  await pool.query('DELETE FROM queue_hours')
  await pool.query('UPDATE queues SET rota = false; UPDATE equipment SET working = true, problem = \'\'')
  await pool.query(`UPDATE beds SET state = 'ready'`)
})
after(async () => { io.close(); await pool.end() })

test('30 patients joining at once get 30 different tokens', async () => {
  const { rows } = await pool.query(
    `INSERT INTO users (name, email, password_hash, role) SELECT 'P' || n, 'p' || n || '@demo.test', 'x', 'patient' FROM generate_series(1, 30) n RETURNING *`)
  const results = await Promise.all(rows.map((u) => fetch(`${base}/api/my/join`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${signToken(u, 0)}` }, body: JSON.stringify({ queueId: queues.A }),
  })))
  assert.ok(results.every((r) => r.status === 201))
  const { rows: numbers } = await pool.query('SELECT number FROM tickets ORDER BY number')
  assert.deepEqual(numbers.map((r) => r.number), Array.from({ length: 30 }, (_, i) => i + 1))
})

test('the daily limit holds when patients race for the last places', async () => {
  await pool.query('UPDATE queues SET daily_limit = 5 WHERE id = $1', [queues.A])
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    call('reception', 'POST', `/api/staff/queues/${queues.A}/walk-in`, { name: `Person ${i}` })))
  assert.equal(results.filter((r) => r.status === 201).length, 5)
  assert.equal(results.filter((r) => r.status === 409).length, 7)
})

test('two lab booths pressing Call next together get different patients', async () => {
  await walkIn('L', 'One'); await walkIn('L', 'Two')
  const results = await Promise.all([callNext('lab', 'L'), callNext('lab', 'L', rooms.L + 1)])
  assert.deepEqual(results.map((r) => r.status), [200, 200])
  const { rows } = await pool.query(`SELECT counter_id FROM tickets WHERE status = 'called'`)
  assert.equal(new Set(rows.map((r) => r.counter_id)).size, 2)
})

test('a double click on Call next calls one patient', async () => {
  await walkIn('A', 'One'); await walkIn('A', 'Two')
  const results = await Promise.all([callNext('doctor', 'A'), callNext('doctor', 'A')])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
})

test('a patient cannot hold two places, even when joining twice at once', async () => {
  const results = await Promise.all(['A', 'B'].map((q) => call('patient', 'POST', '/api/my/join', { queueId: queues[q] })))
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409])
})

test('priority goes first, and patients who have not arrived are passed over', async () => {
  await call('patient', 'POST', '/api/my/join', { queueId: queues.A })
  await walkIn('A', 'Regular')
  const urgent = await walkIn('A', 'Urgent', 'Chest pain')
  let board = (await callNext('doctor', 'A')).body
  assert.equal(active(board).token, urgent)
  await call('doctor', 'POST', `/api/staff/tickets/${active(board).id}/no-show`)
  board = (await callNext('doctor', 'A')).body
  assert.equal(active(board).patientName, 'Regular')
  assert.equal((await call('patient', 'GET', '/api/my/visit')).body.active.ahead, 0)
})

test('one visit travels from doctor to lab to pharmacy', async () => {
  const { rows: [{ qr_token: code }] } = await pool.query('SELECT qr_token FROM queues WHERE id = $1', [queues.A])
  assert.equal((await call('patient', 'POST', '/api/my/scan', { code })).body.active.checkedIn, true)
  const step = async (who: string, prefix: string, body = {}) => {
    const ticket = active((await callNext(who, prefix)).body)
    assert.equal((await call(who, 'POST', `/api/staff/tickets/${ticket.id}/start`)).status, 200)
    assert.equal((await call(who, 'POST', `/api/staff/tickets/${ticket.id}/complete`, body)).status, 200)
    return (await call('patient', 'GET', '/api/my/visit')).body
  }
  let visit = await step('doctor', 'A', { route: [queues.L, queues.P] })
  assert.equal(visit.active.token, 'L-001')
  assert.deepEqual(visit.planned.map((p: any) => p.department), ['Pharmacy'])
  visit = await step('lab', 'L')
  assert.equal(visit.active.token, 'P-001')
  visit = await step('pharmacy', 'P')
  assert.equal(visit.active, null)
  assert.deepEqual(visit.steps.map((s: any) => s.status), ['done', 'done', 'done'])
  assert.equal((await call('patient', 'GET', '/api/my/history')).body[0].steps.length, 3)
})

test('skipped patients can be put back, and an action cannot run twice', async () => {
  await walkIn('A', 'One')
  const ticket = active((await callNext('doctor', 'A')).body)
  assert.equal((await call('doctor', 'POST', `/api/staff/tickets/${ticket.id}/skip`)).status, 200)
  assert.equal((await call('doctor', 'POST', `/api/staff/tickets/${ticket.id}/skip`)).status, 409)
  await call('doctor', 'POST', `/api/staff/tickets/${ticket.id}/restore`)
  assert.equal(active((await callNext('doctor', 'A')).body).id, ticket.id)
})

test('people only reach what their role allows', async () => {
  const token = await walkIn('B', 'Private Person')
  assert.equal((await call(null, 'GET', `/api/staff/queues/${queues.B}`)).status, 401)
  assert.equal((await call('patient', 'GET', `/api/staff/queues/${queues.B}`)).status, 403)
  assert.equal((await call('doctor', 'GET', `/api/staff/queues/${queues.B}`)).status, 403)
  assert.equal((await callNext('doctor', 'B')).status, 403)
  const { rows: [t] } = await pool.query('SELECT id FROM tickets')
  assert.equal((await call('doctor', 'POST', `/api/staff/tickets/${t.id}/check-in`)).status, 403)
  assert.equal((await call('patient', 'POST', '/api/my/leave', { ticketId: t.id })).status, 404)
  assert.equal((await call('reception', 'GET', '/api/admin/overview')).status, 403)
  assert.equal((await call('patient', 'POST', '/api/my/join', { queueId: queues.L })).status, 403)
  const screen = JSON.stringify((await call(null, 'GET', '/api/display/1')).body)
  assert.ok(screen.includes(token) && !screen.includes('Private Person'))
})

test('a paused queue refuses new patients but still accepts referrals', async () => {
  await call('lab', 'POST', `/api/staff/queues/${queues.L}/status`, { status: 'paused' })
  assert.equal((await call('reception', 'POST', `/api/staff/queues/${queues.L}/walk-in`, { name: 'New' })).status, 409)
  await walkIn('A', 'Referred')
  const ticket = active((await callNext('doctor', 'A')).body)
  await call('doctor', 'POST', `/api/staff/tickets/${ticket.id}/start`)
  await call('doctor', 'POST', `/api/staff/tickets/${ticket.id}/complete`, { route: [queues.L] })
  assert.equal((await call('lab', 'GET', `/api/staff/queues/${queues.L}`)).body.tickets.length, 1)
})

test('the patient hears live when it is their turn', async () => {
  const socket = connect(base, { auth: { token: tokens.patient }, transports: ['websocket'] })
  try {
    await new Promise((r) => socket.once('ready', r))
    const notes: string[] = []
    const turn = new Promise<void>((r) => socket.on('notify', (n) => { notes.push(n.title); if (n.title === 'It’s your turn') r() }))
    const { body } = await call('patient', 'POST', '/api/my/join', { queueId: queues.A })
    await call('reception', 'POST', `/api/staff/tickets/${body.active.id}/check-in`)
    await callNext('doctor', 'A')
    await turn
    assert.deepEqual(notes, ['Almost your turn', 'It’s your turn'])
  } finally { socket.close() }
})

test('administrators can add a department, queue and staff member', async () => {
  const dep = await call('admin', 'POST', '/api/admin/departments', { name: 'Imaging', location: 'Basement', color: '#7A4FBF', selfJoin: false })
  const q = await call('admin', 'POST', '/api/admin/queues', { departmentId: dep.body.id, name: 'X-ray', prefix: 'x', dailyLimit: 50, minutes: 8, rooms: [{ name: 'X-ray 1' }] })
  assert.equal(q.status, 201)
  const person = await call('admin', 'POST', '/api/admin/staff', { name: 'Xan Ray', email: 'xray@demo.test', password: DEMO_PASSWORD, role: 'staff', queueIds: [q.body.id] })
  assert.equal(person.status, 201)
  assert.equal((await call('admin', 'GET', '/api/admin/overview')).body.queues.length, 7)
  // Put things back, which also covers removing all three.
  assert.equal((await call('admin', 'DELETE', `/api/admin/departments/${dep.body.id}`)).status, 409)
  assert.equal((await call('admin', 'DELETE', `/api/admin/queues/${q.body.id}`)).status, 200)
  assert.equal((await call('admin', 'DELETE', `/api/admin/departments/${dep.body.id}`)).status, 200)
  assert.equal((await call('admin', 'DELETE', `/api/admin/staff/${person.body.id}`)).status, 200)
  assert.equal((await call('admin', 'GET', '/api/admin/overview')).body.queues.length, 6)
})

test('wait estimates grow with the line and shrink with more rooms', () => {
  assert.deepEqual(estimateWait(0, { minutes: 10, counters: 1, busy: 0 }), { low: 0, high: 5 })
  assert.deepEqual(estimateWait(4, { minutes: 10, counters: 1, busy: 1 }), { low: 35, high: 60 })
  assert.deepEqual(estimateWait(4, { minutes: 10, counters: 2, busy: 2 }), { low: 15, high: 30 })
})

// ---- Password reset ----

async function withMail(run: (codes: string[]) => Promise<void>) {
  const original = mailer.send
  const codes: string[] = []
  mailer.send = async (_to, _subject, text) => { codes.push(text.match(/\d{8}/)![0]) }
  try { await pool.query('DELETE FROM password_resets'); await run(codes) } finally { mailer.send = original }
}
const until = async (ready: () => boolean) => { for (let i = 0; i < 100 && !ready(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(ready()) }
const register = async (name: string) => {
  const { body } = await call(null, 'POST', '/api/auth/register', { name, email: `${name}@demo.test`, password: DEMO_PASSWORD })
  tokens[name] = body.token
  return body.user.id as number
}

test('a reset code changes the password once and signs out other devices', () => withMail(async (codes) => {
  await register('forgetful')
  const email = 'forgetful@demo.test'
  await call(null, 'POST', '/api/auth/forgot', { email })
  await until(() => codes.length === 1)
  const reset = { email, code: codes[0], password: 'a-new-password' }
  const both = await Promise.all([call(null, 'POST', '/api/auth/reset', reset), call(null, 'POST', '/api/auth/reset', reset)])
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400])
  assert.equal((await call('forgetful', 'GET', '/api/my/visit')).status, 401)
  assert.equal((await call(null, 'POST', '/api/auth/login', { email, password: DEMO_PASSWORD })).status, 401)
  assert.equal((await call(null, 'POST', '/api/auth/login', { email, password: 'a-new-password' })).status, 200)
}))

test('a reset code stops working after five wrong guesses or 15 minutes', () => withMail(async (codes) => {
  await register('guessed')
  const email = 'guessed@demo.test'
  await call(null, 'POST', '/api/auth/forgot', { email })
  await until(() => codes.length === 1)
  const wrong = codes[0] === '00000000' ? '11111111' : '00000000'
  const { resetPassword } = await import('../src/reset.ts')
  for (let i = 0; i < 5; i++) await assert.rejects(resetPassword(email, wrong, 'a-new-password'))
  await assert.rejects(resetPassword(email, codes[0], 'a-new-password'))
  await pool.query(`UPDATE password_resets SET attempts = 0, created_at = now() - interval '16 minutes'`)
  await assert.rejects(resetPassword(email, codes[0], 'a-new-password'))
}))

test('asking for a code reveals nothing about unknown addresses', () => withMail(async (codes) => {
  const res = await call(null, 'POST', '/api/auth/forgot', { email: 'nobody@demo.test' })
  assert.equal(res.status, 200)
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(codes.length, 0)
}))

// ---- Schedules and arrival ----

const setHours = (shift: number, opens = '00:00', closes = '23:59:59') =>
  pool.query(`INSERT INTO queue_hours VALUES ($1, (extract(dow FROM now())::int + $2) % 7, $3, $4)`, [queues.A, shift, opens, closes])
const doctorA = async () => (await call('patient', 'GET', '/api/departments')).body[0].queues.find((q: any) => q.id === queues.A)

test('patients can join only on days the doctor works, but reception can always add', async () => {
  await setHours(1)
  assert.equal((await doctorA()).hours, 'off')
  assert.equal((await call('patient', 'POST', '/api/my/join', { queueId: queues.A })).status, 409)
  assert.ok(await walkIn('A', 'Added by reception'))
  await setHours(0)
  assert.equal((await doctorA()).hours, 'open')
  assert.equal((await call('patient', 'POST', '/api/my/join', { queueId: queues.A })).status, 201)
})

test('patients cannot join after closing time', async () => {
  await setHours(0, '00:00:00', '00:00:01')
  assert.equal((await doctorA()).hours, 'finished')
  assert.equal((await call('patient', 'POST', '/api/my/join', { queueId: queues.A })).status, 409)
})

test('a delay lengthens the wait and tells patients, and arriving clears it', async () => {
  const socket = connect(base, { auth: { token: tokens.patient }, transports: ['websocket'] })
  try {
    await new Promise((r) => socket.once('ready', r))
    const notes: string[] = []
    socket.on('notify', (n) => notes.push(n.title))
    await call('patient', 'POST', '/api/my/join', { queueId: queues.A })
    const arrival = (body: object) => call('doctor', 'POST', `/api/staff/queues/${queues.A}/arrival`, body)
    await arrival({ arrived: false, lateMinutes: 45 })
    await arrival({ arrived: false, lateMinutes: 45 }) // repeating it doesn't alert twice
    let step = (await call('patient', 'GET', '/api/my/visit')).body.active
    assert.equal(step.arrival.lateMinutes, 45)
    assert.equal(step.wait.low, 45)
    await arrival({ arrived: true })
    step = (await call('patient', 'GET', '/api/my/visit')).body.active
    assert.deepEqual([step.arrival.arrived, step.arrival.lateMinutes, step.wait.low], [true, 0, 0])
    await until(() => notes.length >= 3)
    assert.deepEqual(notes, ['Almost your turn', 'Dr. Sana Malik is running late', 'Dr. Sana Malik has arrived'])
    assert.equal((await call('lab', 'POST', `/api/staff/queues/${queues.L}/arrival`, { arrived: true })).status, 409)
    assert.equal((await call('doctor', 'POST', `/api/staff/queues/${queues.B}/arrival`, { arrived: true })).status, 403)
  } finally { socket.close() }
})

test('yesterday’s arrival does not count today', async () => {
  await pool.query('UPDATE queues SET arrived_on = current_date - 1, late_on = current_date - 1, late_minutes = 30 WHERE id = $1', [queues.A])
  assert.deepEqual((await doctorA()).arrival, { arrived: false, lateMinutes: 0, opens: null, closes: null })
})

// ---- Editing ----

const setupOf = async (prefix: string) => (await call('admin', 'GET', '/api/admin/setup')).body.queues.find((q: any) => q.prefix === prefix)

test('a queue keeps its patients when its rooms, hours and name are edited', async () => {
  await walkIn('L', 'One')
  await callNext('lab', 'L')
  const lab = await setupOf('L')
  const [one, two] = lab.rooms
  const put = (body: object) => call('admin', 'PUT', `/api/admin/queues/${lab.id}`, { ...lab, ...body })
  assert.equal((await put({ rooms: [two] })).status, 409) // a patient is in room one
  const swapped = await put({ name: 'Samples', rooms: [{ id: one.id, name: two.name }, { id: two.id, name: one.name }, { name: 'Booth 3' }], hours: [{ weekday: 1, opens: '09:00', closes: '17:00' }] })
  assert.equal(swapped.status, 200)
  const after = await setupOf('L')
  assert.deepEqual([after.name, after.rooms.map((r: any) => r.name), after.hours], ['Samples', [two.name, one.name, 'Booth 3'], [{ weekday: 1, opens: '09:00', closes: '17:00' }]])
  assert.equal((await call('lab', 'GET', `/api/staff/queues/${lab.id}`)).body.tickets.length, 1)
  assert.equal((await put({ hours: [{ weekday: 1, opens: '17:00', closes: '09:00' }] })).status, 400)
  assert.equal((await put({ prefix: 'A' })).status, 409)
  assert.equal((await put({ rooms: [{ id: one.id, name: one.name }, { id: two.id, name: two.name }] })).status, 200)
})

test('a queue with patients cannot be removed, and a removed stop is skipped', async () => {
  const add = (prefix: string) => call('admin', 'POST', '/api/admin/queues', { departmentId: 2, name: 'Scan', prefix, dailyLimit: 5, minutes: 5, rooms: [{ name: 'Scan 1' }] })
  const { body: { id: scanId } } = await add('S')
  await call('reception', 'POST', `/api/staff/queues/${scanId}/walk-in`, { name: 'Waiting' })
  assert.equal((await call('admin', 'DELETE', `/api/admin/queues/${scanId}`)).status, 409)
  await pool.query(`UPDATE tickets SET status = 'done'`)

  const finish = async (who: string, prefix: string, body = {}) => {
    const t = active((await callNext(who, prefix)).body)
    await call(who, 'POST', `/api/staff/tickets/${t.id}/start`)
    assert.equal((await call(who, 'POST', `/api/staff/tickets/${t.id}/complete`, body)).status, 200)
  }
  await walkIn('A', 'Traveller')
  await finish('doctor', 'A', { route: [queues.L, scanId, queues.P] })
  assert.equal((await call('admin', 'DELETE', `/api/admin/queues/${scanId}`)).status, 200)
  await finish('lab', 'L')
  assert.equal((await call('pharmacy', 'GET', `/api/staff/queues/${queues.P}`)).body.tickets[0].patientName, 'Traveller')
  const again = await add('S') // the letter is free again
  assert.equal(again.status, 201)
  await call('admin', 'DELETE', `/api/admin/queues/${again.body.id}`)
})

test('editing and removing staff takes effect at once', async () => {
  const body = { name: 'Temp Worker', email: 'temp@demo.test', role: 'staff', queueIds: [queues.A] }
  const { body: { id } } = await call('admin', 'POST', '/api/admin/staff', { ...body, password: DEMO_PASSWORD })
  const login = async () => { tokens.temp = (await call(null, 'POST', '/api/auth/login', { email: body.email, password: DEMO_PASSWORD })).body.token }
  await login()
  assert.equal((await call('temp', 'GET', `/api/staff/queues/${queues.A}`)).status, 200)
  assert.equal((await call('admin', 'PUT', `/api/admin/staff/${id}`, { ...body, queueIds: [queues.B] })).status, 200)
  assert.equal((await call('temp', 'GET', `/api/staff/queues/${queues.A}`)).status, 403)
  assert.equal((await call('temp', 'GET', `/api/staff/queues/${queues.B}`)).status, 200)
  assert.equal((await call('admin', 'DELETE', `/api/admin/staff/${id}`)).status, 200)
  assert.equal((await call('temp', 'GET', `/api/staff/queues/${queues.B}`)).status, 401)
  assert.equal((await call('admin', 'POST', '/api/admin/staff', { ...body, password: DEMO_PASSWORD })).status, 201)
})

test('administrators cannot lock themselves out, and only they can edit', async () => {
  const me = (await call('admin', 'GET', '/api/auth/me')).body
  assert.equal((await call('admin', 'DELETE', `/api/admin/staff/${me.id}`)).status, 409)
  assert.equal((await call('admin', 'PUT', `/api/admin/staff/${me.id}`, { name: me.name, email: me.email, role: 'reception', queueIds: [] })).status, 409)
  const patientId = (await call('patient', 'GET', '/api/auth/me')).body.id
  assert.equal((await call('admin', 'DELETE', `/api/admin/staff/${patientId}`)).status, 404)
  for (const who of ['reception', 'doctor', 'patient']) {
    assert.equal((await call(who, 'GET', '/api/admin/setup')).status, 403)
    assert.equal((await call(who, 'DELETE', '/api/admin/queues/1')).status, 403)
  }
})

test('nobody is told they are nearly up while the doctor is still far away', async () => {
  const told = async () => (await pool.query('SELECT near_notified FROM tickets')).rows[0].near_notified
  await call('doctor', 'POST', `/api/staff/queues/${queues.A}/arrival`, { arrived: false, lateMinutes: 60 })
  await call('patient', 'POST', '/api/my/join', { queueId: queues.A })
  assert.equal(await told(), false)
  await call('doctor', 'POST', `/api/staff/queues/${queues.A}/arrival`, { arrived: true })
  assert.equal(await told(), true)
})

// ---- Text messages and Urdu ----

const withTexts = async (run: (sent: { to: string; body: string }[]) => Promise<void>) => {
  const sent: { to: string; body: string }[] = [], real = provider.send
  config.twilio = { sid: 'test', token: 'test', from: '+15550100000' }
  config.phoneCountry = '92'
  provider.send = async (to, body) => { sent.push({ to, body }) }
  await pool.query('DELETE FROM texts')
  try { await run(sent) } finally {
    provider.send = real; config.twilio = null; config.phoneCountry = ''
    await pool.query(`UPDATE users SET texts = false, language = 'en', phone = NULL WHERE email = 'patient@demo.test'`)
  }
}
const textWalkIn = (name: string, more = {}) => call('reception', 'POST', `/api/staff/queues/${queues.A}/walk-in`, { name, phone: '0300 1234567', texts: true, ...more })

test('phone numbers are completed only when that is safe', () => {
  config.phoneCountry = '92'
  assert.deepEqual(['0300 1234567', '+44 7700 900123', '0044 7700 900123', '1234567', '+12'].map(fullNumber), ['+923001234567', '+447700900123', '+447700900123', null, null])
  config.phoneCountry = ''
  assert.equal(fullNumber('0300 1234567'), null)
})

test('someone without the app gets their place and their turn by text, in Urdu', () => withTexts(async (sent) => {
  assert.equal((await textWalkIn('Texted', { language: 'ur' })).status, 201)
  await walkIn('A', 'Not texted')
  await callNext('doctor', 'A')
  await until(() => sent.length >= 2)
  assert.deepEqual([...new Set(sent.map((t) => t.to))], ['+923001234567'])
  assert.match(sent[0].body, /ٹوکن A-001، ڈاکٹر ثنا ملک.*\/track\/[0-9a-f]{32}/)
  assert.match(sent[1].body, /کمرہ 1/)
  const list = (await call('admin', 'GET', '/api/admin/texts')).body
  assert.equal(list.items[0].ending, '567')
  assert.doesNotMatch(JSON.stringify(list), /3001234567|track\/[0-9a-f]/) // the page shows neither numbers nor links
  assert.equal((await call('reception', 'GET', '/api/admin/texts')).status, 403)
}))

test('texts need consent and a full number, and can be ended from the link', () => withTexts(async (sent) => {
  assert.equal((await textWalkIn('No number', { phone: '' })).status, 400)
  assert.equal((await textWalkIn('Half a number', { phone: '1234567' })).status, 400)
  await textWalkIn('Quiet', { texts: false })
  const { body } = await textWalkIn('Stops', { language: 'ur' })
  await until(() => sent.length === 1)
  const link = (await call(null, 'GET', `/api/track/${body.code}`)).body
  assert.deepEqual([link.texts, link.language], [true, 'ur'])
  assert.equal((await call(null, 'POST', `/api/track/${body.code}/texts-off`)).body.texts, false)
  await callNext('doctor', 'A')
  await call('doctor', 'POST', `/api/staff/tickets/${active((await call('doctor', 'GET', `/api/staff/queues/${queues.A}`)).body).id}/no-show`)
  await callNext('doctor', 'A')
  await new Promise((r) => setTimeout(r, 150))
  assert.equal(sent.length, 1)
}))

test('app users choose their language and texts, and a new number asks again', () => withTexts(async (sent) => {
  const save = (body: object) => call('patient', 'PUT', '/api/my/settings', body)
  assert.equal((await save({ texts: true })).status, 400)
  const asked = await save({ texts: true, phone: '+92 300 7654321', language: 'ur' })
  assert.deepEqual([asked.body.texts, asked.body.confirming], [false, '+92 300 7654321'])
  assert.equal((await save({ texts: true, phone: '+92 300 7654321' })).status, 429) // one code a minute
  const confirm = (code: string) => call('patient', 'POST', '/api/my/settings/confirm', { code })
  const code = sent[0].body.match(/\d{6}/)![0]
  assert.equal((await confirm(code === '000000' ? '000001' : '000000')).status, 400)
  assert.deepEqual((await confirm(code)).body, { language: 'en', texts: true, phone: '+92 300 7654321', textsOn: true })
  assert.equal((await confirm(code)).status, 400)
  assert.doesNotMatch(JSON.stringify((await call('admin', 'GET', '/api/admin/texts')).body), new RegExp(code))
  await save({ language: 'ur' })
  const { body } = await call('patient', 'POST', '/api/my/join', { queueId: queues.A })
  await call('reception', 'POST', `/api/staff/tickets/${body.active.id}/check-in`)
  await callNext('doctor', 'A')
  await until(() => sent.some((t) => t.body.includes('آپ کی باری آ گئی ہے')))
  assert.ok(sent.every((t) => t.to === '+923007654321'))
  assert.equal((await save({ phone: '+92 300 1111111' })).body.texts, false)
}))

test('a phone code stops working after five guesses, and a number that fails can be corrected at once', () => withTexts(async (sent) => {
  const save = () => call('patient', 'PUT', '/api/my/settings', { texts: true, phone: '+92 300 7654321' })
  await pool.query('DELETE FROM phone_checks')
  const works = provider.send
  provider.send = async () => { throw new Error('No such number') }
  assert.equal((await save()).status, 502)
  provider.send = works
  assert.equal((await save()).status, 200)
  const code = sent[0].body.match(/\d{6}/)![0], wrong = code === '000000' ? '000001' : '000000'
  const confirm = (c: string) => call('patient', 'POST', '/api/my/settings/confirm', { code: c })
  await Promise.all(Array.from({ length: 5 }, () => confirm(wrong)))
  assert.equal((await confirm(code)).status, 400)
  assert.equal((await call('patient', 'GET', '/api/my/settings')).body.texts, false)
}))

test('app bookings are emailed with a calendar file that later changes replace', async () => {
  const original = mailer.send, emails: { subject: string; calendar: string }[] = []
  mailer.send = async (_to, subject, _text, calendar) => { emails.push({ subject, calendar: calendar ?? '' }) }
  try {
    const [free] = (await call(null, 'GET', `/api/queues/${queues.A}/slots`)).body
    const { body: [mine] } = await call('patient', 'POST', '/api/my/appointments', { queueId: queues.A, day: free.day, time: free.times[0] })
    await until(() => emails.length === 1)
    await call('patient', 'POST', `/api/my/appointments/${mine.id}/move`, { day: free.day, time: free.times[1] })
    await until(() => emails.length === 2)
    const file = await fetch(`${base}/api${mine.calendar}`)
    assert.match(file.headers.get('content-type')!, /text\/calendar/)
    const text = await file.text()
    // The hospital's local time must come out as the right moment anywhere in the world.
    const { rows: [a] } = await pool.query('SELECT (day + at)::timestamptz AS starts FROM appointments WHERE id = $1', [mine.id])
    assert.ok(text.includes(`DTSTART:${a.starts.toISOString().replace(/[-:]|\.\d+/g, '')}\r\n`))
    assert.ok(text.split('\r\n').every((l) => Buffer.byteLength(l) <= 75))
    await call('patient', 'POST', `/api/my/appointments/${mine.id}/cancel`)
    await until(() => emails.length === 3)
    assert.equal((await call('patient', 'POST', `/api/my/appointments/${mine.id}/cancel`)).status, 200) // a phone with a weak signal may repeat itself
    assert.deepEqual(emails.map((e) => e.subject), ['Your appointment is booked', 'Your appointment has moved', 'Your appointment was cancelled'])
    assert.equal(new Set(emails.map((e) => e.calendar.match(/UID:.*/)![0])).size, 1)
    assert.match(emails[2].calendar, /STATUS:CANCELLED/)
    assert.equal((await fetch(`${base}/api/calendar/${mine.id}/${'0'.repeat(32)}.ics`)).status, 404)
  } finally { mailer.send = original }
})

test('one number gets at most 20 texts a day, even all at once, and failures are explained', () => withTexts(async (sent) => {
  await Promise.all(Array.from({ length: 30 }, () => sendText('+923001234567', 'called', 'Hello')))
  assert.equal(sent.length, 20)
  provider.send = async () => { throw new Error('Not a mobile number') }
  await sendText('+923009999999', 'called', 'Hello')
  const { items } = (await call('admin', 'GET', '/api/admin/texts')).body
  assert.deepEqual([items[0].status, items[0].problem], ['failed', 'Not a mobile number'])
}))

test('a phone booking is confirmed, reminded and cancelled by text', () => withTexts(async (sent) => {
  const [free] = (await call(null, 'GET', `/api/queues/${queues.A}/slots`)).body
  const booked = await call('reception', 'POST', `/api/staff/queues/${queues.A}/appointments`, { name: 'Phoned In', phone: '03001234567', texts: true, day: free.day, time: free.times[0] })
  assert.equal(booked.status, 201)
  await until(() => sent.length === 1)
  assert.match(sent[0].body, /^Your appointment is booked\. Dr\. Sana Malik, \w{3} \d+ \w{3} at /)
  const { rows: [a] } = await pool.query(`UPDATE appointments SET day = current_date, at = localtime + interval '30 minutes' WHERE patient_name = 'Phoned In' AND status = 'booked' RETURNING id`)
  const { takeReminders } = await import('../src/appointments.ts')
  assert.deepEqual([await takeReminders(), await takeReminders()], [[a.id], []])
  await call('reception', 'POST', `/api/staff/appointments/${a.id}/cancel`)
  await until(() => sent.length === 2)
  assert.match(sent[1].body, /was cancelled.*Call the hospital/)
}))

test('the public demo never sends a real text', () => withTexts(async (sent) => {
  config.demo = true
  try { await sendText('+923001234567', 'called', 'Hello') } finally { config.demo = false }
  assert.equal(sent.length, 0)
  assert.equal((await pool.query('SELECT status FROM texts')).rows[0].status, 'demo')
}))

test('administrators write the Urdu names, and only in-use names are public', async () => {
  const names = async () => (await call(null, 'GET', '/api/names')).body
  assert.equal((await names()).Pharmacy, 'فارمیسی')
  await call('admin', 'PUT', '/api/admin/names', { english: 'Pharmacy', urdu: 'دوا خانہ' })
  await call('admin', 'PUT', '/api/admin/names', { english: 'Not a place here', urdu: 'کچھ' })
  assert.equal((await names()).Pharmacy, 'دوا خانہ')
  assert.equal((await names())['Not a place here'], undefined)
  await call('admin', 'PUT', '/api/admin/names', { show: false })
  assert.deepEqual(await names(), {})
  await call('admin', 'PUT', '/api/admin/names', { show: true })
  assert.equal((await call('doctor', 'PUT', '/api/admin/names', { show: false })).status, 403)
})

// ---- Public demo ----

test('demo login does not exist outside demo mode', async () => {
  assert.equal(config.demo, false)
  assert.deepEqual((await call(null, 'GET', '/api/config')).body, { demo: false, texts: false })
  assert.equal((await call(null, 'POST', '/api/auth/demo', { role: 'admin' })).status, 404)
})

test('demo visitors get their own patient, waiting patients, and cannot change the hospital', async () => {
  const demo = createServer(createApp(true))
  await new Promise<void>((r) => demo.listen(0, r))
  const send = async (method: string, path: string, body?: object, token = '') => {
    const res = await fetch(`http://localhost:${(demo.address() as AddressInfo).port}${path}`, {
      method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body && JSON.stringify(body),
    })
    return { status: res.status, body: await res.json() as any }
  }
  try {
    const [a, b] = await Promise.all([1, 2].map(() => send('POST', '/api/auth/demo', { role: 'patient' })))
    assert.notEqual(a.body.user.id, b.body.user.id)
    for (const g of [a, b]) assert.equal((await send('POST', '/api/my/join', { queueId: queues.A }, g.body.token)).status, 201)

    await pool.query(`UPDATE queues SET status = 'closed'`) // left behind by an earlier visitor
    const admin = (await send('POST', '/api/auth/demo', { role: 'admin' })).body.token
    const board = (await send('GET', `/api/staff/queues/${queues.A}`, undefined, admin)).body
    assert.equal(board.status, 'open')
    assert.ok(new Set(board.tickets.filter((t: any) => t.checkedIn).map((t: any) => t.patientName)).size >= 3)

    assert.equal((await send('GET', '/api/admin/setup', undefined, admin)).status, 200)
    assert.equal((await send('DELETE', '/API/Admin/queues/3', undefined, admin)).status, 403)
    assert.equal((await send('PUT', '/api/admin/staff/1/', {}, admin)).status, 403)
    for (const path of ['register', 'forgot', 'reset', 'Reset/']) assert.equal((await send('POST', `/api/auth/${path}`, {})).status, 403)
  } finally { demo.close() }
})

test('login limits count each visitor separately when the host names them in a header', async () => {
  const web = createServer(createApp())
  await new Promise<void>((r) => web.listen(0, r))
  const left = async (ip: string) => Number((await fetch(`http://localhost:${(web.address() as AddressInfo).port}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': ip }, body: '{}',
  })).headers.get('ratelimit-remaining'))
  try {
    assert.deepEqual([await left('203.0.113.1'), await left('203.0.113.2')], [19, 18]) // ignored unless switched on
    config.clientIpHeader = 'x-real-ip'
    assert.deepEqual([await left('203.0.113.1'), await left('203.0.113.1'), await left('203.0.113.2')], [19, 18, 19])
  } finally { config.clientIpHeader = ''; web.close() }
})

test('a tracking link shows one visit without the name, and takes a rating only when it is over', async () => {
  const added = (await call('reception', 'POST', `/api/staff/queues/${queues.A}/walk-in`, { name: 'Secret Person' })).body
  const link = `/api/track/${added.code}`
  const seen = await call(null, 'GET', link)
  assert.equal(seen.body.active.token, 'A-001')
  assert.doesNotMatch(JSON.stringify(seen.body), /Secret/)
  assert.equal((await call(null, 'POST', `${link}/feedback`, { rating: 5 })).status, 409)

  await callNext('doctor', 'A')
  const id = seen.body.active.id
  await call('doctor', 'POST', `/api/staff/tickets/${id}/start`)
  await call('doctor', 'POST', `/api/staff/tickets/${id}/complete`, { route: [] })
  assert.equal((await call(null, 'POST', `${link}/feedback`, { rating: 6 })).status, 400)
  assert.equal((await call(null, 'POST', `${link}/feedback`, { rating: 4 })).body.rating, 4)
  assert.equal((await call(null, 'POST', `${link}/feedback`, { rating: 5 })).body.rating, 5) // changed their mind

  assert.equal((await call(null, 'GET', `/api/track/${'0'.repeat(32)}`)).status, 404)
  await pool.query('UPDATE visits SET day = day - 1')
  assert.equal((await call(null, 'GET', link)).status, 404)
})

test('the live map shows tokens and rooms but never names', async () => {
  await walkIn('A', 'Secret Person'); await walkIn('A', 'Other Person')
  await callNext('doctor', 'A')
  const { body } = await call(null, 'GET', '/api/map')
  assert.doesNotMatch(JSON.stringify(body), /Person/)
  assert.deepEqual(body.people.map((p: any) => [p.token, p.status, p.roomId]), [['A-001', 'called', rooms.A], ['A-002', 'waiting', null]])
  assert.equal(body.lines.find((l: any) => l.id === queues.A).waiting, 1)
})

test('insights cover past days, compare with the period before, and are for administrators', async () => {
  assert.equal((await call('reception', 'GET', '/api/admin/insights')).status, 403)
  assert.equal((await call('admin', 'GET', '/api/admin/insights?days=8')).status, 400)
  const empty = (await call('admin', 'GET', '/api/admin/insights?days=7')).body
  assert.deepEqual([empty.current.seen, empty.current.wait, empty.daily.length], [0, null, 7])

  await walkIn('A', 'Yesterday')
  await pool.query('UPDATE tickets SET day = day - 1')
  assert.equal(await seedHistory(40), true, 'works around real tickets from past days')
  assert.equal(await seedHistory(40), false)
  const { body } = await call('admin', 'GET', '/api/admin/insights?days=7')
  const sum = (rows: any[]) => rows.reduce((n, r) => n + r.seen, 0)
  assert.ok(body.current.seen > 100 && body.previous.seen > 100)
  assert.equal(sum(body.daily), body.current.seen)
  assert.ok(sum(body.queues) > body.current.seen, 'someone seen in three departments is one patient')
  assert.ok(body.current.wait > 0)
  assert.ok(body.busy.every((b: any) => b.hour >= 7 && b.hour <= 17), 'hours use the hospital’s time zone')
  assert.equal(body.ratings.reduce((n: number, r: any) => n + r.count, 0), body.current.ratings)
  assert.equal((await call('admin', 'GET', `/api/staff/queues/${queues.A}`)).body.today.served, 0)
})

test('activity lists what staff did, newest first', async () => {
  await walkIn('A', 'One'); await callNext('doctor', 'A')
  const { body } = await call('admin', 'GET', '/api/admin/activity')
  assert.deepEqual(body.map((a: any) => [a.action, a.token, a.actor]), [['called', 'A-001', 'Dr. Sana Malik'], ['walk_in', 'A-001', 'Remy Desk']])
  assert.equal((await call('doctor', 'GET', '/api/admin/activity')).status, 403)
})

test('the demo autopilot moves patients along, but not where a visitor is working', async () => {
  const pilot = await autopilotUser()
  for (const p of ['A', 'B', 'L']) await walkIn(p, 'Someone')
  await callNext('lab', 'L') // a visitor is running the lab
  const { rows: [guest] } = await pool.query(`INSERT INTO users (name, email, password_hash, role) VALUES ('Guest', 'guest-x@demo.invalid', 'x', 'patient') RETURNING *`)
  await fetch(`${base}/api/my/join`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${signToken(guest, 0)}` }, body: JSON.stringify({ queueId: queues.A }) })
  await pool.query(`UPDATE tickets SET joined_at = joined_at - interval '20 minutes' WHERE patient_id = $1`, [guest.id])
  const abandoned = async () => (await pool.query('SELECT status FROM tickets WHERE patient_id = $1', [guest.id])).rows[0].status
  for (let i = 0; i < 60; i++) { // it picks its moves at random, so give it plenty of rounds
    await step(pilot)
    await pool.query(`UPDATE tickets SET called_at = called_at - interval '1 minute', started_at = started_at - interval '1 minute'`)
  }
  const state = async (prefix: string) => (await pool.query('SELECT status FROM tickets WHERE queue_id = $1 AND number = 1', [queues[prefix]])).rows[0]?.status
  assert.equal(await state('A'), 'waiting')
  assert.equal(await abandoned(), 'cancelled')
  assert.equal(await state('B'), 'done')
  assert.equal(await state('L'), 'called')
  assert.equal((await call(null, 'POST', '/api/auth/login', { email: pilot.email, password: 'none' })).status, 401)
})

const slotsOf = async (prefix: string) => (await call(null, 'GET', `/api/queues/${queues[prefix]}/slots`)).body as { day: string; times: string[] }[]
const bookedAt = async (prefix: string, name: string, minutes: number, late = 0) =>
  (await pool.query(`INSERT INTO appointments (queue_id, patient_name, day, at, late_minutes) VALUES ($1, $2, current_date, date_trunc('minute', localtime) + make_interval(mins => $3), $4) RETURNING id`, [queues[prefix], name, minutes, late])).rows[0].id
const arrives = (id: number) => call('reception', 'POST', `/api/staff/appointments/${id}/arrive`)

test('one time can be booked only once, even when patients race for it', async () => {
  const [, tomorrow] = await slotsOf('A')
  const { rows } = await pool.query(`INSERT INTO users (name, email, password_hash, role) SELECT 'R' || n, 'r' || n || '@demo.test', 'x', 'patient' FROM generate_series(1, 8) n RETURNING *`)
  const results = await Promise.all(rows.map((u) => fetch(`${base}/api/my/appointments`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${signToken(u, 0)}` }, body: JSON.stringify({ queueId: queues.A, day: tomorrow.day, time: '10:00' }),
  })))
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409, 409, 409, 409, 409, 409])
  assert.ok(!(await slotsOf('A')).find((d) => d.day === tomorrow.day)!.times.includes('10:00'))
})

test('patients book, move and cancel their own appointments, up to three', async () => {
  const [, d1, d2, d3, d4] = await slotsOf('A')
  const book = (day: string, time = '09:00') => call('patient', 'POST', '/api/my/appointments', { queueId: queues.A, day, time })
  const first = (await book(d1.day)).body[0]
  assert.equal((await book(d1.day, '11:00')).status, 409) // one a day with the same doctor
  assert.equal((await book(d1.day, '09:07')).status, 409) // not a real slot
  await book(d2.day); await book(d3.day)
  assert.equal((await book(d4.day)).status, 409)
  const moved = await call('patient', 'POST', `/api/my/appointments/${first.id}/move`, { day: d4.day, time: '12:30' })
  assert.deepEqual([moved.body.at(-1).day, moved.body.at(-1).time], [d4.day, '12:30'])
  assert.ok((await slotsOf('A')).find((d) => d.day === d1.day)!.times.includes('09:00'), 'the old time is free again')
  assert.equal((await call('patient', 'POST', `/api/my/appointments/${first.id}/late`, { minutes: 10 })).status, 409) // not today
  assert.equal((await call('patient', 'POST', `/api/my/appointments/${first.id}/cancel`)).body.length, 2)
  assert.equal((await call('patient', 'POST', '/api/my/appointments', { queueId: queues.L, day: d1.day, time: '09:00' })).status, 403)
  await register('someone-else')
  const { body: [still] } = await call('patient', 'GET', '/api/my/appointments')
  assert.equal((await call('someone-else', 'POST', `/api/my/appointments/${still.id}/cancel`)).status, 404)
})

test('a booked patient goes next once their time comes, but not before', async () => {
  await walkIn('A', 'Walk One'); await walkIn('A', 'Walk Two')
  const early = await bookedAt('A', 'Early Bird', 40), due = await bookedAt('A', 'On Time', 2)
  assert.equal((await arrives(early)).status, 200)
  const board = (await arrives(due)).body
  assert.deepEqual(board.tickets.map((t: any) => t.patientName), ['On Time', 'Walk One', 'Walk Two', 'Early Bird'])
  await walkIn('A', 'Urgent Case', 'Emergency')
  assert.equal(active((await callNext('doctor', 'A')).body).patientName, 'Urgent Case')
  const names = (await call('doctor', 'GET', `/api/staff/queues/${queues.A}`)).body.tickets.filter((t: any) => t.status === 'waiting').map((t: any) => t.patientName)
  assert.deepEqual(names, ['On Time', 'Walk One', 'Walk Two', 'Early Bird'])
})

test('coming more than 15 minutes late loses the slot, unless they said so', async () => {
  await walkIn('A', 'Walk One')
  const lost = await bookedAt('A', 'Very Late', -20), told = await bookedAt('A', 'Said So', -21, 20)
  await arrives(lost)
  const board = (await arrives(told)).body
  assert.deepEqual(board.tickets.map((t: any) => [t.patientName, !!t.slot]), [['Said So', true], ['Walk One', false], ['Very Late', false]])
  assert.equal((await arrives(told)).status, 404)
})

test('booked places are kept when walk-ins fill the day', async () => {
  await pool.query('UPDATE queues SET daily_limit = 2 WHERE id = $1', [queues.A])
  const id = await bookedAt('A', 'Booked', 3)
  assert.ok(await walkIn('A', 'Walk One'))
  assert.equal((await call('reception', 'POST', `/api/staff/queues/${queues.A}/walk-in`, { name: 'Walk Two' })).status, 409)
  assert.equal((await arrives(id)).status, 200)
})

test('scanning the poster checks in today’s appointment', async () => {
  const id = await bookedAt('A', 'Pat Sample', 1)
  await pool.query(`UPDATE appointments SET patient_id = (SELECT id FROM users WHERE email = 'patient@demo.test') WHERE id = $1`, [id])
  assert.equal((await call('patient', 'POST', '/api/my/join', { queueId: queues.A })).status, 409)
  const { code } = (await call('reception', 'GET', `/api/staff/queues/${queues.A}/qr`)).body
  const { body } = await call('patient', 'POST', '/api/my/scan', { code })
  assert.deepEqual([body.active.checkedIn, !!body.active.slot, body.active.ahead], [true, true, 0])
})

test('a day off closes the queue, warns about bookings and can be undone', async () => {
  const [today, tomorrow] = await slotsOf('A')
  await call('patient', 'POST', '/api/my/appointments', { queueId: queues.A, day: tomorrow.day, time: '10:00' })
  const off = (day: string, extra = {}) => call('admin', 'POST', '/api/admin/days', { queueIds: [queues.A], day, opens: null, closes: null, note: 'Holiday', ...extra })
  assert.deepEqual((await off(tomorrow.day)).body, { saved: false, inTheWay: 1, toCall: [] })
  assert.ok((await slotsOf('A')).some((d) => d.day === tomorrow.day), 'nothing changed yet')
  assert.equal((await off(tomorrow.day, { cancelBooked: true })).body.saved, true)
  assert.ok(!(await slotsOf('A')).some((d) => d.day === tomorrow.day))
  assert.deepEqual((await call('patient', 'GET', '/api/my/appointments')).body, [])

  const { rows: [{ d }] } = await pool.query('SELECT current_date AS d')
  await off(d)
  assert.equal((await call('patient', 'POST', '/api/my/join', { queueId: queues.A })).status, 409)
  assert.equal((await doctorA()).hours, 'off')
  assert.equal((await call('admin', 'DELETE', `/api/admin/days/${queues.A}/${d}`)).status, 200)
  assert.equal((await call('patient', 'POST', '/api/my/join', { queueId: queues.A })).status, 201)
  assert.equal((await off('2020-01-01')).status, 400)
  assert.equal((await call('doctor', 'POST', '/api/admin/days', {})).status, 403)
  assert.ok(today.times.length)
})

test('the autopilot checks in booked sample patients, but not in the tour’s queue', async () => {
  const [a, b] = [await bookedAt('A', 'Tour Queue', -1), await bookedAt('B', 'Sample Patient', -1)]
  const pilot = await autopilotUser()
  for (let i = 0; i < 40; i++) await step(pilot)
  const { rows } = await pool.query('SELECT id, status FROM appointments ORDER BY id')
  assert.deepEqual(rows, [{ id: a, status: 'booked' }, { id: b, status: 'arrived' }])
})

test('one account looks after several people, each with their own place', async () => {
  const child = (await call('patient', 'POST', '/api/my/people', { name: 'Ali Sample' })).body.id
  assert.equal((await call('patient', 'POST', '/api/my/join', { queueId: queues.A })).status, 201)
  const joined = await call('patient', 'POST', '/api/my/join', { queueId: queues.A, memberId: child })
  assert.equal(joined.body.active.token, 'A-002')
  assert.equal((await call('patient', 'POST', '/api/my/join', { queueId: queues.B, memberId: child })).status, 409)
  assert.equal((await call('patient', 'GET', '/api/my/visit')).body.active.token, 'A-001')
  assert.equal((await call('patient', 'GET', `/api/my/visit?member=${child}`)).body.active.token, 'A-002')
  assert.deepEqual((await call('patient', 'GET', '/api/my/people')).body.map((p: any) => p.token), ['A-001', 'A-002'])
  const board = (await call('doctor', 'GET', `/api/staff/queues/${queues.A}`)).body
  assert.equal(board.tickets[1].patientName, 'Ali Sample')
  assert.equal((await call('patient', 'DELETE', `/api/my/people/${child}`)).status, 409) // still in line
  for (let i = 0; i < 2; i++) assert.equal((await call('patient', 'POST', '/api/my/leave', { ticketId: joined.body.active.id })).status, 200) // the second is a repeat after a lost answer
  assert.equal((await call('patient', 'DELETE', `/api/my/people/${child}`)).body.length, 1)
  assert.equal((await call('someone-else', 'GET', `/api/my/visit?member=${child}`)).status, 404)
})

test('moving a line to another doctor keeps its order, priority and patients', async () => {
  await walkIn('B', 'Already Here')
  for (const n of ['First One', 'Second One']) await walkIn('A', n)
  await walkIn('A', 'Urgent One', 'Emergency')
  const move = (who: string, body: object) => call(who, 'POST', `/api/staff/queues/${queues.A}/move`, body)
  assert.equal((await move('reception', { to: queues.L })).status, 400) // another department
  assert.equal((await move('lab', { to: queues.B })).status, 403)
  const left = (await move('doctor', { to: queues.B })).body
  assert.equal(left.tickets.length, 0)
  const names = (await call('reception', 'GET', `/api/staff/queues/${queues.B}`)).body.tickets.map((t: any) => [t.token, t.patientName])
  assert.deepEqual(names, [['B-002', 'Urgent One'], ['B-001', 'Already Here'], ['B-003', 'First One'], ['B-004', 'Second One']])
  assert.equal((await move('doctor', { to: queues.B })).status, 409) // nobody left
  const screen = (await call(null, 'GET', '/api/display/1')).body.next
  assert.deepEqual(screen, ['B-002', 'B-001', 'B-003', 'B-004']) // the order they will be called in

  // Two staff moving lines in opposite directions at once must not block each other.
  await walkIn('A', 'Crossing Over')
  const both = await Promise.all([move('reception', { to: queues.B }), call('reception', 'POST', `/api/staff/queues/${queues.B}/move`, { to: queues.A })])
  assert.ok(both.every((r) => r.status === 200 || r.status === 409))
  const { rows: [{ count }] } = await pool.query(`SELECT count(*) FROM tickets WHERE status = 'waiting'`)
  assert.equal(count, 5)
})

test('staff find patients by name, phone or token, but only in their own queues', async () => {
  await call('reception', 'POST', `/api/staff/queues/${queues.A}/walk-in`, { name: 'Zara Iqbal', phone: '0300 123 4567' })
  await bookedAt('B', 'Zara Later', 60)
  const find = async (who: string, q: string) => (await call(who, 'GET', `/api/staff/search?q=${encodeURIComponent(q)}`)).body.map((r: any) => r.name)
  assert.deepEqual(await find('reception', 'zara'), ['Zara Iqbal', 'Zara Later'])
  assert.deepEqual(await find('reception', '1234567'), ['Zara Iqbal'])
  assert.deepEqual(await find('reception', 'a-001'), ['Zara Iqbal'])
  assert.deepEqual(await find('doctor', 'zara'), ['Zara Iqbal'])
  assert.deepEqual(await find('lab', 'zara'), [])
  assert.deepEqual(await find('reception', '%%'), [])
  assert.equal((await call('patient', 'GET', '/api/staff/search?q=zara')).status, 403)
})

test('the kiosk can add patients and nothing else, until its address is replaced', async () => {
  const { code } = (await call('reception', 'GET', '/api/staff/kiosk')).body
  const add = (queueId: number, c = code) => call(null, 'POST', `/api/kiosk/${c}`, { queueId, name: 'Kiosk Person' })
  const { status, body } = await add(queues.A)
  assert.deepEqual([status, body.token, body.ahead], [201, 'A-001', 0])
  assert.equal(JSON.stringify(body).includes('Kiosk Person'), false)
  assert.equal((await add(queues.L)).status, 403)
  assert.equal((await add(queues.A, 'f'.repeat(32))).status, 404)
  assert.equal((await call('admin', 'POST', '/api/admin/kiosk')).status, 200)
  assert.equal((await add(queues.A)).status, 404)
})

test('advice reaches the patient, but not the shared link', async () => {
  const { body: visit } = await call('patient', 'POST', '/api/my/scan', { code: (await call('reception', 'GET', `/api/staff/queues/${queues.A}/qr`)).body.code })
  await callNext('doctor', 'A')
  await call('doctor', 'POST', `/api/staff/tickets/${visit.active.id}/start`)
  await call('doctor', 'POST', `/api/staff/tickets/${visit.active.id}/complete`, { advice: 'Rest for two days.' })
  assert.equal((await call('patient', 'GET', '/api/my/visit')).body.steps[0].advice, 'Rest for two days.')
  assert.equal(JSON.stringify((await call(null, 'GET', `/api/track/${visit.code}`)).body).includes('Rest'), false)
  assert.equal((await call('patient', 'GET', '/api/my/history')).body[0].steps[0].advice, 'Rest for two days.')
})

test('a hospital notice ends after its last day', async () => {
  const save = (noticeUntil: string | null) => call('admin', 'PUT', '/api/admin/hospital', { name: 'Test Hospital', notice: 'Car park closed', noticeUntil })
  const shown = async () => (await call(null, 'GET', '/api/hospital')).body.notice
  await save(null)
  assert.equal(await shown(), 'Car park closed')
  await save('2020-01-01')
  assert.equal(await shown(), '')
  assert.equal((await call('reception', 'PUT', '/api/admin/hospital', { name: 'X' })).status, 403)
})

/** A walk-in the doctor is seeing now. */
async function seeing(name = 'Ora Case', body: object = {}) {
  await call('reception', 'POST', `/api/staff/queues/${queues.A}/walk-in`, { name, ...body })
  await callNext('doctor', 'A')
  const t = active((await call('doctor', 'GET', `/api/staff/queues/${queues.A}`)).body)
  await call('doctor', 'POST', `/api/staff/tickets/${t.id}/start`)
  return { ticket: t.id as number, file: t.fileId as number }
}
const openFile = (who: string, file: number) => call(who, 'GET', `/api/care/files/${file}`)
const medicine = { medicine: 'Paracetamol 500 mg', dose: '1 tablet', howOften: 'Twice a day', days: 5 }

test('one patient goes from nurse to doctor to lab to pharmacy on one file', async () => {
  await call('reception', 'POST', `/api/staff/queues/${queues.A}/walk-in`, { name: 'Ora Case' })
  const { patients } = (await call('nurse', 'GET', '/api/care/waiting')).body
  const file = patients[0].fileId
  assert.equal((await call('nurse', 'POST', `/api/care/files/${file}/vitals`, { temperature: 37.2, systolic: 120, diastolic: 80 })).status, 200)
  assert.equal((await call('nurse', 'POST', `/api/care/files/${file}/vitals`, { systolic: 80, diastolic: 120 })).status, 400)
  assert.equal((await call('nurse', 'POST', `/api/care/files/${file}/notes`, { kind: 'allergy', name: 'Penicillin' })).status, 200)
  assert.equal((await openFile('nurse', file)).body.consultations, null)

  await callNext('doctor', 'A')
  const ticket = active((await call('doctor', 'GET', `/api/staff/queues/${queues.A}`)).body).id
  assert.equal((await call('doctor', 'PUT', `/api/care/tickets/${ticket}/consultation`, { diagnosis: 'Too early' })).status, 409) // not started
  await call('doctor', 'POST', `/api/staff/tickets/${ticket}/start`)
  const seen = (await openFile('doctor', file)).body
  assert.equal(seen.vitals[0].temperature, 37.2)
  assert.equal(seen.ticketId, ticket)
  assert.equal((await call('doctor', 'PUT', `/api/care/tickets/${ticket}/consultation`, { notes: 'Working note', diagnosis: 'Throat infection' })).status, 200)
  assert.equal((await call('doctor', 'POST', `/api/care/tickets/${ticket}/tests`, { tests: ['blood-count', 'sugar'] })).status, 200)
  assert.equal((await call('doctor', 'POST', `/api/care/tickets/${ticket}/prescriptions`, medicine)).body.saved, true)
  assert.equal((await openFile('lab', file)).status, 403) // not sent there yet
  await call('doctor', 'POST', `/api/staff/tickets/${ticket}/complete`, { route: [queues.L, queues.P] })
  assert.equal((await call('doctor', 'PUT', `/api/care/tickets/${ticket}/consultation`, { diagnosis: 'Changed' })).status, 409)

  const coming = (await call('pharmacy', 'GET', `/api/care/queues/${queues.P}`)).body.coming
  assert.deepEqual(coming.map((c: any) => [c.name, c.items]), [['Ora Case', ['Paracetamol 500 mg, 1 tablet']]]) // can be prepared before they arrive
  const lab = (await openFile('lab', file)).body
  assert.deepEqual([lab.consultations, lab.prescriptions, lab.vitals], [null, null, null])
  const count = lab.orders.find((o: any) => o.test === 'blood-count').id
  const save = (values: object, correct = false) => call('lab', 'POST', `/api/care/tests/${count}/result`, { values, correct })
  assert.equal((await save({ Haemoglobin: '9' })).status, 400)
  const both = await Promise.all([1, 2].map(() => save({ Haemoglobin: '9', 'White cells': '7', Platelets: '250' })))
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
  assert.equal((await save({ Haemoglobin: '13', 'White cells': '7', Platelets: '250' }, true)).status, 200)
  const results = (await call('doctor', 'GET', `/api/care/queues/${queues.A}`)).body.results[0]
  assert.deepEqual([results.done, results.total, results.outside], [1, 2, false])
  assert.equal((await openFile('doctor', file)).body.orders.find((o: any) => o.test === 'blood-count').corrections, 1)

  const pharmacy = (await openFile('pharmacy', file)).body
  assert.deepEqual([pharmacy.consultations, pharmacy.orders], [null, null])
  await batch(medicine.medicine, 5, 100)
  const give = () => call('pharmacy', 'POST', `/api/care/prescriptions/${pharmacy.prescriptions[0].id}/handled`, { given: true })
  assert.deepEqual((await Promise.all([give(), give()])).map((r) => r.status).sort(), [200, 409])
})

test('files open only for people treating the patient, and every opening is recorded', async () => {
  const { file } = await seeing()
  for (const who of ['admin', 'reception', 'patient']) assert.equal((await openFile(who, file)).status, 403)
  for (const who of ['lab', 'pharmacy']) assert.equal((await openFile(who, file)).status, 403)
  await openFile('doctor', file); await openFile('doctor', file)
  await openFile('nurse', file)
  const views = (await call('admin', 'GET', '/api/admin/file-views')).body
  assert.deepEqual(views.map((v: any) => v.who).sort(), ['Dr. Sana Malik', 'Nour Aziz'])
  assert.equal(JSON.stringify(views).includes('Ora Case'), false)
  await pool.query(`UPDATE visits SET day = current_date - 1`)
  assert.equal((await openFile('doctor', file)).status, 403) // yesterday's patient
  assert.equal((await call('nurse', 'POST', `/api/staff/queues/${queues.A}/call-next`, { counterId: rooms.A })).status, 403)
})

test('an allergy stops a prescription until the doctor gives a reason', async () => {
  const { ticket, file } = await seeing()
  await call('doctor', 'POST', `/api/care/files/${file}/notes`, { kind: 'allergy', name: 'Penicillin' })
  assert.equal((await call('doctor', 'POST', `/api/care/files/${file}/notes`, { kind: 'allergy', name: 'penicillin' })).status, 409)
  const prescribe = (body: object) => call('doctor', 'POST', `/api/care/tickets/${ticket}/prescriptions`, { ...medicine, ...body })
  const warned = (await prescribe({ medicine: 'Amoxicillin 500 mg' })).body // the same family
  assert.deepEqual([warned.saved, warned.warning], [false, 'Ora Case is allergic to Penicillin.'])
  assert.equal((await openFile('doctor', file)).body.prescriptions.length, 0)
  assert.equal((await prescribe({ medicine: 'Amoxicillin 500 mg', allergyReason: 'Tolerated last year' })).body.saved, true)
  const [p] = (await openFile('doctor', file)).body.prescriptions
  assert.equal(p.allergyReason, 'Tolerated last year')
  assert.equal((await call('doctor', 'DELETE', `/api/care/prescriptions/${p.id}`)).status, 200)
  assert.equal((await openFile('doctor', file)).body.prescriptions.length, 0)
})

test('returning patients keep one file, and a kiosk visit can be joined to it', async () => {
  const { ticket, file } = await seeing('Rana Return')
  await call('doctor', 'PUT', `/api/care/tickets/${ticket}/consultation`, { diagnosis: 'Asthma' })
  const again = () => call('reception', 'POST', `/api/staff/queues/${queues.B}/walk-in`, { name: 'x x', fileId: file })
  assert.equal((await again()).status, 409) // still with the doctor
  await call('doctor', 'POST', `/api/staff/tickets/${ticket}/complete`)
  assert.equal((await again()).status, 201)
  await pool.query(`UPDATE tickets SET status = 'done'`)

  const { code } = (await call('reception', 'GET', '/api/staff/kiosk')).body
  await call(null, 'POST', `/api/kiosk/${code}`, { queueId: queues.A, name: 'R Return' })
  const t = (await call('doctor', 'GET', `/api/staff/queues/${queues.A}`)).body.tickets[0]
  assert.notEqual(t.fileId, file)
  await call('nurse', 'POST', `/api/care/files/${t.fileId}/vitals`, { pulse: 70 })
  const [found] = (await call('reception', 'GET', '/api/staff/files?q=rana')).body
  assert.deepEqual([found.id, Object.keys(found).includes('bloodGroup')], [file, false])
  assert.equal((await call('doctor', 'GET', '/api/staff/files?q=rana')).status, 403)
  assert.equal((await call('reception', 'POST', `/api/staff/tickets/${t.id}/file`, { fileId: file })).status, 200)
  const joined = (await openFile('doctor', file)).body
  assert.deepEqual([joined.vitals[0].pulse, joined.consultations[0].diagnosis], [70, 'Asthma'])
  assert.equal((await pool.query('SELECT count(*) FROM patient_files')).rows[0].count, 1)
})

test('patients see their own record and who opened it, but not working notes', async () => {
  const child = (await call('patient', 'POST', '/api/my/people', { name: 'Sam Sample' })).body.id
  await call('patient', 'POST', '/api/my/health/notes', { memberId: child, kind: 'allergy', name: 'Peanuts' })
  const { code } = (await call('reception', 'GET', `/api/staff/queues/${queues.A}/qr`)).body
  await call('patient', 'POST', '/api/my/scan', { code, memberId: child })
  await callNext('doctor', 'A')
  const t = active((await call('doctor', 'GET', `/api/staff/queues/${queues.A}`)).body)
  await call('doctor', 'POST', `/api/staff/tickets/${t.id}/start`)
  assert.equal((await openFile('doctor', t.fileId)).body.notes[0].name, 'Peanuts')
  await call('doctor', 'PUT', `/api/care/tickets/${t.id}/consultation`, { notes: 'Worried parent', diagnosis: 'Eczema' })
  await call('doctor', 'POST', `/api/care/files/${t.fileId}/notes`, { kind: 'condition', name: 'Eczema' })
  const last = (await slotsOf('A')).at(-1)!, slot = { day: last.day, time: last.times[0] }
  assert.equal((await call('doctor', 'POST', `/api/care/tickets/${t.id}/follow-up`, slot)).status, 200)
  assert.equal((await call('patient', 'GET', `/api/my/appointments?member=${child}`)).body.length, 1)

  const health = (await call('patient', 'GET', `/api/my/health?member=${child}`)).body
  assert.equal(health.diagnoses[0].diagnosis, 'Eczema')
  assert.equal(health.opened[0].name, 'Dr. Sana Malik')
  assert.equal(JSON.stringify(health).includes('Worried'), false)
  const remove = (name: string) => call('patient', 'DELETE', `/api/my/health/notes/${health.notes.find((n: any) => n.name === name).id}?member=${child}`)
  assert.equal((await remove('Eczema')).status, 409) // the hospital's, not theirs
  assert.equal((await remove('Peanuts')).body.notes.length, 1)
  assert.deepEqual((await call('patient', 'GET', '/api/my/health')).body.notes, []) // the parent's own file is separate
})

const press = () => ({ key: Math.random().toString(36).slice(2).padEnd(12, 'x') })
const onBill = (id: number, method: string, path: string, body?: object) => call('cashier', method, `/api/billing/bills/${id}${path}`, body)
/** A finished consultation at 40.00 and a blood count at 12.00. */
async function billed(name = 'Bill Case') {
  const { ticket, file } = await seeing(name)
  await call('doctor', 'POST', `/api/care/tickets/${ticket}/tests`, { tests: ['blood-count'] })
  await call('doctor', 'POST', `/api/care/tickets/${ticket}/prescriptions`, { ...medicine, medicine: 'Rare syrup' })
  await call('doctor', 'POST', `/api/staff/tickets/${ticket}/complete`, { route: [queues.L, queues.P] })
  const order = (await openFile('lab', file)).body.orders[0].id
  const save = (correct: boolean) => call('lab', 'POST', `/api/care/tests/${order}/result`, { values: { Haemoglobin: '13', 'White cells': '7', Platelets: '250' }, correct })
  await save(false); await save(true) // a correction isn't charged again
  const [row] = (await call('cashier', 'GET', '/api/billing/bills')).body
  return { id: row.id as number, file }
}

test('a bill builds itself once from what was done', async () => {
  const { id, file } = await billed()
  let bill = (await onBill(id, 'GET', '')).body
  assert.deepEqual(bill.charges.map((c: any) => [c.name, c.unitPrice]), [['Consultation, Dr. Sana Malik', 4000], ['Full blood count', 1200]])
  assert.deepEqual([bill.total, bill.due, bill.stillHere], [5200, 5200, true])

  const [p] = (await openFile('pharmacy', file)).body.prescriptions
  await call('pharmacy', 'POST', `/api/care/prescriptions/${p.id}/handled`, { given: true })
  bill = (await onBill(id, 'GET', '')).body
  assert.deepEqual([bill.due, bill.unpriced], [5200, 1]) // not on the price list, so a cashier decides
  const syrup = bill.charges[2].id
  assert.equal((await onBill(id, 'PUT', `/items/${syrup}`, { price: 333 })).body.due, 5533)
  assert.equal((await onBill(id, 'PUT', `/items/${syrup}`, { price: 1 })).status, 409)
  assert.equal((await onBill(id, 'POST', `/items/${syrup}/cancel`, { reason: '' })).status, 400)
  assert.equal((await onBill(id, 'POST', `/items/${syrup}/cancel`, { reason: 'Given back' })).body.due, 5200)
  assert.equal((await onBill(id, 'GET', '')).body.charges.length, 3) // stays visible, and doesn't come back
  await pool.query('UPDATE services SET price = 9900 WHERE ref = $1', ['blood-count'])
  assert.equal((await onBill(id, 'GET', '')).body.due, 5200) // a new price never changes an old bill
  await pool.query('UPDATE services SET price = 1200 WHERE ref = $1', ['blood-count'])
})

test('payments can’t pass what is owed, and a repeated press counts once', async () => {
  const { id } = await billed()
  const pay = (body: object) => onBill(id, 'POST', '/payments', { method: 'card', amount: 5200, ...press(), ...body })
  assert.equal((await pay({ method: 'cash' })).status, 409) // no drawer open
  assert.equal((await pay({ amount: 5201 })).status, 409)
  assert.equal((await pay({ amount: 12.5 })).status, 400)
  const same = { ...press(), amount: 1000 }
  assert.deepEqual((await Promise.all([pay(same), pay(same)])).map((r) => r.status), [200, 200])
  assert.equal((await onBill(id, 'GET', '')).body.due, 4200)
  const both = await Promise.all([pay({ amount: 4200 }), pay({ amount: 4200 })]) // two cashiers
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])

  const refund = (body: object) => onBill(id, 'POST', '/refunds', { method: 'card', amount: 200, reason: 'Charged by mistake', ...press(), ...body })
  assert.equal((await refund({ reason: '' })).status, 400)
  assert.equal((await refund({ method: 'cash' })).status, 409) // it was paid by card
  assert.deepEqual((await Promise.all([refund({ amount: 5000 }), refund({ amount: 5000 })])).map((r) => r.status).sort(), [200, 409])
  assert.equal((await onBill(id, 'GET', '')).body.due, 5000)
})

test('discounts and insurance split a bill without losing a cent', async () => {
  const { id } = await billed()
  const { payers } = (await call('cashier', 'GET', '/api/billing/choices')).body
  const insurer = payers.find((p: any) => p.percent === 80)
  assert.equal((await onBill(id, 'POST', '/discounts', { amount: 5201, reason: 'Too much' })).status, 409)
  await onBill(id, 'POST', '/discounts', { amount: 197, reason: 'Staff family' })
  let b = (await onBill(id, 'PUT', '/payer', { payerId: insurer.id, policy: 'N-1' })).body
  assert.deepEqual([b.payerShare, b.due], [4002, 1001]) // 80% of 50.03 is 40.024
  assert.equal(b.total - b.discount, b.payerShare + b.due)
  assert.equal((await onBill(id, 'POST', '/payments', { method: 'transfer', amount: 4003, ...press() })).status, 409)
  b = (await onBill(id, 'POST', '/payments', { method: 'transfer', amount: 4002, ...press() })).body
  assert.deepEqual([b.payerDue, b.due], [0, 1001])
  assert.equal((await onBill(id, 'PUT', '/payer', { payerId: null })).status, 409)
})

test('the drawer and the day’s report match to the last cent', async () => {
  const { id } = await billed()
  const shift = (path: string, body: object) => call('cashier', 'POST', `/api/billing/shift${path}`, body)
  const opened = await Promise.all([shift('', { startCash: 10_000 }), shift('', { startCash: 10_000 })])
  assert.deepEqual(opened.map((r) => r.status).sort(), [200, 409])
  await onBill(id, 'POST', '/payments', { method: 'cash', amount: 3003, ...press() })
  await onBill(id, 'POST', '/payments', { method: 'card', amount: 2000, ...press() })
  await onBill(id, 'POST', '/refunds', { method: 'cash', amount: 502, reason: 'Paid too much', ...press() })
  const wrong = (await shift('/close', { counted: 12_500 })).body
  assert.deepEqual(wrong, { closed: false, expected: 12_501 }) // one cent short needs a note
  assert.equal((await shift('/close', { counted: 12_500, note: 'One cent missing' })).body.closed, true)
  assert.equal((await onBill(id, 'POST', '/payments', { method: 'cash', amount: 1, ...press() })).status, 409)

  const { rows: [{ day }] } = await pool.query('SELECT current_date AS day')
  const r = (await call('admin', 'GET', `/api/admin/money?day=${day}`)).body
  assert.equal(r.bills.total - r.bills.discount, r.bills.payerShare + r.bills.paid + r.bills.due)
  const taken = r.methods.reduce((sum: number, m: any) => sum + m.taken - m.refunded, 0)
  assert.deepEqual([taken, r.bills.paid], [4501, 4501])
  assert.equal(r.shifts[0].startCash + r.shifts[0].cash, r.shifts[0].expected)
  assert.deepEqual(r.changes.map((c: any) => [c.what, c.by, c.reason]), [['refund', 'Cato Lind', 'Paid too much']])
})

test('only cashiers open bills, and patients see and pay their own', async () => {
  const { id } = await billed()
  for (const who of ['admin', 'reception', 'doctor', 'nurse', 'patient']) assert.equal((await call(who, 'GET', `/api/billing/bills/${id}`)).status, 403)
  assert.equal((await call('cashier', 'GET', '/api/admin/prices')).status, 403)
  assert.deepEqual((await call('patient', 'GET', '/api/my/bills')).body, [])
  assert.equal((await call('patient', 'POST', `/api/my/bills/${id}/pay`, { amount: 5200, ...press() })).status, 403) // only the demo has pretend payments
  await pool.query(`UPDATE visits SET patient_id = (SELECT id FROM users WHERE email = 'patient@demo.test')`)
  const [mine] = (await call('patient', 'GET', '/api/my/bills')).body
  assert.equal(mine.due, 5200)
  assert.equal(JSON.stringify(mine).includes('Cato'), false)
  await call('admin', 'PUT', '/api/admin/prices', { kind: 'medicine', name: 'New tablet', price: 700 })
  const listed = async () => (await call('cashier', 'GET', '/api/billing/choices')).body.services.some((s: any) => s.name === 'New tablet')
  assert.equal(await listed(), true)
  await call('admin', 'PUT', '/api/admin/prices', { kind: 'medicine', name: 'New tablet', price: null })
  assert.equal(await listed(), false)
})

// ---- Emergency and wards ----

const board = async (prefix: string) => (await call('reception', 'GET', `/api/staff/queues/${queues[prefix]}`)).body
const assess = (ticketId: number, level: number, who = 'nurse') => call(who, 'POST', `/api/care/tickets/${ticketId}/triage`, { level, reason: 'Assessed at the door' })

test('emergency calls the sickest first, and is never full or closed', async () => {
  await pool.query('UPDATE queues SET daily_limit = 1')
  for (const name of ['First Minor', 'Second Unassessed', 'Third Severe', 'Fourth Medium']) assert.ok(await walkIn('E', name))
  const id = Object.fromEntries((await board('E')).tickets.map((t: any) => [t.patientName.split(' ')[1], t.id]))
  assert.equal((await assess(id.Minor, 5)).status, 200)
  assert.equal((await assess(id.Severe, 2)).status, 200)
  assert.equal((await assess(id.Medium, 4)).status, 200)
  assert.deepEqual((await board('E')).tickets.map((t: any) => t.patientName.split(' ')[1]), ['Severe', 'Unassessed', 'Medium', 'Minor'])
  assert.equal(active((await callNext('emergency', 'E')).body).patientName, 'Third Severe')
  assert.equal((await assess(id.Severe, 1)).status, 409) // already in a bay
  await assess(id.Minor, 1) // they got worse
  assert.equal((await board('E')).tickets.find((t: any) => t.status === 'waiting').patientName, 'First Minor')
  assert.equal((await call('emergency', 'POST', `/api/staff/queues/${queues.E}/status`, { status: 'closed' })).status, 409)
  assert.doesNotMatch(JSON.stringify(await board('E')), /Assessed at the door/) // reception sees the level, not the reason
  await walkIn('A', 'Not Emergency')
  assert.equal((await assess((await board('A')).tickets[0].id, 2)).status, 404)
  assert.equal((await assess(id.Medium, 2, 'lab')).status, 403)
  assert.equal((await call('patient', 'POST', '/api/my/join', { queueId: queues.E })).status, 403)
})

/** Someone the doctor has just asked for a bed for. */
async function admit(name: string, who = 'doctor', prefix = 'A') {
  await walkIn(prefix, name)
  const ticket = active((await callNext(who, prefix)).body)
  await call(who, 'POST', `/api/staff/tickets/${ticket.id}/start`)
  const { wards } = (await call('nurse', 'GET', '/api/care/wards')).body
  assert.equal((await call(who, 'POST', `/api/care/tickets/${ticket.id}/admit`, { wardId: wards[0].id, reason: 'Needs watching' })).status, 200)
  await call(who, 'POST', `/api/staff/tickets/${ticket.id}/complete`, {})
  const { rows: [s] } = await pool.query('SELECT s.id, s.file_id AS file, s.visit_id AS visit FROM stays s ORDER BY id DESC LIMIT 1')
  return { ...s, ticket: ticket.id, beds: wards[0].beds.map((b: any) => b.id) as number[] }
}
const toBed = (stay: number, bedId: number, who = 'nurse') => call(who, 'POST', `/api/care/stays/${stay}/bed`, { bedId })
const LEAVE = { diagnosis: 'Better', treatment: 'Watched overnight', medicines: '', advice: 'Rest', usualDoctor: 'Dr. Elsewhere' }

test('one bed is never given to two patients, even at the same moment', async () => {
  const a = await admit('Bed One'), b = await admit('Bed Two'), c = await admit('Bed Three')
  const results = await Promise.all([a, b, c].map((s) => toBed(s.id, a.beds[0])))
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409])
  const { rows } = await pool.query('SELECT count(*) AS n FROM bed_uses WHERE to_at IS NULL')
  assert.equal(rows[0].n, 1)
  // Two nurses moving one patient to different beds leave them in exactly one.
  const inBed = [a, b, c][results.findIndex((r) => r.status === 200)]
  await Promise.all([toBed(inBed.id, a.beds[1]), toBed(inBed.id, a.beds[2])])
  assert.equal((await pool.query('SELECT 1 FROM bed_uses WHERE stay_id = $1 AND to_at IS NULL', [inBed.id])).rowCount, 1)
  assert.equal((await toBed(b.id, a.beds[0])).status, 409) // it needs cleaning first
  assert.equal((await call('nurse', 'POST', `/api/care/beds/${a.beds[0]}`, { state: 'ready' })).status, 200)
  assert.equal((await toBed(b.id === inBed.id ? c.id : b.id, a.beds[0], 'doctor')).status, 403)
  assert.equal((await toBed(b.id === inBed.id ? c.id : b.id, a.beds[0])).status, 200)
  assert.equal((await call('nurse', 'POST', `/api/care/beds/${a.beds[0]}`, { state: 'closed' })).status, 409)
})

test('each dose is recorded once, late ones show, and a stopped medicine leaves no gap', async () => {
  const s = await admit('Dose Person')
  await toBed(s.id, s.beds[0])
  const order = (body: object, who = 'doctor') => call(who, 'POST', `/api/care/stays/${s.id}/medicines`, { medicine: 'Amoxicillin 500 mg', dose: '1 capsule', times: ['08:00', '20:00'], ...body })
  assert.equal((await order({}, 'emergency')).status, 403)
  assert.equal((await order({ times: [] })).status, 400)
  await call('nurse', 'POST', `/api/care/files/${s.file}/notes`, { kind: 'allergy', name: 'Penicillin' })
  assert.match((await order({})).body.warning, /allergic to Penicillin/)
  assert.equal((await order({ allergyReason: 'Mild rash years ago' })).body.saved, true)
  await pool.query(`UPDATE ward_medicines SET started_at = current_date::timestamptz`) // it's noon, so 08:00 is late
  const read = async () => (await call('nurse', 'GET', `/api/care/stays/${s.id}`)).body
  const stay = await read()
  assert.equal(stay.due.length, 1)
  const ward = (await call('nurse', 'GET', `/api/care/wards`)).body.wards[0]
  assert.equal(ward.beds[0].stay.late, 1)
  const give = (id: number, body: object, who = 'nurse') => call(who, 'POST', `/api/care/ward-medicines/${id}/doses`, { dueAt: null, given: true, ...body })
  const [{ medicineId, dueAt }] = stay.due
  assert.equal((await give(medicineId, { dueAt }, 'doctor')).status, 403)
  assert.equal((await give(medicineId, { dueAt, given: false })).status, 400) // needs a reason
  const both = await Promise.all([give(medicineId, { dueAt }), give(medicineId, { dueAt })])
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
  assert.equal((await give(medicineId, { dueAt: new Date(Date.parse(dueAt) + 12 * 3600_000).toISOString() })).status, 409) // not due yet
  assert.equal((await read()).due.length, 0)
  // When needed: never twice within the gap.
  await order({ medicine: 'Paracetamol 500 mg', times: [], gapHours: 6 })
  const needed = (await read()).medicines.find((m: any) => m.gapHours)
  const twice = await Promise.all([give(needed.id, {}), give(needed.id, {})])
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409])
  // Too close to the last dose asks first.
  await order({ medicine: 'Ondansetron 4 mg', times: ['10:00', '18:00'] })
  await pool.query(`UPDATE ward_medicines SET started_at = current_date::timestamptz - interval '1 day' WHERE medicine LIKE 'Ondansetron%'`)
  const late = (await read()).due
  assert.equal(late.length, 3) // yesterday 10:00 and 18:00, today 10:00
  assert.equal((await give(late[0].medicineId, { dueAt: late[0].dueAt })).body.saved, true)
  assert.match((await give(late[0].medicineId, { dueAt: late[1].dueAt })).body.warning, /closer than usual/)
  assert.equal((await give(late[0].medicineId, { dueAt: late[1].dueAt, sure: true })).body.saved, true)
  assert.equal((await call('doctor', 'POST', `/api/care/ward-medicines/${late[0].medicineId}/stop`)).status, 200)
  assert.ok((await read()).doses.some((d: any) => !d.given && d.note.startsWith('Not recorded')))
  assert.equal((await give(late[0].medicineId, { dueAt: late[2].dueAt })).status, 409)
})

test('a repeating task plans its next time, and one person finishes it', async () => {
  const s = await admit('Task Person')
  await toBed(s.id, s.beds[0])
  await call('doctor', 'POST', `/api/care/stays/${s.id}/tasks`, { what: 'Check temperature', inMinutes: 5, repeatHours: 4 })
  const tasks = async () => (await call('nurse', 'GET', `/api/care/stays/${s.id}`)).body.tasks
  const [task] = await tasks()
  const done = await Promise.all([1, 2].map(() => call('nurse', 'POST', `/api/care/ward-tasks/${task.id}`, {})))
  assert.deepEqual(done.map((r) => r.status).sort(), [200, 409])
  assert.deepEqual((await tasks()).map((t: any) => !!t.doneAt), [false, true])
  const work = (await call('nurse', 'GET', `/api/care/wards/${(await call('nurse', 'GET', '/api/care/wards')).body.wards[0].id}`)).body
  assert.equal(work.patients.length, 1)
  assert.equal(work.due.length, 0) // the next one is four hours away
})

test('ward files open only for nurses, the responsible doctor and the surgeon', async () => {
  const s = await admit('Private Person')
  await toBed(s.id, s.beds[0])
  await pool.query(`UPDATE visits SET day = current_date - 3`)
  await pool.query(`UPDATE tickets SET day = current_date - 3`)
  const file = (who: string) => call(who, 'GET', `/api/care/files/${s.file}`)
  const stay = (who: string) => call(who, 'GET', `/api/care/stays/${s.id}`)
  assert.deepEqual([(await file('doctor')).status, (await file('nurse')).status, (await stay('nurse')).status], [200, 200, 200])
  for (const who of ['emergency', 'lab', 'reception', 'admin', 'patient']) assert.deepEqual([(await file(who)).status, (await stay(who)).status], [403, 403], who)
  assert.equal((await call('lab', 'GET', '/api/care/wards')).status, 403)
  // Readings taken on a later day still belong to this stay.
  assert.equal((await call('nurse', 'POST', `/api/care/files/${s.file}/vitals`, { pulse: 70 })).body.vitals.length, 1)
  const admin = JSON.stringify((await call('admin', 'GET', '/api/care/wards')).body)
  assert.doesNotMatch(admin, /Private Person|Needs watching/)
  assert.match(admin, /"taken":true/)
  assert.equal((await call('emergency', 'POST', `/api/care/stays/${s.id}/take-over`)).status, 200)
  assert.deepEqual([(await file('emergency')).status, (await file('doctor')).status], [200, 403])
  assert.equal((await call('lab', 'POST', `/api/care/stays/${s.id}/take-over`)).status, 403)
})

test('going home needs a summary, frees the bed for cleaning and bills the nights', async () => {
  const s = await admit('Home Person')
  await toBed(s.id, s.beds[0])
  await toBed(s.id, s.beds[1])
  await pool.query(`UPDATE stays SET admitted_at = admitted_at - interval '3 days'`)
  await pool.query(`UPDATE bed_uses SET from_at = from_at - interval '3 days', to_at = to_at - interval '1 day' WHERE bed_id = $1`, [s.beds[0]])
  await pool.query(`UPDATE bed_uses SET from_at = from_at - interval '1 day' WHERE bed_id = $1`, [s.beds[1]])
  const leave = (who: string, body: object = LEAVE) => call(who, 'POST', `/api/care/stays/${s.id}/leave`, body)
  assert.equal((await leave('nurse')).status, 403)
  assert.equal((await leave('doctor', { ...LEAVE, diagnosis: '' })).status, 400)
  const twice = await Promise.all([leave('doctor'), leave('doctor')])
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409])
  const { rows: beds } = await pool.query(`SELECT state FROM beds WHERE id = ANY($1)`, [[s.beds[0], s.beds[1]]])
  assert.deepEqual(beds.map((b) => b.state), ['cleaning', 'cleaning'])
  const { rows: charges } = await pool.query(`SELECT c.name, c.quantity, c.unit_price FROM charges c JOIN bills b ON b.id = c.bill_id WHERE b.visit_id = $1 AND c.kind = 'bed'`, [s.visit])
  assert.deepEqual(charges, [{ name: 'Nights on General ward', quantity: 3, unit_price: 9000 }])
  assert.equal((await call('doctor', 'GET', `/api/care/stays/${s.id}`)).body.summary.usualDoctor, 'Dr. Elsewhere')
  assert.equal((await call('doctor', 'POST', `/api/care/stays/${s.id}/tasks`, { what: 'Too late', inMinutes: 5 })).status, 409)
})

test('a patient sees their ward and later their summary in the app', async () => {
  await call('patient', 'POST', '/api/my/join', { queueId: queues.A })
  const t = (await board('A')).tickets[0].id
  await call('reception', 'POST', `/api/staff/tickets/${t}/check-in`)
  await callNext('doctor', 'A')
  await call('doctor', 'POST', `/api/staff/tickets/${t}/start`)
  const { wards } = (await call('doctor', 'GET', '/api/care/wards')).body
  await call('doctor', 'POST', `/api/care/tickets/${t}/admit`, { wardId: wards[1].id, reason: 'Private reason' })
  assert.equal((await call('doctor', 'POST', `/api/care/tickets/${t}/admit`, { wardId: wards[1].id, reason: 'Again' })).status, 409)
  assert.equal((await call('patient', 'GET', '/api/my/stay')).body.status, 'waiting')
  const { rows: [s] } = await pool.query('SELECT id FROM stays')
  await toBed(s.id, wards[1].beds[2].id)
  const mine = (await call('patient', 'GET', '/api/my/stay')).body
  assert.deepEqual([mine.ward, mine.bed, mine.visitFrom], ['Surgical ward', 'Bed 3', '14:00'])
  await call('doctor', 'POST', `/api/care/stays/${s.id}/leave`, LEAVE)
  assert.equal((await call('patient', 'GET', '/api/my/stay')).body, null)
  const [summary] = (await call('patient', 'GET', '/api/my/health')).body.stays
  assert.deepEqual([summary.diagnosis, summary.advice], ['Better', 'Rest'])
})

test('theatres, surgeons, equipment and patients are never booked twice at once', async () => {
  const a = await admit('Op One'), b = await admit('Op Two')
  const { rows: [{ day }] } = await pool.query(`SELECT to_char(current_date + 1, 'YYYY-MM-DD') AS day`)
  const list = async () => (await call('doctor', 'GET', `/api/care/theatres?day=${day}`)).body
  const { theatres, equipment, surgeons } = await list()
  const book = (over: object = {}, who = 'doctor') => call(who, 'POST', '/api/care/operations', { stayId: a.id, what: 'Hernia repair', theatreId: theatres[0].id, surgeonId: surgeons[0].id, equipmentIds: [], day, time: '09:00', minutes: 60, ...over })
  assert.equal((await book({}, 'emergency')).status, 403)
  const race = await Promise.all([book(), book({ stayId: b.id, surgeonId: surgeons[1].id }), book({ stayId: b.id, surgeonId: surgeons[1].id, time: '09:30' })])
  assert.equal(race.filter((r) => r.status === 201).length, 1)
  assert.ok(race.every((r) => [201, 409].includes(r.status)), JSON.stringify(race))
  for (const o of (await list()).operations) assert.equal((await call('doctor', 'POST', `/api/care/operations/${o.id}`, { done: false })).status, 200)
  assert.equal((await book({ equipmentIds: [equipment[0].id] })).status, 201)
  const other = { stayId: b.id, theatreId: theatres[1].id, surgeonId: surgeons[1].id }
  assert.match((await book({ ...other, surgeonId: surgeons[0].id })).body.error, /isn’t free/)
  assert.match((await book({ ...other, equipmentIds: [equipment[0].id] })).body.error, /including cleaning/)
  assert.match((await book({ ...other, stayId: a.id })).body.error, /Op One isn’t free/)
  assert.equal((await book({ ...other, theatreId: theatres[0].id, time: '10:15' })).status, 409) // still being cleaned
  assert.equal((await book({ ...other, theatreId: theatres[0].id, time: '10:30', equipmentIds: [equipment[0].id] })).status, 201)
  assert.equal((await book({ ...other, day: '2020-01-01' })).status, 400)
  const [first] = (await list()).operations
  assert.equal((await call('doctor', 'POST', `/api/care/operations/${first.id}`, { done: true })).status, 409) // hasn't started
  assert.equal((await toBed(a.id, a.beds[0])).status, 200)
  assert.equal((await call('doctor', 'POST', `/api/care/stays/${a.id}/leave`, LEAVE)).status, 409)
  await pool.query(`UPDATE operations SET starts_at = now() - interval '1 hour' WHERE id = $1`, [first.id])
  await pool.query(`UPDATE theatre_claims SET during = tstzrange(now() - interval '1 hour', now() + interval '2 hours') WHERE operation_id = $1`, [first.id])
  assert.equal((await call('doctor', 'POST', `/api/care/operations/${first.id}`, { done: true })).status, 200)
  assert.equal((await pool.query(`SELECT 1 FROM theatre_claims WHERE operation_id = $1 AND upper(during) > now() + interval '31 minutes'`, [first.id])).rowCount, 0)
  assert.deepEqual((await pool.query(`SELECT unit_price FROM charges WHERE source = 'operation:' || $1`, [first.id])).rows, [{ unit_price: 150000 }])
})

test('visitor passes follow visiting hours and each ward’s limit', async () => {
  const s = await admit('Visited Person')
  await toBed(s.id, s.beds[0])
  const pass = (name: string, reason?: string, who = 'reception') => call(who, 'POST', '/api/staff/visitors', { stayId: s.id, name, reason })
  assert.match((await pass('Early Aunt')).body.error, /from 14:00 to 20:00/) // it's noon
  assert.equal((await pass('Early Aunt', 'Came from far away')).status, 201)
  await pool.query(`UPDATE wards SET visit_from = '08:00'`)
  try {
    const rest = await Promise.all(['Ben', 'Cy', 'Di'].map((n) => pass(`${n} Friend`)))
    assert.deepEqual(rest.map((r) => r.status).sort(), [201, 409, 409])
    const desk = (await call('reception', 'GET', '/api/staff/visitors')).body
    assert.equal(desk.passes.length, 2)
    assert.doesNotMatch(JSON.stringify(desk), /Needs watching/)
    assert.equal((await call('reception', 'POST', `/api/staff/visitors/${desk.passes[0].id}/back`)).status, 200)
    assert.equal((await call('reception', 'POST', `/api/staff/visitors/${desk.passes[0].id}/back`)).status, 409)
    assert.equal((await pass('Di Friend')).status, 201)
    assert.equal((await pass('Di Friend', '', 'nurse')).status, 403)
    // Time is up: still listed for reception, but no longer in the way of others.
    await pool.query(`UPDATE visitor_passes SET until = now() - interval '1 minute' WHERE back_at IS NULL`)
    const later = (await call('reception', 'GET', '/api/staff/visitors')).body
    assert.deepEqual([later.passes.length, later.passes.every((p: any) => p.over), later.patients[0].here], [2, true, 0])
  } finally { await pool.query(`UPDATE wards SET visit_from = '14:00'`) }
})

test('wards can be set up, and a bed in use can’t be removed', async () => {
  const s = await admit('Settled Person')
  await toBed(s.id, s.beds[1])
  const { wards: [w] } = (await call('admin', 'GET', '/api/admin/wards')).body
  const save = (body: object) => call('admin', 'PUT', `/api/admin/wards/${w.id}`, { ...w, ...body })
  assert.equal((await save({ beds: w.beds.filter((b: any) => b.id !== s.beds[1]) })).status, 409)
  const swapped = w.beds.map((b: any, i: number) => i === 0 ? { ...b, name: w.beds[1].name } : i === 1 ? { ...b, name: w.beds[0].name } : b)
  assert.equal((await save({ beds: swapped })).status, 200)
  assert.equal((await save({})).status, 200)
  assert.equal((await call('admin', 'DELETE', `/api/admin/wards/${w.id}`)).status, 409)
  const made = (await call('admin', 'POST', '/api/admin/wards', { name: 'Children’s ward', location: 'First floor', visitFrom: '10:00', visitTo: '19:00', visitors: 3, beds: [{ name: 'Cot 1' }] })).body
  assert.equal((await call('admin', 'DELETE', `/api/admin/wards/${made.wards.at(-1).id}`)).status, 200)
  assert.equal((await call('nurse', 'GET', '/api/admin/wards')).status, 403)
})

test('the demo fills its wards, and every bill still balances', async () => {
  const actor = await autopilotUser()
  await fillWards(actor)
  for (let i = 0; i < 6; i++) await wardStep(actor)
  const { wards } = (await call('nurse', 'GET', '/api/care/wards')).body
  assert.ok(wards.flatMap((w: any) => w.beds).filter((b: any) => b.taken).length >= 8)
  await pool.query(`UPDATE stays SET admitted_at = now() - interval '3 days'; UPDATE bed_uses SET from_at = now() - interval '3 days'; UPDATE operations SET ends_at = now() - interval '1 minute', starts_at = now() - interval '1 hour'; DELETE FROM theatre_claims`)
  for (let i = 0; i < 40; i++) await wardStep(actor)
  assert.ok((await pool.query('SELECT 1 FROM discharge_summaries')).rowCount! > 0)
  assert.equal((await pool.query('SELECT 1 FROM bill_totals WHERE total - discount <> payer_share + paid + due')).rowCount, 0)
})

// ---- Phase 6: stock, people and equipment ----
const inDays = async (n: number): Promise<string> => (await pool.query('SELECT (current_date + $1::int)::text AS d', [n])).rows[0].d
const post = (who: string, path: string, body: object = {}) => call(who, 'POST', path, body)
const idOf = async (who: string): Promise<number> => (await pool.query('SELECT id FROM users WHERE email = $1', [`${who}@demo.test`])).rows[0].id
async function batch(medicine: string, packs: number, days: number) {
  const { rows: [b] } = await pool.query(`INSERT INTO batches (medicine_id, number, expires, packs) SELECT id, 'T' || $3, current_date + $3::int, $2 FROM medicines WHERE name = $1 RETURNING id, medicine_id`, [medicine, packs, days])
  await pool.query(`INSERT INTO stock_moves (batch_id, change, kind, by_id) VALUES ($1, $2, 'counted', $3)`, [b.id, packs, await idOf('admin')])
  return b as { id: number; medicine_id: number }
}
const packsOf = async (batchId: number) => (await pool.query('SELECT packs FROM batches WHERE id = $1', [batchId])).rows[0].packs
/** Someone at the pharmacy window with one medicine to collect. Returns the prescription. */
async function toCollect(name: string, medicine: string) {
  await walkIn('P', name)
  const { rows: [t] } = await pool.query(`SELECT t.id, t.visit_id, v.file_id FROM tickets t JOIN visits v ON v.id = t.visit_id WHERE v.patient_name = $1`, [name])
  const { rows: [p] } = await pool.query(`INSERT INTO prescriptions (visit_id, ticket_id, medicine, dose, how_often, by_id) VALUES ($1, $2, $3, '1 tablet', 'Once a day', $4) RETURNING id`, [t.visit_id, t.id, medicine, await idOf('doctor')])
  return { id: p.id as number, file: t.file_id as number, visit: t.visit_id as number }
}
const give = (id: number, packs = 1) => post('pharmacy', `/api/care/prescriptions/${id}/handled`, { given: true, packs })

test('giving medicine takes the batch that expires first, and never an expired one', async () => {
  const old = await batch('Paracetamol 500 mg', 5, -1), later = await batch('Paracetamol 500 mg', 5, 200), soon = await batch('Paracetamol 500 mg', 2, 10)
  const p = await toCollect('Ana Stock', 'paracetamol 500 MG')
  const file = (await call('pharmacy', 'GET', `/api/care/files/${p.file}`)).body
  assert.equal(file.prescriptions[0].inStock, 7)
  assert.equal((await give(p.id, 8)).status, 409)
  assert.equal((await give(p.id, 3)).status, 200)
  assert.deepEqual([await packsOf(old.id), await packsOf(soon.id), await packsOf(later.id)], [5, 0, 4])
  // Three packs are on the bill.
  const { rows: [charge] } = await pool.query(`SELECT c.quantity FROM charges c JOIN bills b ON b.id = c.bill_id WHERE b.visit_id = $1 AND c.source LIKE 'medicine:%'`, [p.visit])
  assert.equal(charge.quantity, 3)
  assert.equal((await pool.query('SELECT 1 FROM batches b WHERE packs <> (SELECT coalesce(sum(change), 0) FROM stock_moves WHERE batch_id = b.id)')).rowCount, 0)
})

test('two windows can’t both give the last pack', async () => {
  const last = await batch('Metformin 500 mg', 1, 90)
  const people = await Promise.all(['Una Last', 'Dov Last'].map((n) => toCollect(n, 'Metformin 500 mg')))
  const results = await Promise.all(people.map((p) => give(p.id)))
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  assert.equal(await packsOf(last.id), 0)
  // The one who got nothing can still collect later, and an uncounted medicine is given as before.
  assert.equal((await pool.query(`SELECT 1 FROM prescriptions WHERE status = 'ordered'`)).rowCount, 1)
  assert.equal((await give((await toCollect('Uma Other', 'Special cream')).id)).status, 200)
})

test('low medicines are suggested, ordered and received in parts', async () => {
  const b = await batch('Salbutamol inhaler', 4, 100)
  const stock = async () => (await call('pharmacy', 'GET', '/api/stock')).body
  const line = (await stock()).suggestions.find((s: any) => s.medicineId === b.medicine_id)
  assert.equal(line.packs, 36)
  const { id } = (await post('pharmacy', '/api/stock/orders', { supplierId: line.supplierId, lines: [{ medicineId: b.medicine_id, packs: 36 }] })).body
  assert.ok(!(await stock()).suggestions.some((s: any) => s.medicineId === b.medicine_id))
  const receive = async (packs: number, days = 300) => (await post('pharmacy', `/api/stock/orders/${id}/receive`, { medicineId: b.medicine_id, number: 'NEW1', expires: await inDays(days), packs })).status
  assert.equal(await receive(5, -2), 400)
  assert.equal(await receive(37), 409)
  assert.deepEqual((await Promise.all([receive(20), receive(20)])).sort(), [200, 409])
  assert.equal(await receive(16), 200)
  assert.equal((await call('admin', 'GET', `/api/stock/orders/${id}`)).body.status, 'received')
  assert.equal(await receive(1), 409)
  assert.equal((await stock()).medicines.find((m: any) => m.id === b.medicine_id).packs, 40)
  assert.equal((await post('pharmacy', `/api/stock/batches/${b.id}/count`, { packs: 3, reason: 'One was broken' })).status, 200)
  assert.equal((await call('admin', 'DELETE', `/api/admin/medicines/${b.medicine_id}`)).status, 409)
  for (const who of ['lab', 'nurse', 'reception', 'patient']) assert.equal((await call(who, 'GET', '/api/stock')).status, 403)
  assert.equal((await post('admin', `/api/stock/batches/${b.id}/count`, { packs: 9, reason: 'Not mine' })).status, 403)
})

const shift = async (who: string | null, day: number, from: string, to: string, more: object = {}) => post('admin', '/api/rota/shifts', { userId: who && await idOf(who), role: 'nurse', days: [await inDays(day)], from, to, ...more })
const week = async (who: string, day: number) => (await call(who, 'GET', `/api/rota?week=${await inDays(day)}`)).body

test('nobody can be on two shifts at once, even over midnight', async () => {
  assert.equal((await shift('nurse', 3, '22:00', '06:00')).status, 201)
  assert.equal((await shift('nurse', 4, '05:00', '12:00')).status, 409)
  const both = await Promise.all([shift('nurse', 4, '06:00', '12:00'), shift('nurse', 4, '10:00', '14:00')])
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409])
  assert.equal((await shift('doctor', 4, '10:00', '14:00')).status, 409) // not a nurse
  assert.equal((await post('nurse', '/api/rota/shifts', {})).status, 403)
  const copied = (await post('admin', '/api/rota/copy', { week: await inDays(1) })).body
  assert.deepEqual(copied, { added: 2, skipped: 0 })
  assert.deepEqual((await post('admin', '/api/rota/copy', { week: await inDays(1) })).body, { added: 0, skipped: 2 })
})

test('approved leave opens the shifts, a colleague takes them, and the reason stays private', async () => {
  await shift('nurse', 3, '08:00', '16:00')
  assert.equal((await post('nurse', '/api/rota/leave', { from: await inDays(2), to: await inDays(4), reason: 'sick', note: 'Knee operation' })).status, 200)
  assert.equal((await post('nurse', '/api/rota/leave', { from: await inDays(4), to: await inDays(5), reason: 'other' })).status, 409)
  const [asked] = (await week('admin', 0)).leave
  assert.equal(asked.shifts, 1)
  assert.equal((await post('nurse2', `/api/rota/leave/${asked.id}/decide`, { yes: true })).status, 403)
  assert.equal((await post('admin', `/api/rota/leave/${asked.id}/decide`, { yes: true })).body.saved, true)
  assert.equal((await post('admin', `/api/rota/leave/${asked.id}/decide`, { yes: false })).status, 409)
  const seen = await week('nurse2', 1)
  assert.doesNotMatch(JSON.stringify(seen), /sick|Knee/)
  assert.equal(seen.away.length, 1)
  assert.equal((await shift('nurse', 4, '08:00', '16:00')).status, 409) // on leave
  assert.equal((await post('nurse', `/api/rota/shifts/${seen.open[0].id}/take`)).status, 409)
  assert.equal((await post('reception', `/api/rota/shifts/${seen.open[0].id}/take`)).status, 409)
  assert.equal((await post('nurse2', `/api/rota/shifts/${seen.open[0].id}/take`)).status, 200)
  assert.equal((await week('nurse2', 1)).mine.length, 1)
})

test('a swap needs the colleague and an administrator, and moves both shifts', async () => {
  await shift('nurse', 3, '08:00', '16:00')
  await shift('nurse2', 5, '08:00', '16:00')
  const mine = (await week('nurse', 1)).mine[0], theirs = (await week('nurse2', 1)).mine[0]
  assert.equal((await post('nurse2', '/api/rota/swaps', { shiftId: mine.id, toId: await idOf('nurse') })).status, 403)
  assert.equal((await post('nurse', '/api/rota/swaps', { shiftId: mine.id, toId: await idOf('nurse2'), returnId: theirs.id })).status, 200)
  const [w] = (await week('nurse2', 1)).swaps
  assert.equal((await post('admin', `/api/rota/swaps/${w.id}/decide`, { yes: true })).status, 409)
  assert.equal((await post('nurse', `/api/rota/swaps/${w.id}/answer`, { yes: true })).status, 409)
  assert.equal((await post('nurse2', `/api/rota/swaps/${w.id}/answer`, { yes: true })).status, 200)
  assert.equal((await post('admin', `/api/rota/swaps/${w.id}/decide`, { yes: true })).status, 200)
  assert.deepEqual([(await week('nurse', 1)).mine[0].id, (await week('nurse2', 1)).mine[0].id], [theirs.id, mine.id])
})

test('a queue on the rota takes bookings only during shifts, and shortening one tells the patient', async () => {
  await pool.query(`UPDATE queues SET rota = true WHERE id = $1`, [queues.C])
  const heart = { role: 'staff', queueId: queues.C }
  await shift('doctor3', 2, '09:00', '11:00', heart)
  await shift('doctor3', 2, '14:00', '15:00', heart)
  const day = await inDays(2)
  const times = (await call('patient', 'GET', `/api/queues/${queues.C}/slots`)).body.find((s: any) => s.day === day).times
  assert.deepEqual(times, ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'])
  const book = (name: string, time: string) => post('reception', `/api/staff/queues/${queues.C}/appointments`, { name, day, time })
  assert.equal((await book('Gap Person', '12:00')).status, 409)
  assert.equal((await book('Booked Person', '10:00')).status, 201)
  const s = (await week('doctor3', 1)).mine[0]
  const first = (await post('admin', `/api/rota/shifts/${s.id}/remove`)).body
  assert.deepEqual([first.saved, first.inTheWay], [false, 1])
  assert.equal((await week('doctor3', 1)).mine.length, 2)
  // Neither can the doctor simply be removed while patients are booked.
  assert.equal((await call('admin', 'DELETE', `/api/admin/staff/${await idOf('doctor3')}`)).status, 409)
  const sure = (await post('admin', `/api/rota/shifts/${s.id}/assign`, { userId: null, cancelBooked: true })).body
  assert.deepEqual([sure.saved, sure.toCall.map((p: any) => p.name)], [true, ['Booked Person']])
  assert.equal((await pool.query(`SELECT status FROM appointments WHERE patient_name = 'Booked Person'`)).rows[0].status, 'cancelled')
})

test('a bed that needs cleaning becomes one job, and finishing it frees the bed', async () => {
  const { rows: [{ id: bed }] } = await pool.query('SELECT id FROM beds ORDER BY id LIMIT 1')
  await post('nurse', `/api/care/beds/${bed}`, { state: 'cleaning' })
  await pool.query(`UPDATE beds SET state = 'cleaning' WHERE id = $1`, [bed])
  const jobs = async () => (await call('support', 'GET', '/api/upkeep')).body.jobs
  const [j] = await jobs()
  assert.equal((await jobs()).length, 1)
  assert.equal((await post('nurse', `/api/upkeep/jobs/${j.id}/take`)).status, 403)
  assert.deepEqual((await Promise.all([post('support', `/api/upkeep/jobs/${j.id}/take`), post('support', `/api/upkeep/jobs/${j.id}/take`)])).map((r) => r.status).sort(), [200, 409])
  assert.equal((await post('support', `/api/upkeep/jobs/${j.id}/cancel`)).status, 409)
  assert.equal((await post('support', `/api/upkeep/jobs/${j.id}/done`)).status, 200)
  assert.equal((await pool.query('SELECT state FROM beds WHERE id = $1', [bed])).rows[0].state, 'ready')
})

test('broken equipment is out of use everywhere until it’s repaired', async () => {
  const { equipment } = (await call('nurse', 'GET', '/api/upkeep')).body
  const camera = equipment.find((e: any) => e.name === 'Keyhole camera')
  assert.equal((await post('nurse', '/api/upkeep/jobs', { kind: 'repair', what: 'No picture', equipmentId: camera.id, broken: true, urgent: true })).status, 201)
  assert.equal((await call('doctor', 'GET', '/api/outages')).body[0].thingId, camera.thingId)
  const plan = (await call('doctor', 'GET', `/api/care/theatres?day=${await inDays(0)}`)).body
  assert.equal(plan.equipment.find((e: any) => e.id === camera.thingId).broken, true)
  const [j] = (await call('support', 'GET', '/api/upkeep')).body.jobs
  assert.equal((await post('support', `/api/upkeep/jobs/${j.id}/done`, { note: 'New cable' })).status, 200)
  assert.equal((await call('doctor', 'GET', '/api/outages')).body.length, 0)
  assert.equal((await post('support', `/api/upkeep/equipment/${camera.id}/serviced`)).status, 200)
  assert.equal((await post('reception', `/api/upkeep/equipment/${camera.id}/serviced`)).status, 403)
})

test('blood groups that can be given', () => {
  assert.deepEqual(donors(null), ['O-'])
  assert.deepEqual(donors('O-'), ['O-'])
  assert.deepEqual(donors('A+'), ['A+', 'A-', 'O+', 'O-'])
  assert.deepEqual(donors('B-'), ['B-', 'O-'])
  assert.equal(donors('AB+').length, 8)
  assert.deepEqual([donors('AB+')[0], donors('AB+').at(-1)], ['AB+', 'O-'])
  assert.deepEqual([...donors('AB-')].sort(), ['A-', 'AB-', 'B-', 'O-'])
})

test('one bag of blood is kept for one patient, and only after a test', async () => {
  const files = [(await admit('Rea Blood')).file, (await admit('Sol Blood')).file]
  await pool.query(`UPDATE patient_files SET blood_group = 'A+' WHERE id = ANY($1)`, [files])
  const bag = async (number: string, group: string, days = 20) => (await post('lab', '/api/blood/bags', { number, group, expires: await inDays(days) })).status
  assert.equal(await bag('hr1', 'A+'), 200)
  assert.equal(await bag('HR1', 'A+'), 409)
  assert.equal(await bag('HR2', 'B+'), 200)
  assert.equal(await bag('HR3', 'A+', -1), 400)
  for (const f of files) assert.equal((await post('doctor', `/api/care/files/${f}/blood`, { bags: 1, reason: 'Low iron' })).status, 201)
  assert.equal((await post('doctor', `/api/care/files/${files[0]}/blood`, { bags: 1, reason: 'Again' })).status, 409)
  assert.equal((await post('nurse', `/api/care/files/${files[0]}/blood`, { bags: 1, reason: 'Not a doctor' })).status, 403)
  const { requests } = (await call('lab', 'GET', '/api/blood')).body
  const keep = (id: number, group: string | null, sure = false) => post('lab', `/api/blood/requests/${id}/keep`, { group, sure })
  assert.equal((await keep(requests[0].id, null)).status, 409)
  assert.match((await keep(requests[0].id, 'B+')).body.warning, /second sample/)
  const both = await Promise.all(requests.map((r: any) => keep(r.id, 'A+')))
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
  const kept = requests[both.findIndex((r) => r.status === 200)], other = requests.find((r: any) => r !== kept)
  assert.equal((await post('lab', `/api/blood/requests/${other.id}/hand-over`)).status, 409)
  assert.equal((await post('lab', `/api/blood/requests/${kept.id}/hand-over`)).status, 200)
  assert.equal((await post('doctor', `/api/blood/requests/${other.id}/cancel`)).status, 200)
  assert.deepEqual((await pool.query('SELECT state, count(*) AS n FROM blood_bags GROUP BY 1 ORDER BY 1')).rows, [{ state: 'free', n: 1 }, { state: 'given', n: 1 }])
  for (const who of ['doctor', 'pharmacy', 'nurse', 'reception']) assert.equal((await call(who, 'GET', '/api/blood')).status, 403)
})

test('an ambulance goes to one place, and its patient joins the emergency queue once', async () => {
  const ask = (place: string, patient = '') => post('reception', '/api/ambulances', { place, problem: 'Chest pain', patient, urgent: true })
  await ask('8 Orchard Street', 'Vic Road'); await ask('Mill Lane')
  const { calls, ambulances: [car] } = (await call('reception', 'GET', '/api/ambulances')).body
  const step = (id: number, body: object) => post('support', `/api/ambulances/${id}/step`, body)
  const sent = await Promise.all(calls.map((c: any) => step(c.id, { to: 'sent', ambulanceId: car.id })))
  assert.deepEqual(sent.map((r) => r.status).sort(), [200, 409])
  const c = calls[sent.findIndex((r) => r.status === 200)]
  assert.equal((await step(c.id, { to: 'arrived' })).status, 409)
  await step(c.id, { to: 'there' })
  await step(c.id, { to: 'coming', minutes: 8, condition: 'Awake' })
  const [coming] = (await call('emergency', 'GET', '/api/ambulances/coming')).body
  assert.equal(coming.condition, 'Awake')
  assert.equal((await call('doctor', 'GET', '/api/ambulances/coming')).status, 403)
  assert.deepEqual((await Promise.all([step(c.id, { to: 'arrived' }), step(c.id, { to: 'arrived' })])).map((r) => r.status).sort(), [200, 409])
  const { patients } = (await call('nurse', 'GET', '/api/care/emergency')).body
  assert.equal(patients.length, 1)
  assert.match(patients[0].ambulance, /Chest pain. Awake/)
  assert.equal((await call('cashier', 'GET', '/api/ambulances')).status, 403)
})

test('the demo keeps stock, rota, repairs, blood and ambulances going', async () => {
  const actor = await autopilotUser()
  await pool.query(`UPDATE queues SET rota = true WHERE id = $1`, [queues.C])
  await fillWards(actor)
  await fillHouse(actor)
  await tidyHouse(actor)
  const { rows: [n] } = await pool.query(`SELECT (SELECT count(*) FROM work_shifts WHERE queue_id = $1 AND starts_at::date > current_date) AS heart, (SELECT count(*) FROM jobs) AS jobs, (SELECT count(*) FROM blood_bags WHERE state = 'free') AS bags, (SELECT count(*) FROM leave_requests WHERE status = 'asked') AS leave`, [queues.C])
  assert.deepEqual([n.heart, n.leave], [14, 1])
  assert.ok(n.jobs > 0 && n.bags > 15)
  await pool.query(`UPDATE ambulance_steps SET at = at - interval '1 hour'; UPDATE purchase_orders SET at = at - interval '1 hour'; UPDATE jobs SET at = at - interval '1 hour'; UPDATE blood_requests SET at = at - interval '1 hour'`)
  for (let i = 0; i < 30; i++) await houseStep(actor)
  assert.equal((await pool.query('SELECT 1 FROM batches b WHERE packs <> (SELECT coalesce(sum(change), 0) FROM stock_moves WHERE batch_id = b.id)')).rowCount, 0)
})
