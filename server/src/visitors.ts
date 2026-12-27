// Visitor passes, given at reception. Reception sees who is on which ward, and nothing about why.
import { z } from 'zod'
import type { User } from './auth.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'
import { id, name } from './validate.ts'

export const passBody = z.object({ stayId: id, name, reason: z.string().trim().max(200).default('') })
const LIVE = 'p.back_at IS NULL AND p.until > now()'
const PASS = `SELECT p.id, 'V-' || lpad(p.id::text, 4, '0') AS number, p.name, p.reason, p.at, p.until, p.until <= now() AS over, f.name AS patient, w.name AS ward, w.location, b.name AS bed
  FROM visitor_passes p JOIN stays s ON s.id = p.stay_id JOIN patient_files f ON f.id = s.file_id LEFT JOIN bed_uses u ON u.stay_id = s.id AND u.to_at IS NULL LEFT JOIN beds b ON b.id = u.bed_id LEFT JOIN wards w ON w.id = b.ward_id`

export async function visitorDesk() {
  const { rows: patients } = await pool.query(
    `SELECT s.id, f.name, w.name AS ward, b.name AS bed, to_char(w.visit_from, 'HH24:MI') AS "visitFrom", to_char(w.visit_to, 'HH24:MI') AS "visitTo", localtime BETWEEN w.visit_from AND w.visit_to AS open, w.visitors AS most,
            (SELECT count(*) FROM visitor_passes p WHERE p.stay_id = s.id AND ${LIVE}) AS here
     FROM stays s JOIN patient_files f ON f.id = s.file_id JOIN bed_uses u ON u.stay_id = s.id AND u.to_at IS NULL JOIN beds b ON b.id = u.bed_id JOIN wards w ON w.id = b.ward_id WHERE s.status = 'in' ORDER BY f.name`)
  // Someone whose time is up may still be on the ward, so they stay on the list until their pass is back.
  const { rows: passes } = await pool.query(`${PASS} WHERE p.back_at IS NULL AND p.at::date = current_date ORDER BY over DESC, p.id DESC`)
  return { patients, passes }
}

export const givePass = (user: User, b: z.infer<typeof passBody>) => tx(async (db) => {
  // Locked, so two desks can't both give the last place.
  const { rows: [s] } = await db.query(`SELECT s.status, f.name FROM stays s JOIN patient_files f ON f.id = s.file_id WHERE s.id = $1 FOR UPDATE OF s`, [b.stayId])
  if (s?.status !== 'in') throw new HttpError(409, 'That patient isn’t on a ward now.')
  const { rows: [w] } = await db.query(
    `SELECT w.name, w.visitors, to_char(w.visit_from, 'HH24:MI') AS from, to_char(w.visit_to, 'HH24:MI') AS to, localtime BETWEEN w.visit_from AND w.visit_to AS open, (SELECT count(*) FROM visitor_passes p WHERE p.stay_id = $1 AND ${LIVE}) AS here,
            CASE WHEN localtime BETWEEN w.visit_from AND w.visit_to THEN (current_date + w.visit_to)::timestamptz ELSE now() + interval '1 hour' END AS until
     FROM bed_uses u JOIN beds b ON b.id = u.bed_id JOIN wards w ON w.id = b.ward_id WHERE u.stay_id = $1 AND u.to_at IS NULL`, [b.stayId])
  if (!w.open && !b.reason) throw new HttpError(409, `${w.name} is open to visitors from ${w.from} to ${w.to}. Give a reason to allow a visit now.`)
  if (w.here >= w.visitors) throw new HttpError(409, `${s.name} already has ${w.here} ${w.here === 1 ? 'visitor' : 'visitors'}, the most this ward allows. Someone must come back first.`)
  const { rows: [p] } = await db.query('INSERT INTO visitor_passes (stay_id, name, reason, by_id, until) VALUES ($1, $2, $3, $4, $5) RETURNING id', [b.stayId, b.name, w.open ? '' : b.reason, user.id, w.until])
  return (await db.query(`${PASS} WHERE p.id = $1`, [p.id])).rows[0]
})
export async function returnPass(passId: number) {
  const { rowCount } = await pool.query('UPDATE visitor_passes SET back_at = now() WHERE id = $1 AND back_at IS NULL', [passId])
  if (!rowCount) throw new HttpError(409, 'That pass has already come back.')
}
