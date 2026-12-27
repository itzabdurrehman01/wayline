// What people without a login can do: ask for an ambulance, and answer an order as its supplier.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { call, config, pool } from './setup.ts'

const { mailer } = await import('../src/mail.ts')
const one = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0]
const open = (on: boolean) => pool.query('UPDATE hospital SET ambulance_page = $1', [on])
const ask = (extra: object = {}) => call(null, 'POST', '/api/ambulance', { problem: 'Chest pain', place: 'Street 4', phone: '+92 300 0000101', ...extra })

test('ambulance requests are refused until the hospital turns them on', async () => {
  await open(false)
  const { status, body } = await ask()
  assert.equal(status, 409)
  assert.match(body.error, /Call/)
  assert.equal((await call(null, 'GET', '/api/hospital')).body.ambulancePage, false)
})

test('a request reaches the staff, and the caller follows only the progress', async () => {
  await open(true)
  // Two taps together make one request.
  const both = await Promise.all([ask({ urgent: true, at: { latitude: 30.15755, longitude: 71.52491 } }), ask({ urgent: true })])
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409])
  const { code } = both.find((r) => r.status === 201)!.body
  assert.equal((await one('SELECT count(*) AS n FROM ambulance_calls WHERE code_hash = $1', [code])).n, 0, 'the secret itself is never kept')

  const seen = (await call('reception', 'GET', '/api/ambulances')).body.calls.find((c: { online: boolean }) => c.online)
  assert.equal(seen.problem, 'Chest pain')
  const home = (await call('reception', 'GET', '/api/my/day')).body
  assert.ok(JSON.stringify(home).includes('Someone asked for an ambulance online'), 'reception sees it on their first page')

  const mine = await call(null, 'GET', `/api/ambulance/${code}`)
  assert.equal(mine.body.status, 'asked')
  assert.ok(!/Chest|Street|0000101/.test(JSON.stringify(mine.body)), 'a link passed on tells nothing about the person')
  assert.equal((await call(null, 'GET', `/api/ambulance/${'x'.repeat(24)}`)).status, 404)
  assert.equal((await call(null, 'GET', '/api/ambulances')).status, 401)

  await pool.query(`INSERT INTO ambulances (name) VALUES ('Test van')`)
  const { id } = await one(`SELECT id FROM ambulances WHERE name = 'Test van'`)
  assert.equal((await call('reception', 'POST', `/api/ambulances/${seen.id}/step`, { to: 'sent', ambulanceId: id })).status, 200)
  const later = (await call(null, 'GET', `/api/ambulance/${code}`)).body
  assert.equal(later.status, 'sent')
  assert.equal(later.ambulance, 'Test van')
  assert.equal((await call(null, 'POST', `/api/ambulance/${code}/cancel`, {})).status, 409, 'too late to take back')
  await call('reception', 'POST', `/api/ambulances/${seen.id}/step`, { to: 'cancelled' })
  const again = await ask()
  assert.equal(again.status, 201, 'the same number can ask again once the first is over')
  assert.equal((await call(null, 'POST', `/api/ambulance/${again.body.code}/cancel`, {})).status, 200)
})

async function order() {
  const s = await one(`INSERT INTO suppliers (name, email) VALUES ('Supplier ' || gen_random_uuid(), 'orders@supplier.test') RETURNING id`)
  const m = await one(`INSERT INTO medicines (name, supplier_id, reorder_at, reorder_to) VALUES ('Medicine ' || gen_random_uuid(), $1, 1, 10) RETURNING id, name`, [s.id])
  const { status, body } = await call('pharmacy', 'POST', '/api/stock/orders', { supplierId: s.id, lines: [{ medicineId: m.id, packs: 7 }] })
  assert.equal(status, 200, JSON.stringify(body))
  return { id: body.id as number, supplier: s.id as number, medicine: m.name as string }
}
async function catching(run: (sent: { to: string; text: string }[]) => Promise<void>, fail = false) {
  const real = mailer.send, sent: { to: string; text: string }[] = []
  mailer.send = async (to, _subject, text) => { if (fail) throw new Error('refused'); sent.push({ to, text }) }
  try { await run(sent) } finally { mailer.send = real }
}

test('an order is emailed once, and the supplier answers through its link', async () => {
  const { id, medicine } = await order()
  await catching(async (sent) => {
    assert.equal((await call('reception', 'POST', `/api/stock/orders/${id}/send`, {})).status, 403)
    const both = await Promise.all([call('pharmacy', 'POST', `/api/stock/orders/${id}/send`, {}), call('pharmacy', 'POST', `/api/stock/orders/${id}/send`, {})])
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
    assert.ok(both.every((r) => !r.body.link), 'only the email holds the link')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, 'orders@supplier.test')
    assert.ok(sent[0].text.includes(`${medicine}: 7 packs`))
    const code = sent[0].text.match(/supplier-order\/([\w-]+)/)![1], at = `/api/supplier-order/${code}`
    const seen = (await call(null, 'GET', at)).body
    assert.deepEqual(seen.lines, [{ name: medicine, packs: 7, received: 0 }])
    assert.ok(!('by' in seen) && !('email' in seen), 'no staff names')
    assert.equal((await call(null, 'POST', at, { can: true, expectedOn: '2001-01-01' })).status, 409)
    assert.equal((await call(null, 'POST', at, { can: false, note: '' })).status, 400)
    const { d } = await one(`SELECT current_date + 3 AS d`)
    assert.equal((await call(null, 'POST', at, { can: true, expectedOn: d, note: 'Before noon' })).status, 200)
    const shown = (await call('pharmacy', 'GET', `/api/stock/orders/${id}`)).body
    assert.equal(shown.expectedOn, d); assert.equal(shown.answer, 'Before noon')
    assert.equal((await call('pharmacy', 'POST', `/api/stock/orders/${id}/close`, {})).status, 200)
    assert.equal((await call(null, 'POST', at, { can: true, expectedOn: d })).status, 409, 'a finished order can’t be answered')
  })
})

test('when the email fails, the order still says it was not sent', async () => {
  const { id } = await order()
  await catching(async () => { assert.equal((await call('pharmacy', 'POST', `/api/stock/orders/${id}/send`, {})).status, 502) }, true)
  assert.equal((await call('pharmacy', 'GET', `/api/stock/orders/${id}`)).body.sentAt, null)
  await catching(async (sent) => { assert.equal((await call('pharmacy', 'POST', `/api/stock/orders/${id}/send`, {})).status, 200); assert.equal(sent.length, 1) })
})
