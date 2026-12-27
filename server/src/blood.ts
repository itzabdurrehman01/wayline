// The blood bank, for red cells. A bag is kept for one patient only, and the group
// used is the one the laboratory has just tested, never the one in the file.
import { z } from 'zod'
import type { User } from './auth.ts'
import { pool, tx, type Db } from './db.ts'
import { HttpError } from './errors.ts'
import { NUMBER } from './files.ts'
import { day } from './validate.ts'

export const GROUPS = ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'] as const
type Group = (typeof GROUPS)[number]
/** Fewer free bags of one group than this is low. */
export const LOW = 3
export const bagBody = z.object({ number: z.string().trim().toUpperCase().min(3, 'Enter the number on the bag.').max(30), group: z.enum(GROUPS), expires: day })
export const askBody = z.object({ bags: z.number().int().min(1, 'Ask for at least 1 bag.').max(10, 'Ask for at most 10 bags at a time.'), urgent: z.boolean().default(false), reason: z.string().trim().min(3, 'Give a reason.').max(200) })
export const keepBody = z.object({ group: z.enum(GROUPS).nullable(), sure: z.boolean().default(false) })

/** Red cells this patient can be given, their own group first so rarer bags are saved. Untested patients get O negative only. */
export function donors(patient: Group | null): Group[] {
  if (!patient) return ['O-']
  const letters = patient.slice(0, -1), positive = patient.endsWith('+')
  const fits = GROUPS.filter((g) => [...g.slice(0, -1).replace('O', '')].every((l) => letters.includes(l)) && (positive || g.endsWith('-')))
  const far = (g: Group) => (g.slice(0, -1) === letters ? 0 : 2 + Number(g.startsWith('O'))) + Number(g.endsWith('+') !== positive)
  return fits.sort((a, b) => far(a) - far(b))
}

const REQUEST = `SELECT r.id, r.bags, r.urgent, r.reason, r.status, r.tested_group AS "testedGroup", r.at, r.ready_at AS "readyAt", u.name AS by, r.by_id = $1 AS mine,
  ARRAY(SELECT b.number || ' (' || b.blood_group || ')' FROM blood_bags b WHERE b.request_id = r.id ORDER BY b.id) AS numbers`
export async function levels() {
  const { rows } = await pool.query(`SELECT blood_group AS "group", count(*) AS free, count(*) FILTER (WHERE expires <= current_date + 3) AS soon FROM blood_bags WHERE state = 'free' AND expires >= current_date GROUP BY 1`)
  return GROUPS.map((group) => { const r = rows.find((x) => x.group === group); return { group, free: r?.free ?? 0, soon: r?.soon ?? 0, low: (r?.free ?? 0) < LOW } })
}
export async function bank(user: User) {
  const { rows: requests } = await pool.query(
    `${REQUEST}, f.name, ${NUMBER} AS number, f.blood_group AS "fileGroup", (SELECT w.name || ', ' || b.name FROM stays s JOIN bed_uses x ON x.stay_id = s.id AND x.to_at IS NULL JOIN beds b ON b.id = x.bed_id JOIN wards w ON w.id = b.ward_id WHERE s.file_id = f.id AND s.status = 'in') AS place
     FROM blood_requests r JOIN patient_files f ON f.id = r.file_id JOIN users u ON u.id = r.by_id WHERE r.status IN ('asked', 'ready') ORDER BY r.urgent DESC, r.id`, [user.id])
  const { rows: bags } = await pool.query(
    `SELECT b.id, b.number, b.blood_group AS "group", b.expires, b.state, b.expires < current_date AS expired, b.expires <= current_date + 3 AS soon FROM blood_bags b WHERE b.state IN ('free', 'kept') ORDER BY b.expires, b.id LIMIT 400`)
  return { levels: await levels(), requests, bags }
}
/** For the doctors and nurses treating this patient. */
export async function patientBlood(user: User, fileId: number) {
  const { rows } = await pool.query(`${REQUEST} FROM blood_requests r JOIN users u ON u.id = r.by_id WHERE r.file_id = $2 AND r.status <> 'cancelled' ORDER BY r.id DESC LIMIT 10`, [user.id, fileId])
  return { requests: rows, levels: await levels() }
}

export async function addBag(user: User, b: z.infer<typeof bagBody>) {
  if ((await pool.query('SELECT $1::date < current_date AS old', [b.expires])).rows[0].old) throw new HttpError(400, 'This bag has expired.')
  await pool.query('INSERT INTO blood_bags (number, blood_group, expires, by_id) VALUES ($1, $2, $3, $4)', [b.number, b.group, b.expires, user.id])
}
export async function throwBag(bagId: number) {
  const { rowCount } = await pool.query(`UPDATE blood_bags SET state = 'thrown' WHERE id = $1 AND state = 'free'`, [bagId])
  if (!rowCount) throw new HttpError(409, 'This bag is kept for a patient, or already gone.')
}
export async function askForBlood(user: User, fileId: number, a: z.infer<typeof askBody>) {
  await pool.query('INSERT INTO blood_requests (file_id, bags, urgent, reason, by_id) VALUES ($1, $2, $3, $4, $5)', [fileId, a.bags, a.urgent, a.reason, user.id])
}

// Choosing bags is rare and quick, so two people take turns and never pick the same one.
const oneAtATime = (db: Db) => db.query(`SELECT pg_advisory_xact_lock(hashtext('blood bank'))`)
const lockRequest = async (db: Db, requestId: number, ...allowed: string[]) => {
  await oneAtATime(db)
  const { rows: [r] } = await db.query('SELECT r.*, f.name, f.blood_group AS file_group FROM blood_requests r JOIN patient_files f ON f.id = r.file_id WHERE r.id = $1 FOR UPDATE OF r', [requestId])
  if (!r) throw new HttpError(404, 'That request doesn’t exist.')
  if (!allowed.includes(r.status)) throw new HttpError(409, r.status === 'ready' ? 'Bags are already kept for this patient.' : r.status === 'asked' ? 'No bags are kept for this patient yet.' : 'This request is already finished.')
  return r
}
/** Keeps the best bags for one request. Returns a warning when the test and the file disagree. */
export const keepBags = (user: User, requestId: number, k: z.infer<typeof keepBody>): Promise<string | null> => tx(async (db) => {
  const r = await lockRequest(db, requestId, 'asked')
  if (!k.group && !r.urgent) throw new HttpError(409, 'Test the patient’s blood group first. Only an urgent request can go without.')
  if (k.group && r.file_group && k.group !== r.file_group && !k.sure) return `${r.name}’s file says ${r.file_group}, but you tested ${k.group}. Test a second sample before you go on.`
  const fits = donors(k.group)
  const { rows: bags } = await db.query(
    `SELECT id FROM blood_bags WHERE state = 'free' AND expires >= current_date AND blood_group = ANY($1::text[]) ORDER BY array_position($1::text[], blood_group), expires, id LIMIT $2 FOR UPDATE`, [fits, r.bags])
  if (bags.length < r.bags) throw new HttpError(409, `Only ${bags.length} matching ${bags.length === 1 ? 'bag is' : 'bags are'} free, and ${r.bags} ${r.bags === 1 ? 'is' : 'are'} needed. ${k.group ? `They can have ${fits.join(', ')}.` : 'Without a test, only O- is safe.'}`)
  await db.query(`UPDATE blood_bags SET state = 'kept', request_id = $2 WHERE id = ANY($1)`, [bags.map((b) => b.id), requestId])
  await db.query(`UPDATE blood_requests SET status = 'ready', tested_group = $2, ready_by = $3, ready_at = now() WHERE id = $1`, [requestId, k.group, user.id])
  return null
})
export const handOver = (user: User, requestId: number) => tx(async (db) => {
  await lockRequest(db, requestId, 'ready')
  if ((await db.query('SELECT 1 FROM blood_bags WHERE request_id = $1 AND expires < current_date', [requestId])).rowCount) throw new HttpError(409, 'One of these bags has expired. Put them back and choose again.')
  await db.query(`UPDATE blood_bags SET state = 'given' WHERE request_id = $1`, [requestId])
  await db.query(`UPDATE blood_requests SET status = 'given', ended_by = $2, ended_at = now() WHERE id = $1`, [requestId, user.id])
})
/** Frees the kept bags. `again` keeps the request, so other bags can be chosen. */
export const releaseBags = (user: User, requestId: number, again: boolean, lab: boolean) => tx(async (db) => {
  const r = await lockRequest(db, requestId, ...(again ? ['ready'] : ['asked', 'ready']))
  if (!lab && r.by_id !== user.id) throw new HttpError(403, 'Only the doctor who asked, or the laboratory, can cancel this.')
  await db.query(`UPDATE blood_bags SET state = 'free', request_id = NULL WHERE request_id = $1`, [requestId])
  await (again ? db.query(`UPDATE blood_requests SET status = 'asked', tested_group = NULL, ready_by = NULL, ready_at = NULL WHERE id = $1`, [requestId])
    : db.query(`UPDATE blood_requests SET status = 'cancelled', ended_by = $2, ended_at = now() WHERE id = $1`, [requestId, user.id]))
})
