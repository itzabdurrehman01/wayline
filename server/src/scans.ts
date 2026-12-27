// X-ray and scans: ordered by a doctor, taken and reported by the imaging department.
import { readFile as readDisk } from 'node:fs/promises'
import { z } from 'zod'
import type { User } from './auth.ts'
import { chargeVisit } from './billing.ts'
import { config } from './config.ts'
import { pool, tx, type Db } from './db.ts'
import { HttpError } from './errors.ts'
import { access, consulting, need, openFile, type Handled } from './records.ts'
import { SCANS } from './tests.ts'
import { wardOrder } from './wards.ts'

const MOST = 8
export const TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export const scanBody = z.object({
  scan: z.string().refine((s) => s in SCANS, 'That scan isn’t on the list.'), question: z.string().trim().min(3, 'Write what you want to know.').max(400),
  urgent: z.boolean().default(false), riskReason: z.string().trim().max(200).default(''),
})
export const reportBody = z.object({ findings: z.string().trim().min(3, 'Write what the pictures show.').max(4000), conclusion: z.string().trim().min(3, 'Write a conclusion.').max(500), attention: z.boolean().default(false), correct: z.boolean().default(false) })

/** Warns before X-rays in pregnancy, until the doctor gives a reason. */
async function order(db: Db, user: User, at: { visit: number; file: number; ticket?: number; stay?: number; name: string }, b: z.infer<typeof scanBody>): Promise<string | null> {
  const { rowCount: expecting } = await db.query(`SELECT 1 FROM pregnancies WHERE file_id = $1 AND status = 'current'`, [at.file])
  if (expecting && SCANS[b.scan].rays && !b.riskReason) return `${at.name} is pregnant, and this scan uses X-rays.`
  const { rowCount } = await db.query('INSERT INTO scan_orders (visit_id, ticket_id, stay_id, by_id, scan, question, urgent, risk_reason) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING',
    [at.visit, at.ticket ?? null, at.stay ?? null, user.id, b.scan, b.question, b.urgent, expecting && SCANS[b.scan].rays ? b.riskReason : null])
  if (!rowCount) throw new HttpError(409, 'This scan has already been ordered.')
  return null
}
export const orderScan = (user: User, ticketId: number, b: z.infer<typeof scanBody>) => tx(async (db) => { const t = await consulting(db, user, ticketId); return { warning: await order(db, user, { ...t, ticket: ticketId }, b), visit: t.visit as number } })
export const orderWardScan = (user: User, stayId: number, b: z.infer<typeof scanBody>) => tx(async (db) => { const s = await wardOrder(db, user, stayId); return { warning: await order(db, user, { visit: s.visit_id, file: s.file_id, stay: stayId, name: s.name }, b), visit: s.visit_id } })
export const cancelScan = (user: User, scanId: number): Promise<number> => tx(async (db) => {
  const { rows: [o] } = await db.query('SELECT ticket_id, stay_id, visit_id FROM scan_orders WHERE id = $1 FOR UPDATE', [scanId])
  if (!o) throw new HttpError(404, 'That scan no longer exists.')
  if (o.ticket_id) await consulting(db, user, o.ticket_id); else await wardOrder(db, user, o.stay_id)
  const { rowCount } = await db.query(`UPDATE scan_orders SET status = 'cancelled' WHERE id = $1 AND status = 'ordered' AND NOT EXISTS (SELECT 1 FROM scan_images WHERE order_id = $1)`, [scanId])
  if (!rowCount) throw new HttpError(409, 'It’s already been taken, so it can’t be taken back.')
  return o.visit_id
})

const by = (column: string) => `(SELECT name FROM users u WHERE u.id = ${column})`
const LIST = `SELECT o.id, o.ticket_id AS "ticketId", o.stay_id AS "stayId", o.scan, o.at, o.question, o.urgent, o.risk_reason AS "riskReason", o.status, o.findings, o.conclusion, o.attention, o.done_at AS "doneAt", o.corrected_at IS NOT NULL AS corrected, ${by('o.by_id')} AS doctor, ${by('o.done_by')} AS "reportedBy",
  ARRAY(SELECT i.id FROM scan_images i WHERE i.order_id = o.id ORDER BY i.id) AS images, EXISTS (SELECT 1 FROM scan_images i WHERE i.order_id = o.id AND i.sample) AS sample
  FROM scan_orders o JOIN visits v ON v.id = o.visit_id WHERE v.file_id = $1 AND o.status <> 'cancelled' ORDER BY o.id DESC LIMIT 60`
const named = <T extends { scan: string }>(o: T) => ({ ...o, name: SCANS[o.scan]?.name ?? o.scan })
export async function scansOf(user: User, fileId: number) {
  const scope = await access(pool, user, fileId)
  need(scope, 'clinic', 'imaging')
  await openFile(user, fileId)
  const { rows: [f] } = await pool.query(`SELECT EXISTS (SELECT 1 FROM pregnancies WHERE file_id = $1 AND status = 'current') AS pregnant`, [fileId])
  return { ...f, imaging: scope.has('imaging'), samples: config.demo, scans: (await pool.query(LIST, [fileId])).rows.map(named) }
}
/** A family sees a scan once it has been reported. */
export const myScans = async (fileId: number) => (await pool.query(LIST, [fileId])).rows.map(named).map(({ riskReason, attention, question, ...o }) => o.status === 'done' ? o : { ...o, images: [] })

const fileOf = async (scanId: number) => {
  const { rows: [o] } = await pool.query('SELECT o.scan, o.status, v.file_id AS file FROM scan_orders o JOIN visits v ON v.id = o.visit_id WHERE o.id = $1', [scanId])
  if (!o) throw new HttpError(404, 'That scan no longer exists.')
  return o as { scan: string; status: string; file: number }
}
/** Imaging staff, the treating doctor, or the doctor who ordered it. */
export async function staffImage(user: User, scanId: number, imageId: number) {
  const { file } = await fileOf(scanId)
  if (!(await pool.query('SELECT 1 FROM scan_orders WHERE id = $1 AND by_id = $2', [scanId, user.id])).rowCount) need(await access(pool, user, file), 'clinic', 'imaging')
  return image(scanId, imageId)
}
export async function myImage(fileId: number, scanId: number, imageId: number) {
  const o = await fileOf(scanId)
  if (o.file !== fileId || o.status !== 'done') throw new HttpError(404, 'That scan no longer exists.')
  return image(scanId, imageId)
}
async function image(scanId: number, imageId: number): Promise<{ type: string; bytes: Buffer }> {
  const { rows: [i] } = await pool.query('SELECT type, bytes FROM scan_images WHERE id = $1 AND order_id = $2', [imageId, scanId])
  if (!i) throw new HttpError(404, 'That picture no longer exists.')
  return i
}

/** Goes by what the file really is, not by what it's called. */
export function typeOf(b: Buffer): (typeof TYPES)[number] | null {
  if (b.length < 16) return null
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  return b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null
}
export async function addImage(user: User, scanId: number, bytes: Buffer | null): Promise<number> {
  const o = await fileOf(scanId)
  need(await access(pool, user, o.file), 'imaging')
  // Strangers use the demo, so it accepts only its own drawings.
  if (config.demo && bytes) throw new HttpError(403, 'The public demo doesn’t accept pictures. Add the sample picture instead.')
  if (!config.demo && !bytes) throw new HttpError(400, 'Choose a picture.')
  const data = bytes ?? await sample(o.scan)
  const type = typeOf(data)
  if (!type) throw new HttpError(400, 'Choose a JPEG, PNG or WebP picture.')
  await tx(async (db) => {
    const { rows: [now] } = await db.query('SELECT status, (SELECT count(*) FROM scan_images WHERE order_id = o.id) AS n FROM scan_orders o WHERE id = $1 FOR UPDATE', [scanId])
    if (now.status !== 'ordered') throw new HttpError(409, 'This scan has already been reported.')
    if (now.n >= MOST) throw new HttpError(409, `A scan can have up to ${MOST} pictures.`)
    await db.query('INSERT INTO scan_images (order_id, type, bytes, sample, by_id) VALUES ($1, $2, $3, $4, $5)', [scanId, type, data, !bytes, user.id])
  })
  return o.file
}
export const sample = (scan: string) => readDisk(new URL(`../samples/${SCANS[scan].sample}.jpg`, import.meta.url))
export async function removeImage(user: User, scanId: number, imageId: number): Promise<number> {
  const o = await fileOf(scanId)
  need(await access(pool, user, o.file), 'imaging')
  const { rowCount } = await pool.query(`DELETE FROM scan_images i USING scan_orders o WHERE i.id = $2 AND i.order_id = $1 AND o.id = i.order_id AND o.status = 'ordered'`, [scanId, imageId])
  if (!rowCount) throw new HttpError(409, 'This scan has already been reported.')
  return o.file
}
export async function reportScan(user: User, scanId: number, b: z.infer<typeof reportBody>): Promise<Handled> {
  const o = await fileOf(scanId)
  need(await access(pool, user, o.file), 'imaging')
  return tx(async (db) => {
    const { rows: [done] } = await db.query(
      `UPDATE scan_orders SET before = CASE WHEN status = 'done' THEN before || jsonb_build_array(jsonb_build_object('findings', findings, 'conclusion', conclusion, 'by', done_by, 'at', coalesce(corrected_at, done_at))) ELSE before END,
         corrected_at = CASE WHEN status = 'done' THEN now() END, done_at = coalesce(done_at, now()), read_by = NULL, read_at = NULL, status = 'done', findings = $2, conclusion = $3, attention = $4, done_by = $5
       WHERE id = $1 AND status = $6 RETURNING visit_id AS visit, (SELECT v.patient_id FROM visits v WHERE v.id = visit_id) AS owner, (SELECT m.name FROM visits v JOIN members m ON m.id = v.member_id WHERE v.id = visit_id) AS person`,
      [scanId, b.findings, b.conclusion, b.attention, user.id, b.correct ? 'done' : 'ordered'])
    if (!done) throw new HttpError(409, 'Someone has already saved this report. The file is now up to date.')
    await chargeVisit(db, done.visit)
    return done
  })
}
export async function readScan(user: User, scanId: number) {
  const { rows: [o] } = await pool.query(`SELECT o.id, o.findings, o.conclusion, v.file_id AS file, ARRAY(SELECT i.id FROM scan_images i WHERE i.order_id = o.id ORDER BY i.id) AS images FROM scan_orders o JOIN visits v ON v.id = o.visit_id WHERE o.id = $1 AND o.by_id = $2 AND o.status = 'done'`, [scanId, user.id])
  if (!o) throw new HttpError(404, 'That report isn’t from a scan you ordered.')
  await openFile(user, o.file)
  return o
}
export async function markScanRead(user: User, scanId: number) {
  const { rowCount } = await pool.query(`UPDATE scan_orders SET read_by = $2, read_at = now() WHERE id = $1 AND by_id = $2 AND status = 'done' AND read_at IS NULL`, [scanId, user.id])
  if (!rowCount) throw new HttpError(409, 'You’ve already read this report.')
}
