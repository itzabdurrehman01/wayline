// Paying through Safepay (played by a stand-in here), alerts from the browser, and visits by video.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { io as connect, type Socket } from 'socket.io-client'
import { base, call, config, pool, queues, rooms, tokens } from './setup.ts'

const { gateway, settleOpen } = await import('../src/checkout.ts')
const { sender } = await import('../src/browser-alerts.ts')
const { notify } = await import('../src/realtime.ts')
const one = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0]
const patientId = async () => (await one(`SELECT id FROM users WHERE email = 'patient@demo.test'`)).id as number

async function bill() {
  const v = await one(`INSERT INTO visits (patient_id, patient_name) VALUES ($1, 'Test Patient') RETURNING id`, [await patientId()])
  const b = await one('INSERT INTO bills (visit_id) VALUES ($1) ON CONFLICT (visit_id) DO UPDATE SET visit_id = $1 RETURNING id', [v.id])
  await pool.query(`INSERT INTO charges (bill_id, name, kind, quantity, unit_price) VALUES ($1, 'A test', 'other', 1, 90000)`, [b.id])
  return b.id as number
}
const due = async (id: number) => (await one('SELECT due FROM bill_totals WHERE bill_id = $1', [id])).due
async function withSafepay(run: (paid: Set<string>, started: { amount: number; currency: string }[]) => Promise<void>) {
  const real = { ...gateway }, paid = new Set<string>(), started: { amount: number; currency: string }[] = []
  config.safepay = { key: 'k', secret: 's', webhookSecret: 'shared', live: false }
  gateway.start = async (amount, currency) => `track_${started.push({ amount, currency })}`
  gateway.pass = async () => 'pass'
  gateway.paid = async (tracker) => paid.has(tracker)
  try { await run(paid, started) } finally { Object.assign(gateway, real); config.safepay = null }
}
const hook = (body: object, secret = 'shared') => {
  const text = JSON.stringify(body)
  return fetch(`${base}/api/payments/safepay`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sfpy-signature': createHmac('sha512', secret).update(text).digest('hex') }, body: text })
}

test('without keys, nothing offers online payment', async () => {
  const id = await bill()
  assert.equal((await call(null, 'GET', '/api/config')).body.payments, null)
  assert.equal((await call('patient', 'POST', `/api/my/bills/${id}/checkout`, {})).status, 403)
  assert.equal((await call('patient', 'POST', `/api/my/bills/${id}/pay`, { amount: 90000, key: 'a-long-key' })).status, 403)
  assert.equal((await hook({ type: 'payment.succeeded', data: { tracker: 'track_1' } })).status, 401)
})

test('a bill is credited once, only after Safepay itself says it was paid', () => withSafepay(async (paid, started) => {
  const id = await bill()
  const { status, body } = await call('patient', 'POST', `/api/my/bills/${id}/checkout`, {})
  assert.equal(status, 200, JSON.stringify(body))
  const url = new URL(body.url)
  assert.equal(url.host, 'sandbox.api.getsafepay.com')
  assert.equal(url.searchParams.get('tracker'), 'track_1')
  assert.equal(started[0].amount, 90000, 'the amount comes from the bill, not from the browser')
  // A true signature with a false claim, and a false signature.
  const message = { type: 'payment.succeeded', data: { tracker: 'track_1', amount: 1 } }
  assert.equal((await hook(message)).status, 200)
  assert.equal(await due(id), 90000, 'a message alone is never enough')
  paid.add('track_1')
  assert.equal((await hook(message, 'guessed')).status, 401)
  assert.equal(await due(id), 90000)
  // The message, the patient coming back and the clock can all arrive together.
  await Promise.all([hook(message), hook(message), call('patient', 'POST', `/api/my/bills/${id}/settle`, {}), settleOpen()])
  assert.equal(await due(id), 0)
  assert.equal((await one('SELECT count(*) AS n FROM payments WHERE bill_id = $1', [id])).n, 1)
  assert.equal((await call('patient', 'POST', `/api/my/bills/${id}/checkout`, {})).status, 409)
}))

test('money already taken is always written down, even if the cashier was paid meanwhile', () => withSafepay(async (paid) => {
  const id = await bill()
  await call('patient', 'POST', `/api/my/bills/${id}/checkout`, {})
  assert.equal((await call('cashier', 'POST', `/api/billing/bills/${id}/payments`, { amount: 90000, method: 'card', key: 'at-the-desk' })).status, 200)
  paid.add('track_1')
  assert.equal((await call('patient', 'POST', `/api/my/bills/${id}/settle`, {})).body.paid, true)
  assert.equal(await due(id), -90000, 'the hospital now owes it back')
}))

test('nobody can pay or check someone else’s bill, and the public demo never takes real money', () => withSafepay(async () => {
  const id = await bill()
  await pool.query(`UPDATE visits SET patient_id = NULL WHERE id = (SELECT visit_id FROM bills WHERE id = $1)`, [id])
  assert.equal((await call('patient', 'POST', `/api/my/bills/${id}/checkout`, {})).status, 404)
  assert.equal((await call('patient', 'POST', `/api/my/bills/${id}/settle`, {})).status, 404)
  const { paying } = await import('../src/checkout.ts')
  config.demo = true; config.safepay!.live = true
  try { assert.equal(paying(), 'pretend') } finally { config.demo = false }
  assert.equal(paying(), 'live')
}))

test('browser alerts reach their owner, only through real alert services', async () => {
  const { body: { key } } = await call('patient', 'GET', '/api/my/alerts')
  assert.ok(key.length > 80)
  assert.equal((await call('patient', 'GET', '/api/my/alerts')).body.key, key, 'the same key every time')
  const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }, add = (endpoint: string) => call('patient', 'POST', '/api/my/alerts', { endpoint, keys })
  for (const bad of ['http://fcm.googleapis.com/x', 'https://localhost:4000/api', 'https://fcm.googleapis.com.evil.example/x', 'https://169.254.169.254/', 'https://fcm.googleapis.com:444/x']) assert.equal((await add(bad)).status, 400, bad)
  assert.equal((await add('https://fcm.googleapis.com/fcm/send/one')).status, 200)
  assert.equal((await add('https://updates.push.services.mozilla.com/wpush/v2/two')).status, 200)
  const real = sender.send, sent: string[] = []
  sender.send = (async (to: { endpoint: string }, message: string) => { if (to.endpoint.endsWith('two')) throw Object.assign(new Error('gone'), { statusCode: 410 }); sent.push(message) }) as unknown as typeof sender.send
  try {
    await notify(await patientId(), 'It’s your turn', 'Room 3', 'called')
    for (let i = 0; i < 50 && (await one('SELECT count(*) AS n FROM browser_alerts')).n > 1; i++) await new Promise((r) => setTimeout(r, 20))
  } finally { sender.send = real }
  assert.deepEqual(sent.map((s) => JSON.parse(s)), [{ title: 'It’s your turn', body: 'Room 3', about: 'called' }])
  assert.equal((await one('SELECT count(*) AS n FROM browser_alerts')).n, 1, 'a browser that turned them off is forgotten')
  await call('patient', 'POST', '/api/my/alerts/off', { endpoint: 'https://fcm.googleapis.com/fcm/send/one' })
  assert.equal((await one('SELECT count(*) AS n FROM browser_alerts')).n, 0)
})

const open = (who: string) => connect(base, { auth: { token: tokens[who] }, transports: ['websocket'], forceNew: true })
const join = (s: Socket, ticket: number) => new Promise<any>((r) => s.emit('video:join', ticket, r))
const next = (s: Socket, event: string) => new Promise<any>((r, no) => { s.once(event, (x) => r(x ?? true)); setTimeout(() => no(new Error(`no ${event}`)), 3000).unref() })

test('a video visit: booked, joined on time, called, and open only to its patient and doctor', async () => {
  const slot = (await call('patient', 'GET', `/api/queues/${queues.A}/slots`)).body.at(-1)
  const book = () => call('patient', 'POST', '/api/my/appointments', { queueId: queues.A, day: slot.day, time: slot.times[0], byVideo: true })
  assert.equal((await book()).status, 409, 'only where the hospital offers it')
  await pool.query('UPDATE queues SET video = true WHERE id = $1', [queues.A])
  const { status, body: [mine] } = await book()
  assert.equal(status, 201); assert.equal(mine.byVideo, true)
  assert.equal((await call('patient', 'POST', `/api/my/appointments/${mine.id}/join`, {})).status, 409, 'too early')
  await pool.query(`UPDATE appointments SET day = current_date, at = localtime + interval '10 minutes' WHERE id = $1`, [mine.id])
  const joined = await call('patient', 'POST', `/api/my/appointments/${mine.id}/join`, {})
  assert.equal(joined.status, 200, JSON.stringify(joined.body))
  const step = joined.body.active
  assert.equal(step.byVideo, true); assert.equal(step.checkedIn, true)

  const patient = open('patient'), doctor = open('doctor'), stranger = open('doctor3'), desk = open('reception'), nobody = connect(base, { transports: ['websocket'], forceNew: true })
  try {
    assert.match((await join(patient, step.id)).error, /isn’t open/, 'not before being called')
    const called = await call('doctor', 'POST', `/api/staff/queues/${queues.A}/call-next`, { counterId: rooms.A })
    assert.equal(called.body.tickets.find((t: any) => t.id === step.id).byVideo, true)
    const { department } = await one('SELECT department_id AS department FROM queues WHERE id = $1', [queues.A])
    assert.ok(!JSON.stringify((await call(null, 'GET', `/api/display/${department}`)).body).includes(step.token), 'the waiting room isn’t told to expect them')
    for (const s of [stranger, desk, nobody]) assert.ok((await join(s, step.id)).error)
    const first = await join(patient, step.id)
    assert.deepEqual([first.side, first.other], ['patient', false])
    const here = next(patient, 'video:here')
    assert.deepEqual(await join(doctor, step.id).then((a) => [a.side, a.other]), ['doctor', true])
    await here
    const heard = next(doctor, 'video:signal')
    stranger.emit('video:signal', { description: 'not theirs' })
    patient.emit('video:signal', { description: 'hello' })
    assert.deepEqual(await heard, { description: 'hello' })
    // A second window for the same side takes over.
    const again = open('patient'), moved = next(patient, 'video:elsewhere')
    assert.equal((await join(again, step.id)).other, true)
    await moved
    const left = next(doctor, 'video:left')
    again.close()
    await left
    // Sent on for a blood test, they still have to travel there.
    await call('doctor', 'POST', `/api/staff/tickets/${step.id}/start`, {})
    assert.equal((await call('doctor', 'POST', `/api/staff/tickets/${step.id}/complete`, { route: [queues.L] })).status, 200)
    const after = (await call('patient', 'GET', '/api/my/visit')).body.active
    assert.deepEqual([after.queueId, after.checkedIn, after.byVideo], [queues.L, false, false])
    assert.ok((await join(doctor, step.id)).error, 'closed with the visit')
  } finally { for (const s of [patient, doctor, stranger, desk, nobody]) s.close() }
})
