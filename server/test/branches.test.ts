// Each branch keeps its own wards, medicine shelf and cash.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDemoBranch, call, pool, walkIn } from './setup.ts'

const one = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0]
async function second() {
  await addDemoBranch()
  const { rows } = await pool.query('SELECT id FROM branches WHERE archived_at IS NULL ORDER BY id')
  return [rows[0].id, rows[1].id] as [number, number]
}
const shelf = async (branch: number) => (await call('pharmacy', 'GET', `/api/stock?branch=${branch}`)).body
const paracetamol = (s: any) => s.medicines.find((m: any) => m.name === 'Paracetamol 500 mg')
/** A patient at a pharmacy window with one prescription. */
async function atPharmacy(prefix: string, name: string, packs = 1) {
  const q = await one('SELECT id FROM queues WHERE prefix = $1 AND archived_at IS NULL', [prefix])
  assert.equal((await call('reception', 'POST', `/api/staff/queues/${q.id}/walk-in`, { name })).status, 201)
  const t = await one(`UPDATE tickets t SET status = 'serving', called_at = now(), started_at = now(), counter_id = (SELECT min(id) FROM counters WHERE queue_id = $2) FROM visits v WHERE v.id = t.visit_id AND v.patient_name = $1 RETURNING t.id, v.id AS visit`, [name, q.id])
  const p = await one(`INSERT INTO prescriptions (visit_id, ticket_id, medicine, dose, how_often, days, by_id, packs) VALUES ($1, $2, 'Paracetamol 500 mg', '1 tablet', 'Twice a day', 3, (SELECT id FROM users WHERE email = 'doctor@demo.test'), $3) RETURNING id`, [t.visit, t.id, packs])
  return p.id as number
}

test('each pharmacy gives from its own shelf, and packs can be moved between them', async () => {
  const [main, clinic] = await second()
  await pool.query(`WITH b AS (INSERT INTO batches (medicine_id, branch_id, number, expires, packs) SELECT id, $1, 'MAIN1', current_date + 90, 50 FROM medicines WHERE name = 'Paracetamol 500 mg' RETURNING id)
    INSERT INTO stock_moves (batch_id, change, kind, by_id) SELECT id, 50, 'counted', (SELECT id FROM users WHERE email = 'admin@demo.test') FROM b`, [main])
  const before = paracetamol(await shelf(main))
  assert.equal(paracetamol(await shelf(clinic)).packs, 0)
  assert.equal((await shelf(clinic)).suggestions.length, 0, 'a clinic isn’t asked to keep what it never had')
  const mine = await atPharmacy('RP', 'Clinic Patient')
  const give = () => call('pharmacy', 'POST', `/api/care/prescriptions/${mine}/handled`, { given: true })
  const refused = await give()
  assert.equal(refused.status, 409, JSON.stringify(refused.body))

  const batch = before.batches.find((b: any) => !b.expired)
  const move = (body: object, who = 'pharmacy') => call(who, 'POST', `/api/stock/batches/${batch.id}/move`, body)
  assert.equal((await move({ packs: 5, branchId: main })).status, 409)
  assert.equal((await move({ packs: 9999, branchId: clinic })).status, 409)
  assert.equal((await move({ packs: 5, branchId: clinic }, 'doctor')).status, 403)
  assert.equal((await move({ packs: 5, branchId: clinic })).status, 200)
  assert.equal(paracetamol(await shelf(main)).packs, before.packs - 5)
  assert.deepEqual(paracetamol(await shelf(main)).elsewhere, [{ branch: 'Canal Road clinic', packs: 5 }])
  assert.equal((await give()).status, 200)
  assert.equal(paracetamol(await shelf(clinic)).packs, 4)
  assert.equal(paracetamol(await shelf(main)).packs, before.packs - 5)
  // Every batch is still the sum of its moves.
  assert.equal((await pool.query('SELECT 1 FROM batches b WHERE packs <> (SELECT coalesce(sum(change), 0) FROM stock_moves WHERE batch_id = b.id)')).rowCount, 0)
})

test('an order goes to the branch that made it', async () => {
  const [main, clinic] = await second()
  const now = await shelf(main), m = paracetamol(now), there = paracetamol(await shelf(clinic)).packs
  const { body: { id } } = await call('pharmacy', 'POST', '/api/stock/orders', { supplierId: m.supplierId, branchId: clinic, lines: [{ medicineId: m.id, packs: 7 }] })
  assert.equal((await call('pharmacy', 'GET', `/api/stock/orders/${id}`)).body.branch, 'Canal Road clinic')
  assert.ok(!(await shelf(main)).orders.some((o: any) => o.id === id))
  assert.equal((await call('admin', 'DELETE', `/api/admin/branches/${clinic}`)).status, 409)
  assert.equal((await call('pharmacy', 'POST', `/api/stock/orders/${id}/receive`, { medicineId: m.id, number: 'CR1', expires: '2099-01-01', packs: 7 })).status, 200)
  assert.equal(paracetamol(await shelf(clinic)).packs, there + 7)
  assert.equal(paracetamol(await shelf(main)).packs, m.packs)
})

test('two branches can have a ward of the same name', async () => {
  const [main, clinic] = await second()
  const ward = { name: 'Day ward', location: 'First floor', visitFrom: '14:00', visitTo: '18:00', visitors: 2, beds: [{ name: 'Bed 1' }] }
  assert.equal((await call('admin', 'POST', '/api/admin/wards', { ...ward, branchId: main })).status, 200)
  assert.equal((await call('admin', 'POST', '/api/admin/wards', { ...ward, branchId: main })).status, 409)
  assert.equal((await call('admin', 'POST', '/api/admin/wards', { ...ward, branchId: clinic })).status, 200)
  assert.equal((await call('admin', 'POST', '/api/admin/wards', { ...ward, branchId: 99999 })).status, 404)
  const { body } = await call('nurse', 'GET', '/api/care/wards')
  assert.deepEqual(body.wards.map((w: any) => w.name).filter((n: string) => n.startsWith('Day ward')), ['Day ward', 'Day ward, Canal Road clinic'])
})

test('a cash drawer belongs to a branch, and the report says where money was taken', async () => {
  const [, clinic] = await second()
  await pool.query('UPDATE shifts SET closed_at = now(), counted = 0, expected = 0 WHERE closed_at IS NULL')
  assert.equal((await call('cashier', 'POST', '/api/billing/shift', { startCash: 1000, branchId: 99999 })).status, 404)
  const opened = await call('cashier', 'POST', '/api/billing/shift', { startCash: 1000, branchId: clinic })
  assert.equal(opened.body.open.branch, 'Canal Road clinic')
  await walkIn('A', 'Pays Here')
  const today = (await one(`SELECT current_date::text AS d`)).d
  const { body } = await call('admin', 'GET', `/api/admin/money?day=${today}`)
  assert.equal(body.shifts.at(-1).branch, 'Canal Road clinic')
  assert.equal(body.branches.length, 2)
  assert.equal(body.branches.reduce((n: number, b: any) => n + Number(b.kept), 0), body.methods.reduce((n: number, m: any) => n + Number(m.taken) - Number(m.refunded), 0))
})
