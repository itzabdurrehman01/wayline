// Demo only. An invented imaging department, its worker, and believable reports over drawings marked as samples.
import { randomBytes } from 'node:crypto'
import type { User } from './auth.ts'
import { pool, tx, type Db } from './db.ts'
import { chargeVisit } from './billing.ts'
import { sample } from './scans.ts'
import { sendToWard } from './wards.ts'
import { readResults, SCANS, TESTS } from './tests.ts'

/** Added once, and only to the demo hospital. */
export async function seedScans(db: Db, passwordHash: string) {
  if ((await db.query(`SELECT 1 FROM departments WHERE kind = 'imaging' UNION ALL SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'admin@demo.test') LIMIT 1`)).rowCount) return
  const { rows: [d] } = await db.query(`INSERT INTO departments (name, location, color, self_join, kind) VALUES ('X-ray and scans', 'First floor', '#4B5563', false, 'imaging') RETURNING id`)
  const { rows: [q] } = await db.query(`INSERT INTO queues (department_id, name, detail, prefix, daily_limit, default_minutes, qr_token) VALUES ($1, 'X-ray and ultrasound', 'Scans ordered by a doctor', 'X', 200, 8, $2) RETURNING id`, [d.id, randomBytes(16).toString('hex')])
  await db.query(`INSERT INTO counters (queue_id, name) VALUES ($1, 'Scan room 1'), ($1, 'Scan room 2')`, [q.id])
  await db.query(`WITH u AS (INSERT INTO users (name, email, password_hash, role) VALUES ('Dr. Faiza Noor', 'imaging@demo.test', $1, 'staff') ON CONFLICT DO NOTHING RETURNING id) INSERT INTO staff_queues SELECT u.id, $2 FROM u`, [passwordHash, q.id])
  await db.query(`INSERT INTO wordings SELECT * FROM unnest($1::text[], $2::text[]) ON CONFLICT DO NOTHING`, [
    ['X-ray and scans', 'X-ray and ultrasound', 'Scans ordered by a doctor', 'Scan room 1', 'Scan room 2'], ['ایکسرے اور اسکین', 'ایکسرے اور الٹراساؤنڈ', 'ڈاکٹر کے لکھے ہوئے اسکین', 'اسکین کمرہ 1', 'اسکین کمرہ 2']])
}

const REPORTS: Record<string, [question: string, findings: string, conclusion: string, attention: boolean][]> = {
  chest: [['Cough for two weeks. Any infection?', 'Both lungs are clear. The heart is a normal size. No fluid around the lungs.', 'Normal chest.', false], ['Fever and cough. Pneumonia?', 'A cloudy area in the lower right lung. The left lung is clear. No fluid.', 'Likely pneumonia in the lower right lung.', true]],
  bone: [['Fell on it yesterday. Is it broken?', 'The bones are in line. No break is seen. Mild swelling around the joint.', 'No break.', false], ['Swollen after a fall. Is it broken?', 'A thin crack without movement of the bone. The joint is normal.', 'Small break, in a good position.', true]],
  spine: [['Back pain for a month.', 'The bones are in line and a normal height. Slight wear at the lowest level.', 'Mild wear, usual for this age.', false]],
  ultrasound: [['Pain after meals. Gallstones?', 'The liver and kidneys look normal. The gallbladder has no stones.', 'Normal abdomen.', false], ['Pain on the right side. Gallstones?', 'Several small stones in the gallbladder. Its wall is not thick.', 'Gallstones, without infection.', true]],
  head: [['Headaches for a month.', 'No bleeding, swelling or growth is seen.', 'Normal head scan.', false]],
}
const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]

/** Orders one scan for a sample visit, about what its doctor would ask. */
export async function sampleScan(actor: User, visitId: number, ticketId: number) {
  const scan = pick(['xray-chest', 'xray-hand', 'xray-leg', 'xray-spine', 'us-abdomen'])
  await pool.query('INSERT INTO scan_orders (visit_id, ticket_id, by_id, scan, question) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING', [visitId, ticketId, actor.id, scan, pick(REPORTS[SCANS[scan].sample])[0]])
}
async function report(actor: User, o: { id: number; scan: string; question: string; visit_id: number }) {
  const kind = SCANS[o.scan].sample, bytes = await sample(o.scan)
  const [, findings, conclusion, attention] = REPORTS[kind].find((r) => r[0] === o.question) ?? pick(REPORTS[kind])
  await tx(async (db) => {
    const { rowCount } = await db.query(`UPDATE scan_orders SET status = 'done', findings = $2, conclusion = $3, attention = $4, done_by = $5, done_at = now() WHERE id = $1 AND status = 'ordered'`, [o.id, findings, conclusion, attention, actor.id])
    if (!rowCount) return
    await db.query(`INSERT INTO scan_images (order_id, type, bytes, sample, by_id) SELECT $1, 'image/jpeg', $2, true, $3 WHERE NOT EXISTS (SELECT 1 FROM scan_images WHERE order_id = $1)`, [o.id, bytes, actor.id])
    await chargeVisit(db, o.visit_id)
  })
}
export async function sampleReports(actor: User, ticketId: number) {
  const { rows } = await pool.query(`SELECT o.id, o.scan, o.question, o.visit_id FROM scan_orders o JOIN tickets t ON t.visit_id = o.visit_id WHERE t.id = $1 AND o.status = 'ordered'`, [ticketId])
  for (const o of rows) await report(actor, o)
}
/** A guest's own past scan, so "My scans" isn't empty. */
export async function guestScan(user: { id: number }) {
  const { rows: [v] } = await pool.query(`SELECT v.id, t.id AS ticket, t.finished_at AS at FROM visits v JOIN tickets t ON t.visit_id = v.id JOIN patient_files f ON f.id = v.file_id WHERE f.owner_id = $1 AND f.member_id IS NULL AND v.day < current_date ORDER BY v.id, t.id LIMIT 1`, [user.id])
  const { rows: [who] } = await pool.query(`SELECT (SELECT id FROM users WHERE email = 'imaging@demo.test') AS reporter, (SELECT id FROM users WHERE email = 'doctor@demo.test') AS doctor`)
  if (!v || !who.reporter) return
  const [question, findings, conclusion] = REPORTS.chest[0]
  const { rows: [o] } = await pool.query(`INSERT INTO scan_orders (visit_id, ticket_id, by_id, at, scan, question, status, findings, conclusion, done_by, done_at, read_by, read_at) VALUES ($1, $2, $3, $4, 'xray-chest', $5, 'done', $6, $7, $8, $4, $3, $4) RETURNING id`,
    [v.id, v.ticket, who.doctor, v.at ?? new Date(), question, findings, conclusion, who.reporter])
  await pool.query(`INSERT INTO scan_images (order_id, type, bytes, sample, by_id) VALUES ($1, 'image/jpeg', $2, true, $3)`, [o.id, await sample('xray-chest'), who.reporter])
}
/** Ward work a visitor asked for is done after a few minutes: packs sent, tests and scans reported. */
export async function wardOrdersStep(actor: User): Promise<boolean> {
  const one = async (sql: string) => (await pool.query(sql)).rows[0]
  const packs = await one(`SELECT x.id FROM ward_supplies x WHERE x.status = 'asked' AND x.asked_at < now() - interval '4 minutes' ORDER BY x.id LIMIT 1`)
  if (packs) return sendToWard(actor, packs.id, { packs: 1, note: '' }).then(() => true)
  const test = await one(`SELECT id, test, visit_id FROM lab_orders WHERE stay_id IS NOT NULL AND status = 'ordered' AND at < now() - interval '4 minutes' LIMIT 1`)
  if (test) return tx(async (db) => {
    const values = Object.fromEntries(TESTS[test.test].lines.map((l) => [l.name, 'options' in l ? l.usual : ((l.low + l.high) / 2).toFixed(l.high < 20 ? 1 : 0)]))
    await db.query(`UPDATE lab_orders SET status = 'done', results = $2, done_by = $3, done_at = now() WHERE id = $1 AND status = 'ordered'`, [test.id, JSON.stringify(readResults(test.test, values)), actor.id])
    await chargeVisit(db, test.visit_id)
    return true
  })
  const scan = await one(`SELECT id, scan, question, visit_id FROM scan_orders WHERE stay_id IS NOT NULL AND status = 'ordered' AND at < now() - interval '4 minutes' LIMIT 1`)
  if (scan) return report(actor, scan).then(() => true)
  return false
}
