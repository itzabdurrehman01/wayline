// Operating theatres. The database refuses two operations that need the same
// room, surgeon, machine or patient at once; the checks here only explain why.
import { z } from 'zod'
import type { User } from './auth.ts'
import { chargeVisit } from './billing.ts'
import { pool, tx, type Db } from './db.ts'
import { HttpError } from './errors.ts'
import { NUMBER } from './files.ts'
import { day, id, time } from './validate.ts'

/** Minutes to clean a theatre and its equipment after each operation. */
export const TURNAROUND = 30
export const operationBody = z.object({
  stayId: id, what: z.string().trim().min(3, 'Enter the operation.').max(160), theatreId: id, surgeonId: id,
  equipmentIds: z.array(id).max(20).default([]), day, time, minutes: z.number().int().min(15, 'Allow at least 15 minutes.').max(720, 'Allow at most 12 hours.'),
})
const SURGEONS = `SELECT DISTINCT u.id, u.name FROM users u JOIN staff_queues s ON s.user_id = u.id JOIN queues q ON q.id = s.queue_id JOIN departments d ON d.id = q.department_id WHERE u.role = 'staff' AND u.active AND d.kind = 'clinic' AND q.archived_at IS NULL`

export async function theatreDay(user: User, on: string) {
  const { rows: operations } = await pool.query(
    `SELECT o.id, o.what, o.status, o.theatre_id AS "theatreId", o.starts_at AS "startsAt", o.ends_at AS "endsAt", to_char(o.starts_at, 'HH24:MI') AS "from", to_char(o.ends_at, 'HH24:MI') AS "to", f.name, ${NUMBER} AS number,
            (SELECT name FROM users WHERE id = o.surgeon_id) AS surgeon, $2 IN (o.surgeon_id, s.doctor_id) AS mine, o.starts_at <= now() AS started,
            ARRAY(SELECT h.name FROM theatre_claims c JOIN theatre_things h ON h.id = c.ref WHERE c.operation_id = o.id AND c.kind = 2 ORDER BY h.id) AS equipment,
            ARRAY(SELECT e.name FROM theatre_claims c JOIN equipment e ON e.thing_id = c.ref AND NOT e.working AND e.archived_at IS NULL WHERE c.operation_id = o.id AND c.kind IN (1, 2) AND o.status = 'booked') AS broken
     FROM operations o JOIN stays s ON s.id = o.stay_id JOIN patient_files f ON f.id = s.file_id WHERE o.starts_at::date = $1 AND o.status <> 'cancelled' ORDER BY o.starts_at`, [on, user.id])
  const { rows: things } = await pool.query('SELECT id, kind, name, EXISTS (SELECT 1 FROM equipment e WHERE e.thing_id = t.id AND NOT e.working AND e.archived_at IS NULL) AS broken FROM theatre_things t WHERE archived_at IS NULL ORDER BY id')
  const { rows: surgeons } = await pool.query(`${SURGEONS} ORDER BY 2`)
  const { rows: patients } = await pool.query(`SELECT s.id, f.name, ${NUMBER} AS number FROM stays s JOIN patient_files f ON f.id = s.file_id WHERE s.doctor_id = $1 AND s.status IN ('waiting', 'in') ORDER BY f.name`, [user.id])
  return { operations, theatres: things.filter((t) => t.kind === 'theatre'), equipment: things.filter((t) => t.kind === 'equipment'), surgeons, patients, turnaround: TURNAROUND }
}

// Two bookings checking each other's claims at the same moment can deadlock. Changes to the
// plan are rare and quick, so they take turns.
const oneAtATime = (db: Db) => db.query(`SELECT pg_advisory_xact_lock(hashtext('theatre plan'))`)

export const bookOperation = (user: User, o: z.infer<typeof operationBody>): Promise<number> => tx(async (db) => {
  const { rows: [s] } = await db.query(`SELECT s.doctor_id, s.status, f.name FROM stays s JOIN patient_files f ON f.id = s.file_id WHERE s.id = $1 FOR UPDATE OF s`, [o.stayId])
  if (!s || !['waiting', 'in'].includes(s.status)) throw new HttpError(409, 'Admit the patient first.')
  if (s.doctor_id !== user.id) throw new HttpError(403, 'Only the doctor responsible for this patient can book their operation.')
  if (!(await db.query(`SELECT 1 FROM (${SURGEONS}) x WHERE id = $1`, [o.surgeonId])).rowCount) throw new HttpError(400, 'Choose a surgeon from the list.')
  await oneAtATime(db)
  const equipment = [...new Set(o.equipmentIds)]
  const { rows: things } = await db.query('SELECT id, kind FROM theatre_things WHERE id = ANY($1) AND archived_at IS NULL FOR SHARE', [[o.theatreId, ...equipment]])
  if (!things.some((t) => t.id === o.theatreId && t.kind === 'theatre') || equipment.some((e) => !things.some((t) => t.id === e && t.kind === 'equipment'))) throw new HttpError(400, 'That theatre or equipment is no longer available.')
  const { rows: [w] } = await db.query(
    `SELECT x.starts, x.starts + make_interval(mins => $3) AS ends, x.starts < now() - interval '5 minutes' AS past, x.starts > now() + interval '1 year' AS far FROM (SELECT ($1::date + $2::time)::timestamptz AS starts) x`, [o.day, o.time, o.minutes])
  if (w.past || w.far) throw new HttpError(400, w.past ? 'Choose a time that hasn’t passed.' : 'Choose a day within the next year.')
  // A repair may be finished by another day, so only today's bookings are refused. Later ones are marked on the plan.
  const { rows: [out] } = await db.query('SELECT name, problem FROM equipment WHERE thing_id = ANY($1) AND NOT working AND archived_at IS NULL AND $2::date = current_date LIMIT 1', [[o.theatreId, ...equipment], o.day])
  if (out) throw new HttpError(409, `${out.name} is out of order: ${out.problem}`)
  const cleaned = new Date(w.ends.getTime() + TURNAROUND * 60_000)
  const claims: [kind: number, ref: number, until: Date][] = [[1, o.theatreId, cleaned], ...equipment.map((e): [number, number, Date] => [2, e, cleaned]), [3, o.surgeonId, w.ends], [4, o.stayId, w.ends]]
  for (const [kind, ref, until] of claims) {
    const { rows: [clash] } = await db.query(
      `SELECT to_char(lower(c.during), 'HH24:MI') AS from, to_char(upper(c.during), 'HH24:MI') AS until, CASE WHEN $1 IN (1, 2) THEN (SELECT name FROM theatre_things WHERE id = $2) WHEN $1 = 3 THEN (SELECT name FROM users WHERE id = $2) END AS name
       FROM theatre_claims c WHERE c.kind = $1 AND c.ref = $2 AND c.during && tstzrange($3, $4) ORDER BY c.during LIMIT 1`, [kind, ref, w.starts, until])
    if (clash) throw new HttpError(409, `${clash.name ?? s.name} isn’t free. ${kind === 4 ? 'They already have an operation' : 'It’s in use'.replace('It’s', kind === 3 ? 'They’re' : 'It’s')} from ${clash.from} to ${clash.until}${kind < 3 ? ', including cleaning' : ''}.`)
  }
  const { rows: [made] } = await db.query('INSERT INTO operations (stay_id, what, theatre_id, surgeon_id, starts_at, ends_at, by_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id', [o.stayId, o.what, o.theatreId, o.surgeonId, w.starts, w.ends, user.id])
  for (const [kind, ref, until] of claims) await db.query('INSERT INTO theatre_claims VALUES ($1, $2, $3, tstzrange($4, $5))', [made.id, kind, ref, w.starts, until])
  return made.id
})

/** Finishing early gives back the rest of the time, after cleaning. */
export const endOperation = (user: User, operationId: number, done: boolean): Promise<number> => tx(async (db) => {
  const { rows: [found] } = await db.query('SELECT stay_id FROM operations WHERE id = $1', [operationId])
  if (!found) throw new HttpError(404, 'That operation doesn’t exist.')
  const { rows: [s] } = await db.query('SELECT doctor_id, visit_id FROM stays WHERE id = $1 FOR UPDATE', [found.stay_id])
  await oneAtATime(db)
  const { rows: [o] } = await db.query('SELECT *, starts_at > now() AS early FROM operations WHERE id = $1 FOR UPDATE', [operationId])
  if (user.id !== s.doctor_id && user.id !== o.surgeon_id) throw new HttpError(403, 'Only the surgeon or the patient’s doctor can do this.')
  if (o.status !== 'booked') throw new HttpError(409, 'This operation has already been closed.')
  if (done && o.early) throw new HttpError(409, 'This operation hasn’t started yet.')
  await db.query('UPDATE operations SET status = $2 WHERE id = $1', [operationId, done ? 'done' : 'cancelled'])
  if (!done) await db.query('DELETE FROM theatre_claims WHERE operation_id = $1', [operationId])
  else {
    await db.query(`UPDATE theatre_claims SET during = tstzrange(lower(during), least(upper(during), now() + CASE WHEN kind IN (1, 2) THEN make_interval(mins => $2) ELSE interval '0' END)) WHERE operation_id = $1`, [operationId, TURNAROUND])
    await chargeVisit(db, s.visit_id)
  }
  return found.stay_id
})
