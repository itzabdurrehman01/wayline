// Bedside monitors, notices, one portal for each account, and logging in through Clerk.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { call, config, DEMO_PASSWORD, fillWards, pool, queues, tokens, autopilotUser } from './setup.ts'
const { loadModel, news2, Watcher } = await import('../src/monitor/engine.ts')
const { monitorStep } = await import('../src/monitor/demo.ts')
const monitors = await import('../src/monitor/monitors.ts')
const { clerk, clerkHost } = await import('../src/clerk.ts')
const { upgradeDemo } = await import('../src/demo-upgrade.ts')

type Reference = { oxygen: boolean; scale2: boolean; readings: [number, ...(number | null)[]][]; alerts: [number, string, string, number][] }
const CATEGORY: Record<string, string> = {
  deterioration: 'Getting worse', tachycardia: 'Fast heartbeat', bradycardia: 'Slow heartbeat', hypoxaemia: 'Low oxygen', tachypnoea: 'Fast breathing', bradypnoea: 'Slow breathing',
  hypotension: 'Low blood pressure', hypertension: 'High blood pressure', fever: 'Fever', hypothermia: 'Low temperature',
}
test('the monitor engine gives the same scores, risks and alerts as VitalWatch in Python', () => {
  const wards = JSON.parse(gunzipSync(readFileSync(path.resolve(import.meta.dirname, 'fixtures/vitalwatch.json.gz'))).toString()) as Reference[]
  const model = loadModel()!
  let compared = 0
  for (const p of wards) {
    const watcher = new Watcher(model), alerts: unknown[] = []
    for (const [at, hr, spo2, rr, sbp, dbp, temp, confused, score, risk] of p.readings) {
      const j = watcher.read({ at, hr, spo2, rr, sbp, dbp, temp, confused: !!confused, oxygen: p.oxygen, scale2: p.scale2 })!
      assert.equal(j.score.total, score, `score at ${at}`)
      assert.ok(Math.abs(j.risk! - risk!) < 1e-5, `risk at ${at}: ${j.risk} and ${risk}`)
      for (const c of j.changes) alerts.push([at, c.category, c.status, c.severity])
      compared++
    }
    assert.deepEqual(alerts, p.alerts.map(([at, category, status, severity]) => [at, CATEGORY[category], status, severity]))
  }
  assert.ok(compared > 6000)
})

test('the early warning score follows the published table', () => {
  const calm = { oxygen: false, scale2: false, confused: false }
  assert.equal(news2({ hr: 75, spo2: 97, rr: 16, sbp: 120, temp: 36.8 }, calm).total, 0)
  assert.equal(news2({ hr: 135, spo2: 90, rr: 26, sbp: 88, temp: 39.5 }, { ...calm, oxygen: true, confused: true }).total, 3 + 3 + 3 + 3 + 2 + 2 + 3)
  // 90% is dangerous for most people, and normal for some lung patients. Too much oxygen is not.
  assert.equal(news2({ hr: 75, spo2: 90, rr: 16, sbp: 120, temp: 36.8 }, { ...calm, scale2: true }).total, 0)
  assert.equal(news2({ hr: 75, spo2: 98, rr: 16, sbp: 120, temp: 36.8 }, { ...calm, scale2: true, oxygen: true }).total, 3 + 2)
})

test('one loose sensor rings an ordinary monitor, but raises no alert', () => {
  const watcher = new Watcher(loadModel())
  let plain = 0, ours = 0
  for (let i = 0; i < 200; i++) {
    const off = i === 100 || i === 101
    const j = watcher.read({ at: i * 5, hr: off ? 32 : 74 + (i % 3), spo2: off ? 61 : 97, rr: 15, sbp: 122 + (i % 4), dbp: 76, temp: 36.7, oxygen: false, scale2: false, confused: false })!
    plain += j.plainAlarms; ours += j.changes.length
  }
  assert.ok(plain >= 2)
  assert.equal(ours, 0)
})

async function monitored() {
  await fillWards(await autopilotUser())
  const { rows: [s] } = await pool.query(`SELECT s.id FROM stays s WHERE s.status = 'in' ORDER BY s.id LIMIT 1`)
  const made = await call('nurse', 'POST', `/api/care/stays/${s.id}/monitor`, {})
  assert.equal(made.status, 201)
  return { stay: s.id as number, monitor: made.body.id as number }
}
const send = (readings: unknown[], key = 'gateway-key') => fetch(`${process.env.BASE}/api/monitors/readings`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-monitor-key': key }, body: JSON.stringify({ readings }) })

test('a gateway sends readings, nurses are alerted once, and the first to look is recorded', async () => {
  const { monitor, stay } = await monitored()
  assert.equal((await call('doctor', 'POST', `/api/care/stays/${stay}/monitor`, {})).status, 409)
  const from = Date.now() - 10 * 60_000
  const reading = (i: number, bad: boolean) => ({ monitor, at: new Date(from + i * 5000).toISOString(), hr: bad ? 118 : 78, spo2: bad ? 84 : 97, rr: bad ? 28 : 15, sbp: bad ? 88 : 122, dbp: bad ? 50 : 78, temp: 36.8 })
  const { base } = await import('./setup.ts'); process.env.BASE = base
  assert.equal((await send([reading(0, false)])).status, 404) // no key set at this hospital
  config.monitorKey = 'gateway-key'
  try {
    assert.equal((await send([reading(0, false)], 'wrong')).status, 401)
    for (let n = 0; n < 60; n += 20) assert.equal((await send(Array.from({ length: 20 }, (_, i) => reading(n + i, false)))).status, 200)
    assert.deepEqual((await call('nurse', 'GET', '/api/care/monitors')).body.patients[0].alerts, [])
    for (let n = 60; n < 100; n += 20) await send(Array.from({ length: 20 }, (_, i) => reading(n + i, true)))
    assert.equal((await send([{ monitor, hr: 900 }])).status, 400)
    assert.equal((await send([{ monitor, at: new Date(Date.now() + 3600_000).toISOString(), hr: 70 }])).status, 400)
    assert.deepEqual((await (await send([{ monitor: 999_999, hr: 70 }])).json() as any).missing, [999_999])
  } finally { config.monitorKey = '' }
  const { body } = await call('nurse', 'GET', '/api/care/monitors'), [p] = body.patients
  const names = p.alerts.map((a: any) => a.category)
  assert.ok(names.includes('Low oxygen') && names.includes('Getting worse'))
  assert.equal(new Set(names).size, names.length) // once each, however many readings
  assert.ok(p.score >= 7)
  const items = (await call('nurse', 'GET', '/api/my/day')).body.items
  assert.ok(items.some((i: any) => i.level === 'urgent' && i.to === `/monitors/${monitor}`))
  const looks = await Promise.all(['nurse', 'doctor'].map((w) => call(w, 'POST', `/api/care/monitor-alerts/${p.alerts[0].id}/seen`, { done: 'Oxygen started' })))
  assert.deepEqual(looks.map((l) => l.status).sort(), [200, 409])
  assert.equal((await call('nurse', 'GET', `/api/care/monitors/${monitor}`)).body.alerts.find((a: any) => a.id === p.alerts[0].id).done, 'Oxygen started')
  assert.equal((await call('nurse', 'DELETE', `/api/care/stays/${stay}/monitor`)).status, 200)
  assert.equal((await pool.query('SELECT 1 FROM monitor_alerts WHERE ended_at IS NULL')).rowCount, 0)
})

test('only ward staff see monitors', async () => {
  const { monitor, stay } = await monitored()
  for (const who of ['lab', 'pharmacy', 'reception', 'cashier', 'support', 'admin', 'patient']) for (const [method, url] of [['GET', '/api/care/monitors'], ['GET', `/api/care/monitors/${monitor}`], ['POST', `/api/care/stays/${stay}/monitor`], ['DELETE', `/api/care/stays/${stay}/monitor`]])
    assert.equal((await call(who, method, url, method === 'POST' ? {} : undefined)).status, 403, `${who} ${method} ${url}`)
})

test('the demo puts monitors on its ward patients and always has someone who needs a look', async () => {
  const autopilot = await autopilotUser()
  await fillWards(autopilot)
  await monitorStep(autopilot)
  const { rows: [n] } = await pool.query(`SELECT (SELECT count(*) FROM stays WHERE status = 'in')::int AS stays, (SELECT count(*) FROM monitors)::int AS monitors, (SELECT count(*) FROM monitor_minutes)::int AS minutes`)
  assert.equal(n.monitors, n.stays)
  assert.ok(n.minutes >= n.stays * 18)
  const { body } = await call('emergency', 'GET', '/api/care/monitors')
  assert.ok(body.patients.every((p: any) => p.now && p.trace.length > 30))
})

test('every portal has its own first page, and an account opens only its own portal', async () => {
  const first: Record<string, string> = {}
  for (const portal of ['reception', 'nurse', 'doctor', 'emergency', 'lab', 'pharmacy', 'cashier', 'support', 'admin']) {
    const day = await call(portal, 'GET', '/api/my/day')
    assert.equal(day.status, 200, portal)
    assert.equal(day.body.tiles.length, 4, portal)
    first[portal] = day.body.tiles.map((t: any) => t.label).join()
    assert.equal((await call(portal, 'GET', '/api/auth/me')).body.portal, portal)
    const login = (where: string) => call(null, 'POST', '/api/auth/login', { email: `${portal}@demo.test`, password: DEMO_PASSWORD, portal: where })
    assert.equal((await login(portal)).status, 200)
    const other = await login(portal === 'nurse' ? 'admin' : 'nurse')
    assert.deepEqual([other.status, other.body.portal, other.body.token], [409, portal, undefined])
  }
  assert.equal(new Set(Object.values(first)).size, 9)
  assert.equal((await call('patient', 'GET', '/api/my/day')).status, 403)
  // A wrong password never says which portal the account belongs to.
  assert.equal((await call(null, 'POST', '/api/auth/login', { email: 'admin@demo.test', password: 'wrong-password', portal: 'nurse' })).status, 401)
})

test('administrators write notices, and staff notices stay inside', async () => {
  assert.equal((await call('nurse', 'POST', '/api/admin/notices', { text: 'Hello there', level: 'info' })).status, 403)
  await call('admin', 'POST', '/api/admin/notices', { text: 'The OPD is closed on Friday.', level: 'info' })
  await call('admin', 'POST', '/api/admin/notices', { text: 'Use the back entrance today.', level: 'urgent' })
  await call('admin', 'POST', '/api/admin/notices', { text: 'Generator test tonight.', level: 'important', audience: 'staff' })
  await call('admin', 'POST', '/api/admin/notices', { text: 'This one is over.', level: 'info', until: '2020-01-01' })
  const shown = (await call(null, 'GET', '/api/hospital')).body.notices
  assert.deepEqual(shown.map((n: any) => n.text), ['Use the back entrance today.', 'The OPD is closed on Friday.'])
  assert.ok((await call('cashier', 'GET', '/api/my/items')).body.notices.some((n: any) => n.text === 'Generator test tonight.'))
  await call('admin', 'DELETE', `/api/admin/notices/${shown[0].id}`)
  assert.equal((await call(null, 'GET', '/api/hospital')).body.notices.length, 1)
})

test('Clerk opens existing accounts, makes new patients, and never makes staff', async () => {
  const was = config.demo, real = { ...clerk }, enter = (token: string, portal: string) => call(null, 'POST', '/api/auth/clerk', { token: token.padEnd(30, '.'), portal })
  assert.equal((await enter('nurse', 'nurse')).status, 404) // no keys set
  const people: Record<string, { id: string; name: string; email: string }> = {
    nurse: { id: 'user_nurse', name: 'Shazia Parveen', email: 'nurse@demo.test' }, someone: { id: 'user_new', name: 'Rabia Khatoon', email: 'rabia@example.test' },
    patient: { id: 'user_pat', name: 'Pat Sample', email: 'patient@demo.test' }, thief: { id: 'user_other', name: 'Someone Else', email: 'nurse@demo.test' },
    unnamed: { id: 'user_unnamed', name: '', email: 'private.address@example.test' }, visitor: { id: 'user_visitor', name: 'Real Person', email: 'real.person@example.test' },
  }
  clerk.on = () => true
  clerk.whoIs = async (token) => people[token.replace(/\.+$/, '')]
  try {
    const nurse = await enter('nurse', 'nurse')
    assert.deepEqual([nurse.status, nurse.body.user.portal, nurse.body.user.role], [200, 'nurse', 'nurse'])
    assert.deepEqual([(await enter('nurse', 'admin')).status, (await enter('nurse', 'admin')).body.token], [409, undefined])
    assert.equal((await enter('thief', 'nurse')).status, 403) // that account already belongs to another Clerk login
    assert.equal((await enter('someone', 'doctor')).status, 403)
    assert.equal((await pool.query(`SELECT 1 FROM users WHERE email = 'rabia@example.test'`)).rowCount, 0)
    const made = await enter('someone', 'patient')
    assert.deepEqual([made.status, made.body.user.role], [200, 'patient'])
    assert.equal((await enter('someone', 'patient')).body.user.id, made.body.user.id)
    // Other people see the name, so it never comes from the address, and in the public demo it isn't the real one.
    assert.equal(made.body.user.name, 'Rabia Khatoon')
    assert.match((await enter('unnamed', 'patient')).body.user.name, /^Guest \d{4}$/)
    config.demo = true
    assert.match((await enter('visitor', 'patient')).body.user.name, /^Guest \d{4}$/)
    config.demo = was
    // Someone may have registered with this address without owning it, so their password and login end.
    assert.equal((await enter('patient', 'patient')).status, 200)
    assert.equal((await call('patient', 'GET', '/api/my/visit')).status, 401)
    assert.equal((await call(null, 'POST', '/api/auth/login', { email: 'patient@demo.test', password: DEMO_PASSWORD })).status, 401)
    await pool.query(`UPDATE users SET totp_on_at = now() WHERE email = 'nurse@demo.test'`)
    const second = await enter('nurse', 'nurse')
    assert.deepEqual([!!second.body.needsCode, second.body.token], [true, undefined])
  } finally {
    Object.assign(clerk, real); config.demo = was
    await pool.query(`UPDATE users SET totp_on_at = NULL, clerk_id = NULL`)
  }
  assert.equal(clerkHost(`pk_test_${Buffer.from('calm-otter-1.clerk.accounts.dev$').toString('base64')}`), 'https://calm-otter-1.clerk.accounts.dev')
})

test('an older demo hospital becomes the Pakistani one once, and its bills still add up', async () => {
  await call('reception', 'POST', `/api/staff/queues/${queues.A}/walk-in`, { name: 'Hugo Lind' })
  await pool.query(`UPDATE hospital SET name = 'Harbour Road Hospital', currency = 'USD'; UPDATE users SET name = 'Dr. Omar Reyes' WHERE email = 'doctor2@demo.test'`)
  const { rows: [before] } = await pool.query(`SELECT price FROM services WHERE name = 'ECG'`)
  assert.equal(await upgradeDemo(), true)
  assert.equal(await upgradeDemo(), false)
  const { body } = await call(null, 'GET', '/api/hospital')
  assert.deepEqual([body.name, body.emergency], ['DHQ Hospital Mehrabad', '1122'])
  assert.equal((await pool.query(`SELECT 1 FROM visits WHERE patient_name = 'Ghulam Mustafa'`)).rowCount, 1)
  assert.equal((await pool.query(`SELECT name FROM users WHERE email = 'doctor2@demo.test'`)).rows[0].name, 'Dr. Omar Farooq')
  assert.equal((await pool.query(`SELECT price FROM services WHERE name = 'ECG'`)).rows[0].price, before.price * 25)
  assert.equal((await pool.query('SELECT currency FROM hospital')).rows[0].currency, 'PKR')
  void tokens; void monitors
})
