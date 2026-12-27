// Letters to another hospital. The link opens the letter without a login, so it is long, secret, short-lived, and can be stopped.
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { User } from './auth.ts'
import { config } from './config.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'
import { NUMBER } from './files.ts'
import { hospitalInfo } from './hospital.ts'
import { access, need } from './records.ts'
import { SCANS, TESTS } from './tests.ts'

const DAYS = 30
export const referralBody = z.object({
  hospital: z.string().trim().min(2, 'Enter the hospital.').max(120), department: z.string().trim().min(2, 'Enter the department or doctor.').max(120),
  urgency: z.enum(['now', 'week', 'routine']), reason: z.string().trim().min(5, 'Write why you’re sending them.').max(1500),
})
export const replyBody = z.object({ name: z.string().trim().min(2, 'Enter your name.').max(100), reply: z.string().trim().min(3, 'Write a reply.').max(1500) })
const hash = (code: string) => createHash('sha256').update(code).digest('hex')
const link = (code: string) => `${config.publicUrl}/referral/${code}`

/** What the other hospital needs, taken from the file as it is now. */
export async function summarise(fileId: number) {
  const all = async (sql: string) => (await pool.query(sql, [fileId])).rows
  const [[patient], notes, medicines, tests, scans, visits, [vitals]] = await Promise.all([
    all(`SELECT f.name, ${NUMBER} AS number, f.born, f.sex, f.blood_group AS "bloodGroup", f.phone FROM patient_files f WHERE f.id = $1`),
    all(`SELECT kind, name, detail FROM health_notes WHERE file_id = $1 AND removed_at IS NULL ORDER BY id`),
    all(`SELECT DISTINCT ON (lower(p.medicine)) p.medicine, p.dose, p.how_often AS "howOften", v.day FROM prescriptions p JOIN visits v ON v.id = p.visit_id WHERE v.file_id = $1 AND p.status IN ('given', 'ordered') AND v.day > current_date - 120 ORDER BY lower(p.medicine), v.day DESC`),
    all(`SELECT o.test, o.results, o.note, o.done_at::date AS day FROM lab_orders o JOIN visits v ON v.id = o.visit_id WHERE v.file_id = $1 AND o.status = 'done' AND o.done_at > now() - interval '180 days' ORDER BY o.done_at DESC LIMIT 12`),
    all(`SELECT o.scan, o.conclusion, o.done_at::date AS day FROM scan_orders o JOIN visits v ON v.id = o.visit_id WHERE v.file_id = $1 AND o.status = 'done' AND o.done_at > now() - interval '1 year' ORDER BY o.done_at DESC LIMIT 8`),
    all(`SELECT v.day, c.complaint, c.diagnosis FROM consultations c JOIN visits v ON v.id = c.visit_id WHERE v.file_id = $1 AND c.diagnosis <> '' ORDER BY v.day DESC, c.ticket_id DESC LIMIT 6`),
    all(`SELECT r.at, r.temperature, r.systolic, r.diastolic, r.pulse, r.oxygen, r.weight FROM vitals r JOIN visits v ON v.id = r.visit_id WHERE v.file_id = $1 ORDER BY r.id DESC LIMIT 1`),
  ])
  return { patient, notes, medicines, visits, vitals: vitals ?? null, tests: tests.map((t) => ({ ...t, test: TESTS[t.test]?.name ?? t.test })), scans: scans.map((s) => ({ ...s, scan: SCANS[s.scan]?.name ?? s.scan })) }
}
const LIST = `SELECT r.id, r.at, r.hospital, r.department, r.urgency, r.reason, r.opened_at AS "openedAt", r.open_until AS "openUntil", r.reply, r.replied_by AS "repliedBy", r.replied_at AS "repliedAt", r.stopped_at IS NOT NULL AS stopped, r.open_until < now() AS expired, u.name AS doctor FROM referrals r JOIN users u ON u.id = r.by_id`

export async function refer(user: User, fileId: number, b: z.infer<typeof referralBody>): Promise<{ link: string }> {
  need(await access(pool, user, fileId), 'clinic')
  const { rows: [v] } = await pool.query(`SELECT v.id FROM visits v LEFT JOIN stays s ON s.visit_id = v.id AND s.status IN ('waiting', 'in') WHERE v.file_id = $1 ORDER BY s.id IS NULL, v.id DESC LIMIT 1`, [fileId])
  if (!v) throw new HttpError(409, 'A letter belongs to a visit. Ask reception to add one for this patient first.')
  const code = randomBytes(24).toString('base64url')
  await pool.query(`INSERT INTO referrals (file_id, visit_id, by_id, hospital, department, urgency, reason, summary, code_hash, open_until) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + make_interval(days => $10))`,
    [fileId, v.id, user.id, b.hospital, b.department, b.urgency, b.reason, JSON.stringify(await summarise(fileId)), hash(code), DAYS])
  return { link: link(code) }
}
export async function referralsOf(user: User, fileId: number) {
  need(await access(pool, user, fileId), 'clinic', 'nurse')
  const { rows: known } = await pool.query('SELECT hospital, max(at) FROM referrals GROUP BY hospital ORDER BY 2 DESC LIMIT 20')
  return { list: (await pool.query(`${LIST} WHERE r.file_id = $1 ORDER BY r.id DESC`, [fileId])).rows, hospitals: known.map((k) => k.hospital as string) }
}
export const myReferrals = async (fileId: number) => (await pool.query(`${LIST} WHERE r.file_id = $1 ORDER BY r.id DESC`, [fileId])).rows

/** A new link replaces the old one, which stops working. The letter itself doesn't change. */
export async function newLink(allowed: () => Promise<unknown>, id: number): Promise<{ link: string }> {
  await allowed()
  const code = randomBytes(24).toString('base64url')
  const { rowCount } = await pool.query('UPDATE referrals SET code_hash = $2, open_until = now() + make_interval(days => $3), stopped_at = NULL WHERE id = $1', [id, hash(code), DAYS])
  if (!rowCount) throw new HttpError(404, 'That letter no longer exists.')
  return { link: link(code) }
}
export async function stopLink(allowed: () => Promise<unknown>, id: number) { await allowed(); await pool.query('UPDATE referrals SET stopped_at = coalesce(stopped_at, now()) WHERE id = $1', [id]) }
export async function staffLetter(user: User, id: number) {
  const { rows: [r] } = await pool.query('SELECT file_id FROM referrals WHERE id = $1', [id])
  if (!r) throw new HttpError(404, 'That letter no longer exists.')
  need(await access(pool, user, r.file_id), 'clinic', 'nurse')
}
export async function ownLetter(fileId: number, id: number) {
  if (!(await pool.query('SELECT 1 FROM referrals WHERE id = $1 AND file_id = $2', [id, fileId])).rowCount) throw new HttpError(404, 'That letter no longer exists.')
}

// The same answer for a wrong, old and stopped link, so nobody learns which letters exist.
const GONE = 'This link has expired or was stopped. Ask the hospital that sent it for a new one.'
const LETTER = `SELECT r.*, u.name AS doctor FROM referrals r JOIN users u ON u.id = r.by_id`
const shown = async (r: any) => ({ id: r.id, at: r.at, hospital: r.hospital, department: r.department, urgency: r.urgency, reason: r.reason, doctor: r.doctor, openUntil: r.open_until, reply: r.reply, repliedBy: r.replied_by, repliedAt: r.replied_at, ...r.summary, from: await hospitalInfo() })
export async function readLetter(code: string) {
  const { rows: [r] } = await pool.query(`${LETTER} WHERE r.code_hash = $1 AND r.stopped_at IS NULL AND r.open_until > now()`, [hash(code)])
  if (!r) throw new HttpError(404, GONE)
  await pool.query('UPDATE referrals SET opened_at = coalesce(opened_at, now()) WHERE id = $1', [r.id])
  return shown(r)
}
export async function printLetter(id: number) { return shown((await pool.query(`${LETTER} WHERE r.id = $1`, [id])).rows[0]) }
export const replyTo = (code: string, b: z.infer<typeof replyBody>): Promise<{ owner: number | null; file: number }> => tx(async (db) => {
  const { rows: [r] } = await db.query('SELECT r.id, r.reply, r.file_id, f.owner_id FROM referrals r JOIN patient_files f ON f.id = r.file_id WHERE r.code_hash = $1 AND r.stopped_at IS NULL AND r.open_until > now() FOR UPDATE OF r', [hash(code)])
  if (!r) throw new HttpError(404, GONE)
  if (r.reply) throw new HttpError(409, 'This letter has already been answered.')
  await db.query('UPDATE referrals SET reply = $2, replied_by = $3, replied_at = now() WHERE id = $1', [r.id, b.reply, b.name])
  return { owner: r.owner_id, file: r.file_id }
})
