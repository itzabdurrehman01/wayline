// Medicine stock, in packs. Each change is a row in stock_moves, and a batch's
// number of packs is always their sum. The batch that expires first goes first.
import { createHash, randomBytes } from 'node:crypto'
import type pg from 'pg'
import { z } from 'zod'
import type { User } from './auth.ts'
import { config } from './config.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'
import { hospitalInfo } from './hospital.ts'
import { mailer } from './mail.ts'
import { day, email, id, name } from './validate.ts'

/** Days before expiry when a batch is worth a warning. */
export const SOON = 60
const packs = z.number().int('Enter whole packs.').min(1, 'Enter at least 1 pack.').max(10_000)
export const orderBody = z.object({ supplierId: id, branchId: id.optional(), lines: z.array(z.object({ medicineId: id, packs })).min(1, 'Add at least one medicine.').max(60) })
export const receiveBody = z.object({ medicineId: id, number: z.string().trim().min(1, 'Enter the batch number.').max(40), expires: day, packs })
export const countBody = z.object({ packs: z.number().int('Enter whole packs.').min(0).max(10_000), reason: z.string().trim().min(3, 'Say why it changed.').max(200) })
export const moveBody = z.object({ packs, branchId: id })
export const medicineSetup = z.object({ name: z.string().trim().min(2, 'Enter the medicine.').max(120), supplierId: id.nullable().default(null), reorderAt: z.number().int().min(0).max(9999), reorderTo: z.number().int().min(1).max(10_000) })
  .refine((m) => m.reorderTo > m.reorderAt, 'The level to fill up to must be above the level to reorder at.')
export const supplierBody = z.object({ name, phone: z.string().trim().max(40).default(''), email: email.or(z.literal('')).default('') })
export const answerBody = z.discriminatedUnion('can', [
  z.object({ can: z.literal(true), expectedOn: day, note: z.string().trim().max(500).default('') }),
  z.object({ can: z.literal(false), note: z.string().trim().min(3, 'Say why, so the hospital can order elsewhere.').max(500) }),
])

const NUMBER = `'PO-' || lpad(o.id::text, 4, '0')`
// Each branch has its own shelf. `branch` is a piece of SQL here, never anything typed.
const FRESH = (medicine: string, branch: string) => `(SELECT coalesce(sum(b.packs), 0)::int FROM batches b WHERE b.medicine_id = ${medicine} AND b.branch_id = ${branch} AND b.expires >= current_date)`
const COMING = (medicine: string, branch = 'o.branch_id') => `(SELECT coalesce(sum(l.packs - l.received), 0)::int FROM purchase_lines l JOIN purchase_orders o ON o.id = l.order_id WHERE l.medicine_id = ${medicine} AND o.branch_id = ${branch} AND o.status = 'ordered')`
/** The first branch keeps everything on the list. Another one keeps what it has had before. */
const KEPT = (branch: string) => `(${branch} = first_branch() OR EXISTS (SELECT 1 FROM batches b WHERE b.medicine_id = m.id AND b.branch_id = ${branch}))`
/** Packs that can be given today at a branch, or null when the hospital doesn't count this medicine. Expects a row with a medicine as p. */
export const inStock = (branch = 'shelf_branch(p.visit_id)') => `(SELECT ${FRESH('m.id', branch)} FROM medicines m WHERE lower(m.name) = lower(p.medicine) AND m.archived_at IS NULL)`

const branchOf = async (db: { query: typeof pool.query }, wanted?: number) => {
  const { rows: [b] } = await db.query('SELECT id FROM branches WHERE archived_at IS NULL AND id = coalesce($1, first_branch())', [wanted ?? null])
  if (!b) throw new HttpError(404, 'That branch no longer exists.')
  return b.id as number
}
export async function readStock(wanted?: number) {
  const branch = await branchOf(pool, wanted)
  const { rows: medicines } = await pool.query(
    `SELECT m.id, m.name, m.supplier_id AS "supplierId", s.name AS supplier, m.reorder_at AS "reorderAt", m.reorder_to AS "reorderTo", ${FRESH('m.id', '$1')} AS packs, ${COMING('m.id', '$1')} AS coming, ${KEPT('$1')} AS kept,
            (SELECT coalesce(json_agg(json_build_object('branch', x.name, 'packs', x.packs)), '[]') FROM (SELECT r.name, ${FRESH('m.id', 'r.id')} AS packs FROM branches r WHERE r.archived_at IS NULL AND r.id <> $1 ORDER BY r.id) x WHERE x.packs > 0) AS elsewhere,
            (SELECT coalesce(json_agg(json_build_object('id', b.id, 'number', b.number, 'expires', b.expires, 'packs', b.packs, 'expired', b.expires < current_date, 'soon', b.expires BETWEEN current_date AND current_date + ${SOON}) ORDER BY b.expires, b.id), '[]') FROM batches b WHERE b.medicine_id = m.id AND b.branch_id = $1 AND b.packs > 0) AS batches
     FROM medicines m LEFT JOIN suppliers s ON s.id = m.supplier_id WHERE m.archived_at IS NULL ORDER BY m.name`, [branch])
  const { rows: orders } = await pool.query(
    `SELECT o.id, ${NUMBER} AS number, s.name AS supplier, o.at, u.name AS by, o.sent_at AS "sentAt", o.answered_at AS "answeredAt", o.expected_on AS "expectedOn", (SELECT count(*) FROM purchase_lines l WHERE l.order_id = o.id) AS lines, (SELECT sum(l.packs) FROM purchase_lines l WHERE l.order_id = o.id) AS packs, (SELECT sum(l.received) FROM purchase_lines l WHERE l.order_id = o.id) AS received, o.status
     FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id JOIN users u ON u.id = o.by_id WHERE o.branch_id = $1 AND (o.status = 'ordered' OR o.ended_at > now() - interval '14 days') ORDER BY o.status <> 'ordered', o.id DESC LIMIT 40`, [branch])
  const { rows: moves } = await pool.query(
    `SELECT v.id, v.at, v.change, v.kind, v.note, m.name AS medicine, b.number, u.name AS by FROM stock_moves v JOIN batches b ON b.id = v.batch_id JOIN medicines m ON m.id = b.medicine_id JOIN users u ON u.id = v.by_id WHERE b.branch_id = $1 ORDER BY v.id DESC LIMIT 30`, [branch])
  const { rows: suppliers } = await pool.query('SELECT id, name, phone, email FROM suppliers WHERE archived_at IS NULL ORDER BY name')
  const { rows: branches } = await pool.query('SELECT id, name FROM branches WHERE archived_at IS NULL ORDER BY id')
  return { branch, branches, medicines, orders, moves, suppliers }
}

async function move(db: pg.PoolClient, user: User, batchId: number, change: number, kind: string, x: { note?: string; prescription?: number; order?: number; supply?: number } = {}) {
  await db.query('UPDATE batches SET packs = packs + $2 WHERE id = $1', [batchId, change])
  await db.query('INSERT INTO stock_moves (batch_id, change, kind, note, prescription_id, order_id, supply_id, by_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [batchId, change, kind, x.note ?? '', x.prescription ?? null, x.order ?? null, x.supply ?? null, user.id])
}

/** Takes packs from one branch's shelf for a prescription or ward patient, the first to expire first. A medicine the hospital doesn't count is left alone. */
export async function takeStock(db: pg.PoolClient, user: User, medicine: string, wanted: number, where: { prescription?: number; supply?: number }, branch: number) {
  // Locking the medicine makes two windows take turns, so the last pack is given once.
  const { rows: [m] } = await db.query('SELECT id, name FROM medicines WHERE lower(name) = lower($1) AND archived_at IS NULL FOR UPDATE', [medicine])
  if (!m) return
  const { rows: batches } = await db.query('SELECT id, packs FROM batches WHERE medicine_id = $1 AND branch_id = $2 AND packs > 0 AND expires >= current_date ORDER BY expires, id FOR UPDATE', [m.id, branch])
  const there = batches.reduce((n, b) => n + b.packs, 0)
  if (there < wanted) throw new HttpError(409, there ? `Only ${there} ${there === 1 ? 'pack' : 'packs'} of ${m.name} can be given.` : `${m.name} is out of stock.`)
  let left = wanted
  for (const b of batches) {
    const take = Math.min(left, b.packs)
    if (take) await move(db, user, b.id, -take, 'given', where)
    left -= take
  }
}

const lockMedicine = async (db: pg.PoolClient, medicineId: number) => {
  const { rows: [m] } = await db.query('SELECT id, name FROM medicines WHERE id = $1 FOR UPDATE', [medicineId])
  if (!m) throw new HttpError(404, 'That medicine doesn’t exist.')
  return m as { id: number; name: string }
}
/** After counting the shelf, or throwing a batch away. */
export const countBatch = (user: User, batchId: number, c: z.infer<typeof countBody>, thrown = false) => tx(async (db) => {
  const { rows: [found] } = await db.query('SELECT medicine_id FROM batches WHERE id = $1', [batchId])
  if (!found) throw new HttpError(404, 'That batch doesn’t exist.')
  await lockMedicine(db, found.medicine_id)
  const { rows: [b] } = await db.query('SELECT packs FROM batches WHERE id = $1', [batchId])
  if (b.packs === c.packs) throw new HttpError(409, thrown ? 'That batch is already empty.' : `It already says ${c.packs}.`)
  await move(db, user, batchId, c.packs - b.packs, thrown ? 'thrown' : 'counted', { note: c.reason })
})

/** Sends packs of one batch to another branch's shelf. */
export const moveBatch = (user: User, batchId: number, c: z.infer<typeof moveBody>) => tx(async (db) => {
  const { rows: [found] } = await db.query('SELECT medicine_id FROM batches WHERE id = $1', [batchId])
  if (!found) throw new HttpError(404, 'That batch doesn’t exist.')
  await lockMedicine(db, found.medicine_id)
  const to = await branchOf(db, c.branchId)
  const { rows: [b] } = await db.query('SELECT b.packs, b.number, b.expires, b.branch_id AS branch, b.expires < current_date AS expired, r.name AS here, (SELECT name FROM branches WHERE id = $2) AS there FROM batches b JOIN branches r ON r.id = b.branch_id WHERE b.id = $1', [batchId, to])
  if (b.branch === to) throw new HttpError(409, 'It’s already at that branch.')
  if (b.expired) throw new HttpError(409, 'This batch has expired. Throw it away instead.')
  if (c.packs > b.packs) throw new HttpError(409, `Only ${b.packs} ${b.packs === 1 ? 'pack is' : 'packs are'} here.`)
  const { rows: [other] } = await db.query('INSERT INTO batches (medicine_id, branch_id, number, expires) VALUES ($1, $2, $3, $4) ON CONFLICT (medicine_id, branch_id, number, expires) DO UPDATE SET number = excluded.number RETURNING id', [found.medicine_id, to, b.number, b.expires])
  await move(db, user, batchId, -c.packs, 'moved', { note: `To ${b.there}` })
  await move(db, user, other.id, c.packs, 'moved', { note: `From ${b.here}` })
})

/** What to order from each supplier so that everything low at a branch is full again. */
export async function suggestions(wanted?: number) {
  const branch = await branchOf(pool, wanted)
  const { rows } = await pool.query(
    `SELECT * FROM (SELECT m.id AS "medicineId", m.name, m.supplier_id AS "supplierId", m.reorder_to - ${FRESH('m.id', '$1')} - ${COMING('m.id', '$1')} AS packs, ${FRESH('m.id', '$1')} + ${COMING('m.id', '$1')} <= m.reorder_at AND ${KEPT('$1')} AS low FROM medicines m WHERE m.archived_at IS NULL) x WHERE low ORDER BY name`, [branch])
  return rows as { medicineId: number; name: string; supplierId: number | null; packs: number }[]
}
export const placeOrder = (user: User, o: z.infer<typeof orderBody>): Promise<number> => tx(async (db) => {
  if (!(await db.query('SELECT 1 FROM suppliers WHERE id = $1 AND archived_at IS NULL', [o.supplierId])).rowCount) throw new HttpError(404, 'That supplier no longer exists.')
  const ids = o.lines.map((l) => l.medicineId)
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'Each medicine can be on the order once.')
  const { rowCount } = await db.query('SELECT 1 FROM medicines WHERE id = ANY($1) AND archived_at IS NULL', [ids])
  if (rowCount !== ids.length) throw new HttpError(404, 'One of these medicines is no longer on the list.')
  const { rows: [made] } = await db.query('INSERT INTO purchase_orders (supplier_id, by_id, branch_id) VALUES ($1, $2, $3) RETURNING id', [o.supplierId, user.id, await branchOf(db, o.branchId)])
  for (const l of o.lines) await db.query('INSERT INTO purchase_lines (order_id, medicine_id, packs) VALUES ($1, $2, $3)', [made.id, l.medicineId, l.packs])
  return made.id
})
export async function readOrder(orderId: number) {
  const { rows: [order] } = await pool.query(
    `SELECT o.id, ${NUMBER} AS number, o.status, o.at, u.name AS by, s.name AS supplier, s.phone, s.email, o.branch_id AS "branchId", r.name AS branch, r.address AS "branchAddress", r.phone AS "branchPhone", o.sent_at AS "sentAt", o.sent_to AS "sentTo", o.answered_at AS "answeredAt", o.expected_on AS "expectedOn", o.answer FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id JOIN users u ON u.id = o.by_id JOIN branches r ON r.id = o.branch_id WHERE o.id = $1`, [orderId])
  if (!order) throw new HttpError(404, 'That order doesn’t exist.')
  const { rows: lines } = await pool.query('SELECT l.medicine_id AS "medicineId", m.name, l.packs, l.received FROM purchase_lines l JOIN medicines m ON m.id = l.medicine_id WHERE l.order_id = $1 ORDER BY m.name', [orderId])
  const { rows: arrived } = await pool.query(
    'SELECT v.id, v.at, v.change AS packs, m.name, b.number, b.expires, u.name AS by FROM stock_moves v JOIN batches b ON b.id = v.batch_id JOIN medicines m ON m.id = b.medicine_id JOIN users u ON u.id = v.by_id WHERE v.order_id = $1 ORDER BY v.id', [orderId])
  return { ...order, lines, arrived, canSend: config.demo || mailer.ready() }
}

// ---- The supplier gets the order by email and answers through a private link ----
const hash = (code: string) => createHash('sha256').update(code).digest('hex')
/** Sends the order, or sends it again. A new email carries a new link, and the old one stops. In the demo nothing is sent, and the link comes back instead. */
export async function sendOrder(user: User, orderId: number, demo: boolean): Promise<{ link?: string }> {
  const o = await readOrder(orderId)
  if (o.status !== 'ordered') throw new HttpError(409, 'This order is finished.')
  if (!email.safeParse(o.email).success) throw new HttpError(409, 'This supplier has no email address. An administrator can add it.')
  if (!demo && !mailer.ready()) throw new HttpError(409, 'Email isn’t set up at this hospital. Print the order instead.')
  const code = randomBytes(18).toString('base64url'), link = `${config.publicUrl}/supplier-order/${code}`
  const { rows: [before] } = await pool.query('SELECT sent_at, sent_to, sent_by, code_hash FROM purchase_orders WHERE id = $1', [orderId])
  // Taken before sending, so two people pressing at once send one email.
  const { rowCount } = await pool.query(`UPDATE purchase_orders SET sent_at = now(), sent_to = $2, sent_by = $3, code_hash = $4 WHERE id = $1 AND status = 'ordered' AND (sent_at IS NULL OR sent_at < now() - interval '2 minutes')`, [orderId, o.email, user.id, hash(code)])
  if (!rowCount) throw new HttpError(409, 'This order was sent a moment ago. Wait two minutes before sending it again.')
  if (demo) return { link: `/supplier-order/${code}` }
  const h = await hospitalInfo(), left = o.lines.filter((l: { packs: number; received: number }) => l.received < l.packs)
  try {
    await mailer.send(o.email, `Order ${o.number} from ${h.name || 'the hospital'}`, [
      `Dear ${o.supplier},`, `Please supply this order.`, left.map((l: { name: string; packs: number; received: number }) => `- ${l.name}: ${l.packs - l.received} packs`).join('\n'),
      `Deliver to: ${[o.branch, o.branchAddress, o.branchPhone].filter(Boolean).join(', ')}`, `Tell us when it will arrive, or that you can't supply it:\n${link}`,
      `Keep this link to yourself. If we send the order again, use the newest email.`, [h.name, h.address, h.phone].filter(Boolean).join('\n'),
    ].join('\n\n'))
  } catch (e) {
    await pool.query('UPDATE purchase_orders SET sent_at = $2, sent_to = $3, sent_by = $4, code_hash = $5 WHERE id = $1 AND code_hash = $6', [orderId, before.sent_at, before.sent_to, before.sent_by, before.code_hash, hash(code)])
    console.error('Order not emailed:', (e as Error).message)
    throw new HttpError(502, 'The email couldn’t be sent, so the supplier has nothing yet. Try again, or print the order.')
  }
  return {}
}
const orderOf = async (code: string) => {
  const { rows: [o] } = await pool.query('SELECT id FROM purchase_orders WHERE code_hash = $1', [hash(code)])
  if (!o) throw new HttpError(404, 'This link no longer works. Use the one in the newest email, or call the hospital.')
  return o.id as number
}
/** Only what the supplier needs: no staff names, no stock levels. */
export async function supplierView(code: string) {
  const { number, status, at, supplier, branch, branchAddress, branchPhone, lines, answeredAt, expectedOn, answer } = await readOrder(await orderOf(code)), h = await hospitalInfo()
  return { number, status, at, supplier, branch, branchAddress, branchPhone, answeredAt, expectedOn, answer, hospital: h.name, phone: h.phone, lines: lines.map((l: { name: string; packs: number; received: number }) => ({ name: l.name, packs: l.packs, received: l.received })) }
}
export async function supplierAnswer(code: string, a: z.infer<typeof answerBody>) {
  const { rowCount } = await pool.query(
    `UPDATE purchase_orders SET answered_at = now(), expected_on = $2, answer = $3 WHERE id = $1 AND status = 'ordered' AND ($2::date IS NULL OR $2::date BETWEEN current_date AND current_date + 365)`, [await orderOf(code), a.can ? a.expectedOn : null, a.note])
  if (!rowCount) throw new HttpError(409, 'Choose a day from today on. If the order is finished, it can’t be answered any more.')
}
const lockOrder = async (db: pg.PoolClient, orderId: number) => {
  const { rows: [o] } = await db.query('SELECT status, branch_id AS branch FROM purchase_orders WHERE id = $1 FOR UPDATE', [orderId])
  if (!o) throw new HttpError(404, 'That order doesn’t exist.')
  if (o.status !== 'ordered') throw new HttpError(409, 'This order is already closed.')
  return o as { branch: number }
}
/** Puts one delivered batch on the shelf. The order closes itself when nothing is missing. */
export const receive = (user: User, orderId: number, r: z.infer<typeof receiveBody>) => tx(async (db) => {
  const { branch } = await lockOrder(db, orderId)
  await lockMedicine(db, r.medicineId)
  const { rows: [l] } = await db.query('SELECT packs - received AS missing FROM purchase_lines WHERE order_id = $1 AND medicine_id = $2', [orderId, r.medicineId])
  if (!l) throw new HttpError(404, 'That medicine isn’t on this order.')
  if (r.packs > l.missing) throw new HttpError(409, l.missing ? `Only ${l.missing} more ${l.missing === 1 ? 'pack was' : 'packs were'} ordered.` : 'All of this medicine has already come.')
  const { rows: [{ old }] } = await db.query('SELECT $1::date <= current_date AS old', [r.expires])
  if (old) throw new HttpError(400, 'This batch has expired. Send it back.')
  const { rows: [b] } = await db.query('INSERT INTO batches (medicine_id, number, expires, branch_id) VALUES ($1, $2, $3, $4) ON CONFLICT (medicine_id, branch_id, number, expires) DO UPDATE SET number = excluded.number RETURNING id', [r.medicineId, r.number, r.expires, branch])
  await move(db, user, b.id, r.packs, 'received', { order: orderId })
  await db.query('UPDATE purchase_lines SET received = received + $3 WHERE order_id = $1 AND medicine_id = $2', [orderId, r.medicineId, r.packs])
  await db.query(`UPDATE purchase_orders SET status = 'received', ended_at = now() WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM purchase_lines WHERE order_id = $1 AND received < packs)`, [orderId])
})
export const closeOrder = (orderId: number) => tx(async (db) => {
  await lockOrder(db, orderId)
  await db.query(`UPDATE purchase_orders SET status = 'closed', ended_at = now() WHERE id = $1`, [orderId])
})

// ---- Setting up ----
export async function saveMedicine(medicineId: number | null, m: z.infer<typeof medicineSetup>) {
  const values = [m.name, m.supplierId, m.reorderAt, m.reorderTo]
  const { rowCount } = medicineId === null ? await pool.query('INSERT INTO medicines (name, supplier_id, reorder_at, reorder_to) VALUES ($1, $2, $3, $4)', values)
    : await pool.query('UPDATE medicines SET name = $1, supplier_id = $2, reorder_at = $3, reorder_to = $4 WHERE id = $5 AND archived_at IS NULL', [...values, medicineId])
  if (!rowCount) throw new HttpError(404, 'That medicine no longer exists.')
}
export const removeMedicine = (medicineId: number) => tx(async (db) => {
  await lockMedicine(db, medicineId)
  const { rows: [m] } = await db.query(`SELECT (SELECT sum(packs) FROM batches WHERE medicine_id = $1) AS packs, ${COMING('$1')} AS coming`, [medicineId])
  if (m.packs || m.coming) throw new HttpError(409, m.packs ? `There are still ${m.packs} packs on the shelf.` : 'An order for it is still open.')
  await db.query('UPDATE medicines SET archived_at = now() WHERE id = $1', [medicineId])
})
export async function saveSupplier(supplierId: number | null, s: z.infer<typeof supplierBody>) {
  const { rowCount } = supplierId === null ? await pool.query('INSERT INTO suppliers (name, phone, email) VALUES ($1, $2, $3)', [s.name, s.phone, s.email])
    : await pool.query('UPDATE suppliers SET name = $1, phone = $2, email = $3 WHERE id = $4 AND archived_at IS NULL', [s.name, s.phone, s.email, supplierId])
  if (!rowCount) throw new HttpError(404, 'That supplier no longer exists.')
}
export async function removeSupplier(supplierId: number) {
  if ((await pool.query(`SELECT 1 FROM purchase_orders WHERE supplier_id = $1 AND status = 'ordered'`, [supplierId])).rowCount) throw new HttpError(409, 'An order from them is still open.')
  await tx(async (db) => {
    await db.query('UPDATE medicines SET supplier_id = NULL WHERE supplier_id = $1', [supplierId])
    await db.query('UPDATE suppliers SET archived_at = now() WHERE id = $1', [supplierId])
  })
}
