// Appointments share one line with walk-ins. Someone who booked and came on
// time goes next once their time arrives. Bookings are spaced out, one for each
// slot, so walk-ins keep moving between them.
import type { User } from './auth.ts'
import { pool, tx, type Db } from './db.ts'
import { HttpError } from './errors.ts'
import { fileFor, returning } from './files.ts'
import { insertTicket, lockQueue, log, type Change, type Contact } from './queue.ts'

/** Minutes after the booked time before the slot is given up. */
export const GRACE = 15
const DAYS_AHEAD = 14, MOST_BOOKINGS = 3

const DUE = `(a.day + a.at + make_interval(mins => a.late_minutes))`
const LAPSED = `${DUE} + interval '${GRACE} minutes' < localtimestamp`
const VIEW = `
  SELECT a.id, a.queue_id AS "queueId", a.by_video AS "byVideo", a.day, to_char(a.at, 'HH24:MI') AS time, a.late_minutes AS "lateMinutes", ${LAPSED} AS lapsed,
         a.day = current_date AS today, q.name AS queue, q.detail, d.name AS department, d.location, d.color, a.wants_earlier AS "wantsEarlier"
  FROM appointments a JOIN queues q ON q.id = a.queue_id JOIN departments d ON d.id = q.department_id`

// Every free time in the next two weeks. Expects a queue as q.
export const FREE = `
  SELECT s::date AS day, to_char(s, 'HH24:MI') AS time
  FROM generate_series(0, ${DAYS_AHEAD - 1}) n, LATERAL day_hours(q.id, current_date + n) h,
       LATERAL generate_series(current_date + n + q.book_from, current_date + n + q.book_to - make_interval(mins => q.slot_minutes), make_interval(mins => q.slot_minutes)) s
  WHERE h.working AND (h.opens IS NULL OR (s::time >= h.opens AND s::time < h.closes))
    AND s > localtimestamp + interval '15 minutes' AND (n > 0 OR q.status = 'open') AND covered(q.id, s::timestamptz)
    AND NOT EXISTS (SELECT 1 FROM appointments b WHERE b.queue_id = q.id AND b.day = s::date AND b.at = s::time AND b.status <> 'cancelled')`

export async function freeSlots(queueId: number) {
  const { rows } = await pool.query(
    `SELECT f.day, array_agg(f.time ORDER BY f.time) AS times FROM queues q, LATERAL (${FREE}) f WHERE q.id = $1 AND q.archived_at IS NULL GROUP BY f.day ORDER BY f.day`, [queueId])
  return rows as { day: string; times: string[] }[]
}

type When = { day: string; time: string }

async function assertFree(db: Db, queueId: number, w: When) {
  const { rowCount } = await db.query(`SELECT 1 FROM queues q, LATERAL (${FREE}) f WHERE q.id = $1 AND f.day = $2 AND f.time = $3`, [queueId, w.day, w.time])
  if (!rowCount) throw new HttpError(409, 'That time isn’t free any more. Choose another.')
}

type Person = { patientId: number | null; memberId?: number | null; fileId?: number; name: string; phone?: string | null; byVideo?: boolean } & Contact
export const book = (actor: User, queueId: number, person: Person, w: When): Promise<Change & { bookingId: number }> => tx(async (db) => {
  await lockQueue(db, queueId)
  await assertFree(db, queueId, w)
  if (person.byVideo && !(await db.query('SELECT 1 FROM queues WHERE id = $1 AND video', [queueId])).rowCount) throw new HttpError(409, 'This doctor doesn’t see patients by video.')
  if (person.patientId) {
    // Locking the person stops two quick requests from passing the limit together.
    await db.query('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [person.patientId])
    const { rows: [{ count }] } = await db.query(`SELECT count(*) FROM appointments WHERE patient_id = $1 AND member_id IS NOT DISTINCT FROM $2 AND status = 'booked' AND day >= current_date`, [person.patientId, person.memberId ?? null])
    if (count >= MOST_BOOKINGS) throw new HttpError(409, `Each person can have ${MOST_BOOKINGS} appointments at a time. Cancel one to book another.`)
  }
  const { rows: [added] } = await db.query('INSERT INTO appointments (queue_id, patient_id, patient_name, phone, day, at, member_id, file_id, language, texts, by_video) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id',
    [queueId, person.patientId, person.name, person.phone ?? null, w.day, w.time, person.memberId ?? null, person.fileId ?? null, person.language ?? 'en', !!person.texts, !!person.byVideo])
  await log(db, actor.id, queueId, null, 'booked', `${w.day} ${w.time}`)
  return { queueIds: [queueId], bookingId: added.id }
})

export type Booking = { texts: boolean; id: number; queue_id: number; patient_id: number | null; member_id: number | null; patient_name: string; day: string; time: string; queue: string }
/** Cancelled patients that no app, email or text reaches, so someone must phone them. */
export async function toPhone(cancelled: Booking[]) {
  const ids = cancelled.filter((b) => !b.patient_id && !b.texts).map((b) => b.id)
  if (!ids.length) return []
  const { rows } = await pool.query(
    `SELECT a.id, a.patient_name AS name, coalesce(a.phone, '') AS phone, a.day, to_char(a.at, 'HH24:MI') AS time, q.name AS queue FROM appointments a JOIN queues q ON q.id = a.queue_id WHERE a.id = ANY($1) ORDER BY a.day, a.at`, [ids])
  return rows
}
export async function getBooking(id: number): Promise<Booking> {
  const { rows: [a] } = await pool.query(
    `SELECT a.id, a.queue_id, a.patient_id, a.member_id, a.patient_name, a.texts, a.day, to_char(a.at, 'HH24:MI') AS time, q.name AS queue
     FROM appointments a JOIN queues q ON q.id = a.queue_id WHERE a.id = $1 AND a.status = 'booked' AND a.day >= current_date`, [id])
  if (!a) throw new HttpError(404, 'That appointment is no longer booked.')
  return a
}

/** Runs one change to a booking that nobody else has cancelled or checked in meanwhile. */
const change = (b: Booking, run: (db: Parameters<Parameters<typeof tx>[0]>[0]) => Promise<{ rowCount: number | null }>): Promise<Change> => tx(async (db) => {
  await lockQueue(db, b.queue_id)
  if (!(await run(db)).rowCount) throw new HttpError(409, 'That appointment has just changed. The list is now up to date.')
  return { queueIds: [b.queue_id] }
})

export const cancel = (actor: User, b: Booking) => change(b, async (db) => {
  await log(db, actor.id, b.queue_id, null, 'booking_cancelled', `${b.day} ${b.time}`)
  return db.query(`UPDATE appointments SET status = 'cancelled' WHERE id = $1 AND status = 'booked'`, [b.id])
})

export const move = (actor: User, b: Booking, w: When) => change(b, async (db) => {
  await assertFree(db, b.queue_id, w)
  await log(db, actor.id, b.queue_id, null, 'booking_moved', `${b.day} ${b.time} to ${w.day} ${w.time}`)
  return db.query(`UPDATE appointments SET day = $2, at = $3, late_minutes = 0, reminded = false, wants_earlier = false WHERE id = $1 AND status = 'booked'`, [b.id, w.day, w.time])
})

export const runLate = (actor: User, b: Booking, minutes: number) => change(b, async (db) => {
  await log(db, actor.id, b.queue_id, null, 'booking_late', `${minutes} min`)
  const saved = await db.query(`UPDATE appointments a SET late_minutes = $2 WHERE id = $1 AND status = 'booked' AND day = current_date AND NOT ${LAPSED}`, [b.id, minutes])
  if (!saved.rowCount) throw new HttpError(409, 'You can say you’re late only on the day, before your time has passed.')
  return saved
})

/** Turns today's booking into a place in line. Too late, and it's an ordinary place at the end. */
export const arrive = (actor: User, id: number, byVideo = false): Promise<Change> => tx(async (db) => {
  const booking = await getBooking(id)
  await lockQueue(db, booking.queue_id)
  const { rows: [a] } = await db.query(
    `UPDATE appointments a SET status = 'arrived' WHERE id = $1 AND status = 'booked' AND day = current_date
     RETURNING patient_id, member_id, file_id, patient_name, phone, language, texts, CASE WHEN NOT ${LAPSED} THEN ${DUE}::timestamptz END AS slot`, [id])
  if (!a) throw new HttpError(409, 'You can check in only on the day of the appointment.')
  const fileId = a.file_id ? (await returning(db, a.file_id)).id : await fileFor(db, { ownerId: a.patient_id, memberId: a.member_id, name: a.patient_name, phone: a.phone })
  const { rows: [visit] } = await db.query('INSERT INTO visits (patient_id, patient_name, phone, member_id, file_id, language, texts) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id', [a.patient_id, a.patient_name, a.phone, a.member_id, fileId, a.language, a.texts])
  const ticketId = await insertTicket(db, { visitId: visit.id, patientId: a.patient_id, memberId: a.member_id, queueId: booking.queue_id, checkedIn: true, slotAt: a.slot, byVideo })
  await log(db, actor.id, booking.queue_id, ticketId, 'booking_arrived', booking.time)
  return { queueIds: [booking.queue_id], ticketId }
})

const EARLY = 15 // minutes before the time that a video visit opens
/** The patient isn't in the building, so opening the video is how they arrive. `anytime` lets demo visitors try it at once. */
export async function joinByVideo(actor: User, b: Booking, anytime: boolean) {
  const { rows: [a] } = await pool.query(`SELECT by_video, day = current_date AND ${DUE} - interval '${EARLY} minutes' <= localtimestamp AS open FROM appointments a WHERE id = $1`, [b.id])
  if (!a.by_video) throw new HttpError(409, 'This appointment is at the hospital. Check in when you arrive.')
  if (!a.open && !anytime) throw new HttpError(409, `Your video visit opens ${EARLY} minutes before its time.`)
  if (!a.open) await pool.query(`UPDATE appointments SET day = current_date, at = localtime WHERE id = $1 AND status = 'booked'`, [b.id])
  return arrive(actor, b.id, true)
}

export async function myAppointments(patientId: number, memberId: number | null) {
  const { rows } = await pool.query(`${VIEW} WHERE a.patient_id = $1 AND a.member_id IS NOT DISTINCT FROM $2 AND a.status = 'booked' AND a.day >= current_date ORDER BY a.day, a.at`, [patientId, memberId])
  return rows
}

/** For the staff of one queue, so it includes names. */
export async function queueAppointments(queueId: number) {
  const { rows } = await pool.query(
    `SELECT v.id, v.day, v.time, v."lateMinutes", v."byVideo", v.lapsed, v.today, a.patient_name AS "patientName", a.phone
     FROM (${VIEW}) v JOIN appointments a ON a.id = v.id WHERE a.queue_id = $1 AND a.status = 'booked' AND a.day >= current_date ORDER BY a.day, a.at LIMIT 300`, [queueId])
  return rows
}

// ---- Days off and one-off hours ----

export type DayChange = { queueIds: number[]; day: string; opens: string | null; closes: string | null; note: string; cancelBooked: boolean }

/** Saves nothing and returns how many bookings are in the way, unless told to cancel them. */
export const changeDay = (actor: User, c: DayChange): Promise<{ inTheWay: number; cancelled: Booking[] }> => tx(async (db) => {
  for (const id of [...new Set(c.queueIds)].sort((a, b) => a - b)) await lockQueue(db, id)
  const { rows: clashes } = await db.query(
    `SELECT a.id, a.queue_id, a.patient_id, a.member_id, a.patient_name, a.texts, a.day, to_char(a.at, 'HH24:MI') AS time, q.name AS queue FROM appointments a JOIN queues q ON q.id = a.queue_id
     WHERE a.queue_id = ANY($1) AND a.day = $2 AND a.status = 'booked' AND ($3::time IS NULL OR a.at < $3 OR a.at >= $4)`, [c.queueIds, c.day, c.opens, c.closes])
  if (clashes.length && !c.cancelBooked) return { inTheWay: clashes.length, cancelled: [] }
  await db.query(`UPDATE appointments SET status = 'cancelled' WHERE id = ANY($1)`, [clashes.map((a) => a.id)])
  await db.query(
    `INSERT INTO queue_exceptions SELECT unnest($1::int[]), $2, $3, $4, $5
     ON CONFLICT (queue_id, day) DO UPDATE SET opens = excluded.opens, closes = excluded.closes, note = excluded.note`, [[...new Set(c.queueIds)], c.day, c.opens, c.closes, c.note])
  for (const id of new Set(c.queueIds)) await log(db, actor.id, id, null, 'day_changed', c.opens ? `${c.day} ${c.opens} to ${c.closes}` : `${c.day} off`)
  return { inTheWay: 0, cancelled: clashes }
})

export async function restoreDay(actor: User, queueId: number, day: string) {
  const { rowCount } = await pool.query('DELETE FROM queue_exceptions WHERE queue_id = $1 AND day = $2', [queueId, day])
  if (!rowCount) throw new HttpError(404, 'That day already has its usual hours.')
  await log(pool, actor.id, queueId, null, 'day_changed', `${day} back to usual hours`)
}

export async function changedDays() {
  const { rows } = await pool.query(
    `SELECT queue_id AS "queueId", day, to_char(opens, 'HH24:MI') AS opens, to_char(closes, 'HH24:MI') AS closes, note
     FROM queue_exceptions x JOIN queues q ON q.id = x.queue_id WHERE day >= current_date AND q.archived_at IS NULL ORDER BY day, queue_id`)
  return rows
}

// ---- The clock ----

/** Queues where a booked time has just arrived, so the order of the line has changed. */
export async function queuesDue(seconds: number): Promise<number[]> {
  const { rows } = await pool.query(
    `SELECT DISTINCT queue_id FROM tickets WHERE day = current_date AND status = 'waiting'
     AND slot_at - interval '5 minutes' BETWEEN now() - make_interval(secs => $1) AND now()`, [seconds])
  return rows.map((r) => r.queue_id)
}

/** Patients to remind, about an hour before. Marks them as reminded. */
export async function takeReminders(): Promise<number[]> {
  const { rows } = await pool.query(
    `UPDATE appointments a SET reminded = true WHERE a.status = 'booked' AND NOT a.reminded AND (a.patient_id IS NOT NULL OR a.texts)
     AND a.day = current_date AND ${DUE} BETWEEN localtimestamp AND localtimestamp + interval '1 hour' RETURNING a.id`)
  return rows.map((r) => r.id)
}
