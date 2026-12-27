// Bills build themselves from what was done in a visit. Balances come only from
// the bill_totals view, and every change to a bill locks it first.
import { z } from 'zod'
import type { User } from './auth.ts'
import { listBranches } from './branches.ts'
import { pool, tx, type Db } from './db.ts'
import { HttpError } from './errors.ts'
import { NUMBER } from './files.ts'
import type { Person } from './people.ts'
import { SCANS, TESTS } from './tests.ts'

export const amount = z.number().int('Enter an amount like 12.50.').min(1, 'Enter an amount above zero.').max(100_000_000)
export const reason = z.string().trim().min(3, 'Give a reason.').max(200)
export const key = z.string().min(8).max(60)
export const paymentBody = z.object({ amount, method: z.enum(['cash', 'card', 'transfer']), key })
export const refundBody = z.object({ amount, method: z.enum(['cash', 'card', 'online']), reason, key })
export const serviceBody = z.object({ kind: z.enum(['consultation', 'test', 'medicine', 'bed', 'other']), ref: z.string().trim().max(120).default(''), name: z.string().trim().min(2, 'Enter a name.').max(120), price: z.number().int().min(0).max(100_000_000).nullable() })
export const payerBody = z.object({ name: z.string().trim().min(2, 'Enter a name.').max(80), percent: z.number().int().min(1).max(100) })
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'PKR', 'INR', 'BDT', 'AED', 'SAR', 'CAD', 'AUD'] as const // all have hundredths

/**
 * Adds whatever this visit has had done and not yet been charged for: finished
 * consultations, saved results, medicines handed over, operations, and nights on a ward once
 * the patient goes home. Safe to run any number of times.
 */
export async function chargeVisit(db: Db, visitId: number) {
  const { rows } = await db.query(
    `SELECT w.*, s.price FROM (
       SELECT 'consultation' AS kind, 'ticket:' || t.id AS source, 'Consultation, ' || q.name AS name, q.id::text AS ref, t.finished_at AS at, 1 AS quantity
         FROM tickets t JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id WHERE t.visit_id = $1 AND t.status = 'done' AND d.kind = 'clinic'
       UNION ALL SELECT 'test', 'test:' || id, test, test, done_at, 1 FROM lab_orders WHERE visit_id = $1 AND status = 'done'
       UNION ALL SELECT 'medicine', 'medicine:' || id, medicine, lower(medicine), handled_at, packs FROM prescriptions WHERE visit_id = $1 AND status = 'given'
       UNION ALL SELECT 'test', 'scan:' || id, scan, scan, done_at, 1 FROM scan_orders WHERE visit_id = $1 AND status = 'done'
       UNION ALL SELECT 'medicine', 'ward-medicine:' || x.id, m.medicine, lower(m.medicine), x.handled_at, x.packs FROM ward_supplies x JOIN ward_medicines m ON m.id = x.medicine_id JOIN stays s ON s.id = m.stay_id WHERE s.visit_id = $1 AND x.status = 'sent'
       UNION ALL SELECT 'other', 'operation:' || o.id, o.what, lower(o.what), o.ends_at, 1 FROM operations o JOIN stays s ON s.id = o.stay_id WHERE s.visit_id = $1 AND o.status = 'done'
       -- Nights on each ward. Someone who leaves the day they came is charged one night, on the last ward.
       UNION ALL SELECT 'bed', 'bed:' || n.stay || ':' || n.ward_id, 'Nights on ' || n.name, n.ward_id::text, n.left_at, CASE WHEN n.total = 0 THEN 1 ELSE n.nights END FROM (
         SELECT s.id AS stay, b.ward_id, w.name, s.left_at, sum(u.to_at::date - u.from_at::date)::int AS nights, (s.left_at::date - s.admitted_at::date) AS total, max(u.id) = max(max(u.id)) OVER (PARTITION BY s.id) AS last
         FROM stays s JOIN bed_uses u ON u.stay_id = s.id JOIN beds b ON b.id = u.bed_id JOIN wards w ON w.id = b.ward_id WHERE s.visit_id = $1 AND s.status = 'left' GROUP BY s.id, b.ward_id, w.name) n
         WHERE n.nights > 0 OR (n.total = 0 AND n.last)
     ) w LEFT JOIN services s ON s.kind = w.kind AND s.ref = w.ref AND s.archived_at IS NULL
     WHERE NOT EXISTS (SELECT 1 FROM charges c JOIN bills b ON b.id = c.bill_id WHERE b.visit_id = $1 AND c.source = w.source) ORDER BY w.at`, [visitId])
  if (!rows.length) return
  await db.query('INSERT INTO bills (visit_id) VALUES ($1) ON CONFLICT DO NOTHING', [visitId])
  for (const r of rows) await db.query(
    `INSERT INTO charges (bill_id, kind, source, name, unit_price, quantity) SELECT id, $2, $3, $4, $5, $6 FROM bills WHERE visit_id = $1 ON CONFLICT DO NOTHING`,
    [visitId, r.kind, r.source, r.kind === 'test' ? (TESTS[r.name] ?? SCANS[r.name])?.name ?? r.name : r.name, r.price, r.quantity])
}

type Balance = { visit_id: number; unpriced: number; total: number; discount: number; paid: number; payer_share: number; payer_paid: number; due: number; payer_due: number }
/** Runs one change with the bill locked, and hands it the balance as it is at that moment. */
const change = <T>(billId: number, work: (db: Db, balance: Balance) => Promise<T>): Promise<T> => tx(async (db) => {
  const { rows: [bill] } = await db.query('SELECT visit_id FROM bills WHERE id = $1 FOR UPDATE', [billId])
  if (!bill) throw new HttpError(404, 'That bill doesn’t exist.')
  return work(db, await balanceOf(db, billId))
})
const balanceOf = async (db: Db, billId: number): Promise<Balance> => (await db.query('SELECT * FROM bill_totals WHERE bill_id = $1', [billId])).rows[0]
const LEFT = `(EXISTS (SELECT 1 FROM tickets t WHERE t.visit_id = v.id AND t.day = current_date AND t.status IN ('waiting', 'called', 'serving', 'skipped')) OR EXISTS (SELECT 1 FROM stays s WHERE s.visit_id = v.id AND s.status IN ('waiting', 'in')))`

export async function listBills(text: string) {
  const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`
  const { rows } = await pool.query(
    `SELECT b.id, v.day, v.patient_name AS name, ${NUMBER} AS number, m.total - m.discount AS total, m.due, m.unpriced, ${LEFT} AS "stillHere"
     FROM bills b JOIN bill_totals m ON m.bill_id = b.id JOIN visits v ON v.id = b.visit_id LEFT JOIN patient_files f ON f.id = v.file_id
     WHERE CASE WHEN $1 = '' THEN v.day = current_date OR m.due <> 0 OR m.unpriced > 0 ELSE v.patient_name ILIKE $2 OR ${NUMBER} ILIKE $2 OR b.id::text = ltrim($1, '0') END
     ORDER BY (m.due <> 0 OR m.unpriced > 0) DESC, b.id DESC LIMIT 60`, [text, like])
  return rows
}

async function details(billId: number) {
  const { rows: [bill] } = await pool.query(
    `SELECT b.id, b.visit_id AS "visitId", v.day, v.patient_name AS name, ${NUMBER} AS number, ${LEFT} AS "stillHere", b.payer_id AS "payerId", y.name AS payer, b.payer_percent AS "payerPercent", b.policy,
            m.total, m.discount, m.unpriced, m.payer_share AS "payerShare", m.payer_paid AS "payerPaid", m.payer_due AS "payerDue", m.paid, m.due
     FROM bills b JOIN bill_totals m ON m.bill_id = b.id JOIN visits v ON v.id = b.visit_id LEFT JOIN patient_files f ON f.id = v.file_id LEFT JOIN payers y ON y.id = b.payer_id WHERE b.id = $1`, [billId])
  if (!bill) throw new HttpError(404, 'That bill doesn’t exist.')
  const by = (column: string) => `(SELECT name FROM users WHERE id = ${column})`
  const list = async (sql: string) => (await pool.query(sql, [billId])).rows
  const [charges, discounts, payments] = await Promise.all([
    list(`SELECT id, kind, name, quantity, unit_price AS "unitPrice", cancelled_at IS NOT NULL AS cancelled, cancel_reason AS "cancelReason", ${by('cancelled_by')} AS "cancelledBy" FROM charges WHERE bill_id = $1 ORDER BY id`),
    list(`SELECT id, amount, reason, at, cancelled_at IS NOT NULL AS cancelled, ${by('by_id')} AS by FROM discounts WHERE bill_id = $1 ORDER BY id`),
    list(`SELECT id, kind, payer, method, amount, reason, at, ${by('by_id')} AS by FROM payments WHERE bill_id = $1 ORDER BY id`)])
  return { ...bill, charges, discounts, payments }
}
export async function readBill(billId: number) {
  const { rows: [b] } = await pool.query('SELECT visit_id FROM bills WHERE id = $1', [billId])
  if (b) await tx((db) => chargeVisit(db, b.visit_id))
  return details(billId)
}

/** The patient's bills. Leaves out cancelled lines and the names of staff. */
export async function myBills(user: User, person: Person) {
  const { rows } = await pool.query('SELECT b.id FROM bills b JOIN visits v ON v.id = b.visit_id WHERE v.patient_id = $1 AND v.member_id IS NOT DISTINCT FROM $2 ORDER BY b.id DESC LIMIT 20', [user.id, person.memberId])
  return Promise.all(rows.map(async (r) => {
    const { charges, discounts, payments, ...b } = await details(r.id)
    return {
      ...b, charges: charges.filter((c: Record<string, unknown>) => !c.cancelled).map(({ cancelled, cancelReason, cancelledBy, ...c }: Record<string, unknown>) => c),
      payments: payments.filter((p: Record<string, unknown>) => !p.payer).map(({ by, ...p }: Record<string, unknown>) => p),
    }
  }))
}

export const addItem = (user: User, billId: number, serviceId: number, quantity: number) => change(billId, async (db, b) => {
  const { rowCount } = await db.query(
    'INSERT INTO charges (bill_id, kind, name, quantity, unit_price, added_by) SELECT $1, kind, name, $3, price, $4 FROM services WHERE id = $2 AND archived_at IS NULL', [billId, serviceId, quantity, user.id])
  if (!rowCount) throw new HttpError(404, 'That service is no longer on the price list.')
  return b.visit_id
})
/** For something the price list doesn't have. A price can be set once; after that it is cancelled and added again. */
export const setPrice = (billId: number, chargeId: number, price: number) => change(billId, async (db, b) => {
  const { rowCount } = await db.query('UPDATE charges SET unit_price = $3 WHERE id = $2 AND bill_id = $1 AND unit_price IS NULL AND cancelled_at IS NULL', [billId, chargeId, price])
  if (!rowCount) throw new HttpError(409, 'This item already has a price. The bill is now up to date.')
  return b.visit_id
})
export const cancelItem = (user: User, billId: number, chargeId: number, why: string) => change(billId, async (db, b) => {
  const { rowCount } = await db.query('UPDATE charges SET cancelled_by = $3, cancelled_at = now(), cancel_reason = $4 WHERE id = $2 AND bill_id = $1 AND cancelled_at IS NULL', [billId, chargeId, user.id, why])
  if (!rowCount) throw new HttpError(409, 'This item was already taken off. The bill is now up to date.')
  return b.visit_id
})
export const addDiscount = (user: User, billId: number, cents: number, why: string) => change(billId, async (db, b) => {
  if (cents > b.total - b.discount) throw new HttpError(409, 'The discount is more than what’s left on the bill.')
  await db.query('INSERT INTO discounts (bill_id, amount, reason, by_id) VALUES ($1, $2, $3, $4)', [billId, cents, why, user.id])
  return b.visit_id
})
export const cancelDiscount = (user: User, billId: number, id: number) => change(billId, async (db, b) => {
  const { rowCount } = await db.query('UPDATE discounts SET cancelled_by = $3, cancelled_at = now() WHERE id = $2 AND bill_id = $1 AND cancelled_at IS NULL', [billId, id, user.id])
  if (!rowCount) throw new HttpError(409, 'This discount was already removed.')
  return b.visit_id
})
export const setPayer = (billId: number, payerId: number | null, policy: string) => change(billId, async (db, b) => {
  if (b.payer_paid) throw new HttpError(409, 'The insurer has already paid part of this bill, so it can’t be changed.')
  const { rowCount } = await db.query(
    `UPDATE bills SET payer_id = $2, payer_percent = (SELECT percent FROM payers WHERE id = $2), policy = $3 WHERE id = $1 AND ($2::int IS NULL OR EXISTS (SELECT 1 FROM payers WHERE id = $2 AND archived_at IS NULL))`, [billId, payerId, payerId ? policy : ''])
  if (!rowCount) throw new HttpError(404, 'That insurer is no longer on the list.')
  return b.visit_id
})

/** The cashier's open drawer. Held until the payment is saved, so it can't be counted in between. */
async function drawer(db: Db, user: User): Promise<number> {
  const { rows: [s] } = await db.query('SELECT id FROM shifts WHERE user_id = $1 AND closed_at IS NULL FOR SHARE', [user.id])
  if (!s) throw new HttpError(409, 'Open your cash drawer before taking or giving cash.')
  return s.id
}
const already = async (db: Db, billId: number, k: string) => !!(await db.query('SELECT 1 FROM payments WHERE bill_id = $1 AND key = $2', [billId, k])).rowCount

/** `user` is null when the patient pays online. `settled` is for money a payment service has already taken: it's always written down, even if the bill was paid meanwhile. */
export const pay = (user: User | null, billId: number, p: { amount: number; method: 'cash' | 'card' | 'transfer' | 'online'; key: string }, settled = false) => change(billId, async (db, b) => {
  if (await already(db, billId, p.key)) return b.visit_id // the same press, sent twice
  const payer = p.method === 'transfer', owed = payer ? b.payer_due : b.due
  if (p.amount > owed && !settled) throw new HttpError(409, owed > 0 ? 'That’s more than what’s left to pay. The bill is now up to date.' : 'There’s nothing left to pay on this bill.')
  await db.query('INSERT INTO payments (bill_id, kind, payer, method, amount, by_id, shift_id, key) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    [billId, 'payment', payer, p.method, p.amount, user?.id ?? null, p.method === 'cash' ? await drawer(db, user!) : null, p.key])
  return b.visit_id
})
/** Money goes back the way it came, so a card payment can't be turned into cash. */
export const refund = (user: User, billId: number, r: z.infer<typeof refundBody>) => change(billId, async (db, b) => {
  if (await already(db, billId, r.key)) return b.visit_id
  const { rows: [{ left }] } = await db.query(`SELECT coalesce(sum(CASE kind WHEN 'payment' THEN amount ELSE -amount END), 0) AS left FROM payments WHERE bill_id = $1 AND method = $2`, [billId, r.method])
  if (r.amount > left) throw new HttpError(409, left > 0 ? 'That’s more than the patient paid this way.' : `Nothing was paid by ${r.method === 'online' ? 'online payment' : r.method}, so it can’t be refunded that way.`)
  await db.query('INSERT INTO payments (bill_id, kind, method, amount, reason, by_id, shift_id, key) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    [billId, 'refund', r.method, r.amount, r.reason, user.id, r.method === 'cash' ? await drawer(db, user) : null, r.key])
  return b.visit_id
})

// ---- The cash drawer ----
const CASH = `coalesce((SELECT sum(CASE kind WHEN 'payment' THEN amount ELSE -amount END) FROM payments p WHERE p.shift_id = s.id), 0)`
export async function myShift(user: User) {
  const { rows: [open] } = await pool.query(`SELECT s.id, s.opened_at AS "openedAt", s.start_cash AS "startCash", b.name AS branch FROM shifts s JOIN branches b ON b.id = s.branch_id WHERE s.user_id = $1 AND s.closed_at IS NULL`, [user.id])
  const { rows: [last] } = await pool.query('SELECT id, closed_at AS "closedAt", expected, counted, note, branch_id AS "branchId" FROM shifts WHERE user_id = $1 AND closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 1', [user.id])
  return { open: open ?? null, last: last ?? null, branches: await listBranches() }
}
export async function openShift(user: User, startCash: number, branchId?: number) {
  const { rowCount } = await pool.query('INSERT INTO shifts (user_id, start_cash, branch_id) SELECT $1, $2, id FROM branches WHERE archived_at IS NULL AND id = coalesce($3, first_branch())', [user.id, startCash, branchId ?? null])
  if (!rowCount) throw new HttpError(404, 'That branch no longer exists.')
}
/** The cashier counts first. The expected amount is shown only when the count is different, and then a note is needed. */
export const closeShift = (user: User, counted: number, note: string): Promise<{ closed: boolean; expected: number }> => tx(async (db) => {
  const { rows: [s] } = await db.query('SELECT id FROM shifts WHERE user_id = $1 AND closed_at IS NULL FOR UPDATE', [user.id])
  if (!s) throw new HttpError(409, 'Your drawer is already closed.')
  const { rows: [{ expected }] } = await db.query(`SELECT s.start_cash + ${CASH} AS expected FROM shifts s WHERE s.id = $1`, [s.id])
  if (counted !== expected && !note) return { closed: false, expected }
  await db.query('UPDATE shifts SET closed_at = now(), expected = $2, counted = $3, note = $4 WHERE id = $1', [s.id, expected, counted, note])
  return { closed: true, expected }
})

// ---- Prices, insurers and the day's report ----
export const listServices = async () => (await pool.query('SELECT id, kind, name, price FROM services WHERE archived_at IS NULL ORDER BY kind, name')).rows
export const listPayers = async () => (await pool.query('SELECT id, name, percent FROM payers WHERE archived_at IS NULL ORDER BY name')).rows
/** Every doctor and test appears here, priced or not, so a missing price is easy to see. */
export async function priceList() {
  const { rows: queues } = await pool.query(
    `SELECT 'consultation' AS kind, q.id::text AS ref, q.name, s.price FROM queues q JOIN departments d ON d.id = q.department_id LEFT JOIN services s ON s.kind = 'consultation' AND s.ref = q.id::text AND s.archived_at IS NULL
     WHERE d.kind = 'clinic' AND q.archived_at IS NULL ORDER BY q.id`)
  const { rows } = await pool.query('SELECT kind, ref, name, price FROM services WHERE archived_at IS NULL ORDER BY name')
  const tests = Object.entries({ ...TESTS, ...SCANS }).map(([ref, t]) => ({ kind: 'test', ref, name: t.name, price: rows.find((r) => r.kind === 'test' && r.ref === ref)?.price ?? null }))
  const { rows: beds } = await pool.query(`SELECT 'bed' AS kind, w.id::text AS ref, w.name || branch_tail(w.branch_id) AS name, s.price FROM wards w LEFT JOIN services s ON s.kind = 'bed' AND s.ref = w.id::text AND s.archived_at IS NULL WHERE w.archived_at IS NULL ORDER BY w.id`)
  return { items: [...queues, ...tests, ...beds, ...rows.filter((r) => r.kind === 'medicine' || r.kind === 'other')], payers: await listPayers(), currency: await currency(), currencies: CURRENCIES }
}
/** Bills already made keep their prices. An empty price takes the service off the list. */
export async function saveService(s: z.infer<typeof serviceBody>) {
  const ref = s.kind === 'medicine' || s.kind === 'other' ? s.name.toLowerCase() : s.ref
  if (s.kind === 'test' && !(ref in TESTS || ref in SCANS)) throw new HttpError(400, 'That test isn’t on the list.')
  if (s.price === null) await pool.query('UPDATE services SET archived_at = now() WHERE kind = $1 AND ref = $2', [s.kind, ref])
  else await pool.query('INSERT INTO services (kind, ref, name, price) VALUES ($1, $2, $3, $4) ON CONFLICT (kind, ref) DO UPDATE SET name = $3, price = $4, archived_at = NULL', [s.kind, ref, s.name, s.price])
}
export const savePayer = (p: z.infer<typeof payerBody>) => pool.query('INSERT INTO payers (name, percent) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET percent = $2, archived_at = NULL', [p.name, p.percent])
export const removePayer = (id: number) => pool.query('UPDATE payers SET archived_at = now() WHERE id = $1', [id])
export const currency = async (): Promise<string> => (await pool.query('SELECT currency FROM hospital')).rows[0].currency
export async function setCurrency(code: string) {
  if ((await pool.query('SELECT 1 FROM payments LIMIT 1')).rowCount) throw new HttpError(409, 'Payments have already been taken in the current currency, so it can’t be changed.')
  await pool.query('UPDATE hospital SET currency = $1', [code])
}

export async function moneyReport(day: string) {
  const all = async (sql: string, args: unknown[] = [day]) => (await pool.query(sql, args)).rows
  const [[bills], methods, shifts, changes, [owed], payers, branches] = await Promise.all([
    all(`SELECT count(*) AS count, coalesce(sum(m.total), 0) AS total, coalesce(sum(m.discount), 0) AS discount, coalesce(sum(m.payer_share), 0) AS "payerShare", coalesce(sum(m.paid), 0) AS paid, coalesce(sum(m.due), 0) AS due, coalesce(sum(m.unpriced), 0) AS unpriced
         FROM bill_totals m JOIN visits v ON v.id = m.visit_id WHERE v.day = $1`),
    all(`SELECT method, coalesce(sum(amount) FILTER (WHERE kind = 'payment'), 0) AS taken, coalesce(sum(amount) FILTER (WHERE kind = 'refund'), 0) AS refunded FROM payments WHERE at >= $1::date AND at < $1::date + 1 GROUP BY method ORDER BY method`),
    all(`SELECT s.id, u.name, s.opened_at AS "openedAt", s.closed_at AS "closedAt", s.start_cash AS "startCash", ${CASH} AS cash, s.expected, s.counted, s.note, b.name AS branch FROM shifts s JOIN users u ON u.id = s.user_id JOIN branches b ON b.id = s.branch_id
         WHERE s.opened_at < $1::date + 1 AND coalesce(s.closed_at, now()) >= $1::date ORDER BY s.id`),
    all(`SELECT x.*, u.name AS by FROM (
           SELECT 'discount' AS what, bill_id AS "billId", amount::bigint AS amount, reason, by_id, at FROM discounts WHERE cancelled_at IS NULL
           UNION ALL SELECT 'refund', bill_id, amount, reason, by_id, at FROM payments WHERE kind = 'refund'
           UNION ALL SELECT 'cancelled', bill_id, quantity::bigint * unit_price, cancel_reason, cancelled_by, cancelled_at FROM charges WHERE cancelled_at IS NOT NULL
         ) x JOIN users u ON u.id = x.by_id WHERE x.at >= $1::date AND x.at < $1::date + 1 ORDER BY x.at DESC LIMIT 100`),
    all('SELECT coalesce(sum(due) FILTER (WHERE due > 0), 0) AS patients, coalesce(sum(payer_due), 0) AS payers FROM bill_totals', []),
    all('SELECT y.name, sum(m.payer_due) AS due, count(*) AS bills FROM bill_totals m JOIN bills b ON b.id = m.bill_id JOIN payers y ON y.id = b.payer_id GROUP BY y.name HAVING sum(m.payer_due) <> 0 ORDER BY 2 DESC', []),
    // Money counts where the visit began, whoever took it.
    all(`SELECT b.name, coalesce(sum(CASE x.kind WHEN 'payment' THEN x.amount ELSE -x.amount END), 0) AS kept FROM branches b
         LEFT JOIN (SELECT visit_branch(l.visit_id) AS branch, p.kind, p.amount FROM payments p JOIN bills l ON l.id = p.bill_id WHERE p.at >= $1::date AND p.at < $1::date + 1) x ON x.branch = b.id
         WHERE b.archived_at IS NULL OR x.amount IS NOT NULL GROUP BY b.id ORDER BY b.id`),
  ])
  return { day, bills, methods, shifts, changes, owed, payers, branches }
}
