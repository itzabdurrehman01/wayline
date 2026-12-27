// Who works when. The database refuses one person two shifts at once, and a queue
// that follows the rota takes appointments only while someone is on shift.
import type pg from 'pg'
import { z } from 'zod'
import type { Booking } from './appointments.ts'
import type { User } from './auth.ts'
import { pool, tx } from './db.ts'
import { can } from './permissions.ts'
import { HttpError } from './errors.ts'
import { lockQueue } from './queue.ts'
import { day, id, time } from './validate.ts'

export const WORKERS = ['reception', 'nurse', 'cashier', 'staff', 'support', 'admin'] as const
const cancelBooked = z.boolean().default(false)
export const shiftBody = z.object({ userId: id.nullable(), role: z.enum(WORKERS), queueId: id.nullable().default(null), wardId: id.nullable().default(null), days: z.array(day).min(1, 'Choose at least one day.').max(7), from: time, to: time })
  .refine((s) => s.role !== 'staff' || s.queueId, 'Choose which queue this shift is for.').refine((s) => s.from !== s.to, 'The shift must end at a different time from its start.')
  .refine((s) => (!s.queueId || s.role === 'staff') && (!s.wardId || s.role === 'nurse'), 'Queues are for queue staff, and wards are for nurses.')
export const leaveBody = z.object({ from: day, to: day, reason: z.enum(['holiday', 'sick', 'other']), note: z.string().trim().max(200).default('') }).refine((l) => l.to >= l.from, 'The last day must be after the first.')
export const swapBody = z.object({ shiftId: id, toId: id, returnId: id.nullable().default(null) })
export const decideBody = z.object({ yes: z.boolean(), cancelBooked })
export const assignBody = z.object({ userId: id.nullable(), cancelBooked })
export const removeBody = z.object({ cancelBooked })

type Shift = { id: number; user_id: number | null; role: string; queue_id: number | null; ward_id: number | null; starts_at: Date; ends_at: Date; past: boolean }
type Changed = { inTheWay: number; cancelled: Booking[]; queueIds: number[] }

const PLACE = `coalesce((SELECT name FROM queues WHERE id = s.queue_id), (SELECT name FROM wards WHERE id = s.ward_id))`
const SHIFT = `s.id, s.user_id AS "userId", s.role, s.queue_id AS "queueId", s.ward_id AS "wardId", ${PLACE} AS place, s.starts_at::date AS day, to_char(s.starts_at, 'HH24:MI') AS "from", to_char(s.ends_at, 'HH24:MI') AS "to", s.starts_at <= now() AS past`

/** One week, Monday first. Why someone is away is shown only to them and to administrators. */
export async function readRota(user: User, monday: string) {
  const admin = can(user, 'rota') // plans it, whatever their role
  const { rows: people } = await pool.query(
    `SELECT u.id, u.name, u.role, coalesce(array_agg(q.id) FILTER (WHERE q.id IS NOT NULL), '{}') AS "queueIds", string_agg(DISTINCT d.name, ', ') AS department
     FROM users u LEFT JOIN staff_queues x ON x.user_id = u.id LEFT JOIN queues q ON q.id = x.queue_id AND q.archived_at IS NULL LEFT JOIN departments d ON d.id = q.department_id
     WHERE u.role <> 'patient' AND u.active GROUP BY u.id ORDER BY array_position(ARRAY['staff', 'nurse', 'reception', 'cashier', 'support', 'admin'], u.role), u.name`)
  const { rows: shifts } = await pool.query(`SELECT ${SHIFT} FROM work_shifts s WHERE s.starts_at::date BETWEEN $1::date AND $1::date + 6 ORDER BY s.starts_at, s.id`, [monday])
  const { rows: away } = await pool.query(
    `SELECT l.user_id AS "userId", l.from_day AS "from", l.to_day AS "to", CASE WHEN $2 OR l.user_id = $3 THEN l.reason END AS reason FROM leave_requests l WHERE l.status = 'approved' AND l.from_day <= $1::date + 6 AND l.to_day >= $1::date`, [monday, admin, user.id])
  const { rows: mine } = await pool.query(`SELECT ${SHIFT} FROM work_shifts s WHERE s.user_id = $1 AND s.ends_at > now() ORDER BY s.starts_at LIMIT 20`, [user.id])
  const { rows: open } = await pool.query(
    `SELECT ${SHIFT} FROM work_shifts s WHERE s.user_id IS NULL AND s.starts_at > now() AND ($2 OR (s.role = $3 AND (s.queue_id IS NULL OR EXISTS (SELECT 1 FROM staff_queues x WHERE x.user_id = $1 AND x.queue_id = s.queue_id)))) ORDER BY s.starts_at LIMIT 30`, [user.id, admin, user.role])
  const { rows: leave } = await pool.query(
    `SELECT l.id, l.user_id AS "userId", u.name, l.from_day AS "from", l.to_day AS "to", l.reason, l.note, l.status, l.user_id = $1 AS mine,
            (SELECT count(*) FROM work_shifts s WHERE s.user_id = l.user_id AND s.starts_at::date BETWEEN l.from_day AND l.to_day) AS shifts
     FROM leave_requests l JOIN users u ON u.id = l.user_id WHERE (l.user_id = $1 AND l.to_day >= current_date AND l.status <> 'cancelled') OR ($2 AND l.status = 'asked') ORDER BY l.status <> 'asked', l.from_day LIMIT 40`, [user.id, admin])
  const describe = (alias: string) => `(SELECT json_build_object('day', ${alias}.starts_at::date, 'from', to_char(${alias}.starts_at, 'HH24:MI'), 'to', to_char(${alias}.ends_at, 'HH24:MI')))`
  const { rows: swaps } = await pool.query(
    `SELECT w.id, w.status, f.name AS "from", t.name AS "to", w.from_id = $1 AS mine, w.to_id = $1 AS "forMe", ${describe('s')} AS shift, CASE WHEN r.id IS NOT NULL THEN ${describe('r')} END AS back
     FROM shift_swaps w JOIN work_shifts s ON s.id = w.shift_id LEFT JOIN work_shifts r ON r.id = w.return_id JOIN users f ON f.id = w.from_id JOIN users t ON t.id = w.to_id
     WHERE w.status IN ('asked', 'agreed') AND s.starts_at > now() AND ($1 IN (w.from_id, w.to_id) OR ($2 AND w.status = 'agreed')) ORDER BY s.starts_at LIMIT 40`, [user.id, admin])
  const { rows: queues } = await pool.query('SELECT id, name, rota FROM queues WHERE archived_at IS NULL ORDER BY id')
  const { rows: wards } = await pool.query('SELECT id, name || branch_tail(branch_id) AS name FROM wards WHERE archived_at IS NULL ORDER BY id')
  return { people, shifts, away, mine, open, leave, swaps, queues, wards }
}

const getShift = async (db: pg.PoolClient, shiftId: number): Promise<Shift> => {
  const { rows: [s] } = await db.query('SELECT *, starts_at <= now() AS past FROM work_shifts WHERE id = $1 FOR UPDATE', [shiftId])
  if (!s) throw new HttpError(404, 'That shift has just been removed.')
  return s
}
const notPast = (s: Shift) => { if (s.past) throw new HttpError(409, 'This shift has already started.') }

/** Locks the person, then checks they can work this shift. Leave and shifts are only changed with that lock. */
async function assertCanWork(db: pg.PoolClient, userId: number, s: { role: string; queue_id: number | null; starts_at: Date; ends_at: Date }) {
  const { rows: [u] } = await db.query('SELECT name, role FROM users WHERE id = $1 AND active FOR NO KEY UPDATE', [userId])
  if (!u) throw new HttpError(404, 'That person no longer works here.')
  if (u.role !== s.role || (s.queue_id && !(await db.query('SELECT 1 FROM staff_queues WHERE user_id = $1 AND queue_id = $2', [userId, s.queue_id])).rowCount)) throw new HttpError(409, `${u.name} doesn’t do this work.`)
  const { rowCount: away } = await db.query(`SELECT 1 FROM leave_requests WHERE user_id = $1 AND status = 'approved' AND $2::timestamptz::date BETWEEN from_day AND to_day`, [userId, s.starts_at])
  if (away) throw new HttpError(409, `${u.name} is on leave that day.`)
  const { rows: [busy] } = await db.query(`SELECT to_char(starts_at, 'HH24:MI') AS from, to_char(ends_at, 'HH24:MI') AS to, to_char(starts_at, 'FMDay') AS day FROM work_shifts WHERE user_id = $1 AND tstzrange(starts_at, ends_at) && tstzrange($2, $3) LIMIT 1`, [userId, s.starts_at, s.ends_at])
  if (busy) throw new HttpError(409, `${u.name} already works ${busy.from} to ${busy.to} on ${busy.day}.`)
}

class InTheWay extends Error { count: number; constructor(count: number) { super('in the way'); this.count = count } }
/**
 * Makes a change that may shorten a doctor's hours. If booked patients would be left without
 * a doctor, nothing is saved and their number comes back, unless told to cancel them.
 */
async function changeHours(queueIds: (number | null)[], cancel: boolean, work: (db: pg.PoolClient) => Promise<unknown>): Promise<Changed> {
  const ids = [...new Set(queueIds.filter((q) => q !== null))].sort((a, b) => a - b)
  try {
    return await tx(async (db) => {
      for (const q of ids) await lockQueue(db, q)
      await work(db)
      const { rows: strays } = await db.query(
        `SELECT a.id, a.queue_id, a.patient_id, a.member_id, a.patient_name, a.texts, a.day, to_char(a.at, 'HH24:MI') AS time, q.name AS queue
         FROM appointments a JOIN queues q ON q.id = a.queue_id CROSS JOIN LATERAL day_hours(q.id, a.day) h
         WHERE a.queue_id = ANY($1) AND q.rota AND a.status = 'booked' AND (a.day + a.at) > localtimestamp AND (NOT h.working OR NOT covered(q.id, (a.day + a.at)::timestamptz))`, [ids])
      if (strays.length && !cancel) throw new InTheWay(strays.length)
      await db.query(`UPDATE appointments SET status = 'cancelled' WHERE id = ANY($1)`, [strays.map((a) => a.id)])
      return { inTheWay: 0, cancelled: strays, queueIds: ids }
    })
  } catch (e) {
    if (e instanceof InTheWay) return { inTheWay: e.count, cancelled: [], queueIds: [] }
    throw e
  }
}
const queueOf = async (shiftId: number): Promise<number | null> => (await pool.query('SELECT queue_id FROM work_shifts WHERE id = $1', [shiftId])).rows[0]?.queue_id ?? null
const dropSwaps = (db: pg.PoolClient, shiftIds: number[]) => db.query(`UPDATE shift_swaps SET status = 'cancelled' WHERE status IN ('asked', 'agreed') AND (shift_id = ANY($1) OR return_id = ANY($1))`, [shiftIds])

export const addShifts = (actor: User, b: z.infer<typeof shiftBody>) => tx(async (db) => {
  for (const on of [...new Set(b.days)].sort()) {
    const { rows: [t] } = await db.query(
      `SELECT ($1::date + $2::time)::timestamptz AS starts_at, ($1::date + $3::time + CASE WHEN $3::time <= $2::time THEN interval '1 day' ELSE interval '0' END)::timestamptz AS ends_at, $1::date < current_date OR $1::date > current_date + 180 AS wrong`, [on, b.from, b.to])
    if (t.wrong) throw new HttpError(400, 'Choose days from today to six months ahead.')
    const s = { role: b.role, queue_id: b.queueId, ...t }
    if (b.userId) await assertCanWork(db, b.userId, s)
    await db.query('INSERT INTO work_shifts (user_id, role, queue_id, ward_id, starts_at, ends_at, by_id) VALUES ($1, $2, $3, $4, $5, $6, $7)', [b.userId, b.role, b.queueId, b.wardId, t.starts_at, t.ends_at, actor.id])
  }
  return b.queueId
})

/** Repeats a week seven days later, leaving out anything that no longer fits. */
export const copyWeek = (actor: User, monday: string): Promise<{ added: number; skipped: number }> => tx(async (db) => {
  await db.query(`SELECT 1 FROM users WHERE id IN (SELECT user_id FROM work_shifts WHERE starts_at::date BETWEEN $1::date AND $1::date + 6) ORDER BY id FOR NO KEY UPDATE`, [monday])
  // Dates move by seven days in local time, so a clock change keeps 08:00 at 08:00.
  const { rows } = await db.query(
    `WITH next AS (
       SELECT s.user_id, s.role, s.queue_id, s.ward_id, (s.starts_at::timestamp + interval '7 days')::timestamptz AS starts_at, (s.ends_at::timestamp + interval '7 days')::timestamptz AS ends_at FROM work_shifts s WHERE s.starts_at::date BETWEEN $1::date AND $1::date + 6),
     fits AS (
       SELECT n.* FROM next n WHERE n.starts_at > now()
         AND (n.user_id IS NULL AND NOT EXISTS (SELECT 1 FROM work_shifts x WHERE x.role = n.role AND x.queue_id IS NOT DISTINCT FROM n.queue_id AND x.ward_id IS NOT DISTINCT FROM n.ward_id AND x.starts_at = n.starts_at AND x.ends_at = n.ends_at)
           OR n.user_id IS NOT NULL AND EXISTS (SELECT 1 FROM users u WHERE u.id = n.user_id AND u.active AND u.role = n.role) AND (n.queue_id IS NULL OR EXISTS (SELECT 1 FROM staff_queues q WHERE q.user_id = n.user_id AND q.queue_id = n.queue_id))
             AND NOT EXISTS (SELECT 1 FROM leave_requests l WHERE l.user_id = n.user_id AND l.status = 'approved' AND n.starts_at::date BETWEEN l.from_day AND l.to_day)
             AND NOT EXISTS (SELECT 1 FROM work_shifts x WHERE x.user_id = n.user_id AND tstzrange(x.starts_at, x.ends_at) && tstzrange(n.starts_at, n.ends_at)))),
     made AS (INSERT INTO work_shifts (user_id, role, queue_id, ward_id, starts_at, ends_at, by_id) SELECT user_id, role, queue_id, ward_id, starts_at, ends_at, $2 FROM fits RETURNING 1)
     SELECT (SELECT count(*) FROM made) AS added, (SELECT count(*) FROM next) AS total`, [monday, actor.id])
  if (!rows[0].total) throw new HttpError(409, 'There are no shifts this week to copy.')
  return { added: rows[0].added, skipped: rows[0].total - rows[0].added }
})

/** Gives a shift to someone, or leaves it open for whoever can take it. */
export const assignShift = async (shiftId: number, userId: number | null, cancel: boolean) => changeHours([await queueOf(shiftId)], cancel, async (db) => {
  const s = await getShift(db, shiftId)
  notPast(s)
  await dropSwaps(db, [shiftId])
  await db.query('UPDATE work_shifts SET user_id = NULL, changed_at = now() WHERE id = $1', [shiftId])
  if (userId === null) return
  await assertCanWork(db, userId, s)
  await db.query('UPDATE work_shifts SET user_id = $2, changed_at = now() WHERE id = $1', [shiftId, userId])
})
export const removeShift = async (shiftId: number, cancel: boolean) => changeHours([await queueOf(shiftId)], cancel, async (db) => {
  notPast(await getShift(db, shiftId))
  await db.query('DELETE FROM work_shifts WHERE id = $1', [shiftId])
})
export const takeShift = (user: User, shiftId: number): Promise<number | null> => tx(async (db) => {
  const s = await getShift(db, shiftId)
  notPast(s)
  if (s.user_id) throw new HttpError(409, 'Someone has just taken this shift.')
  await assertCanWork(db, user.id, s)
  await db.query('UPDATE work_shifts SET user_id = $2, changed_at = now() WHERE id = $1', [shiftId, user.id])
  return s.queue_id
})

// ---- Leave ----
export async function askLeave(user: User, l: z.infer<typeof leaveBody>) {
  const { rows: [d] } = await pool.query('SELECT $1::date < current_date AS past, $2::date - $1::date > 60 AS long, EXISTS (SELECT 1 FROM leave_requests WHERE user_id = $3 AND status IN (\'asked\', \'approved\') AND from_day <= $2 AND to_day >= $1) AS twice', [l.from, l.to, user.id])
  if (d.past || d.long) throw new HttpError(400, d.past ? 'Choose days from today on.' : 'Ask for at most 60 days at a time.')
  if (d.twice) throw new HttpError(409, 'You’ve already asked for some of these days.')
  await pool.query('INSERT INTO leave_requests (user_id, from_day, to_day, reason, note) VALUES ($1, $2, $3, $4, $5)', [user.id, l.from, l.to, l.reason, l.note])
}
export async function cancelLeave(user: User, leaveId: number) {
  const { rowCount } = await pool.query(`UPDATE leave_requests SET status = 'cancelled' WHERE id = $1 AND user_id = $2 AND (status = 'asked' OR (status = 'approved' AND from_day > current_date))`, [leaveId, user.id])
  if (!rowCount) throw new HttpError(409, 'This leave can’t be cancelled any more.')
}
/** Approving leaves the person's shifts open for colleagues. */
export async function decideLeave(actor: User, leaveId: number, d: z.infer<typeof decideBody>): Promise<Changed> {
  const { rows: [l] } = await pool.query('SELECT user_id, from_day, to_day FROM leave_requests WHERE id = $1', [leaveId])
  if (!l) throw new HttpError(404, 'That request doesn’t exist.')
  if (l.user_id === actor.id) throw new HttpError(403, 'Someone else must decide about your own leave.')
  const { rows: queues } = await pool.query('SELECT DISTINCT queue_id FROM work_shifts WHERE user_id = $1 AND queue_id IS NOT NULL AND starts_at::date BETWEEN $2 AND $3', [l.user_id, l.from_day, l.to_day])
  return changeHours(d.yes ? queues.map((q) => q.queue_id) : [], d.cancelBooked, async (db) => {
    await db.query('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [l.user_id])
    const { rowCount } = await db.query(`UPDATE leave_requests SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1 AND status = 'asked'`, [leaveId, d.yes ? 'approved' : 'refused', actor.id])
    if (!rowCount) throw new HttpError(409, 'This request has already been answered.')
    if (!d.yes) return
    const { rows: freed } = await db.query('UPDATE work_shifts SET user_id = NULL, changed_at = now() WHERE user_id = $1 AND starts_at > now() AND starts_at::date BETWEEN $2 AND $3 RETURNING id', [l.user_id, l.from_day, l.to_day])
    await dropSwaps(db, freed.map((s) => s.id))
  })
}

// ---- Swaps ----
export const askSwap = (user: User, b: z.infer<typeof swapBody>) => tx(async (db) => {
  const s = await getShift(db, b.shiftId)
  notPast(s)
  if (s.user_id !== user.id) throw new HttpError(403, 'This isn’t your shift.')
  if (b.toId === user.id) throw new HttpError(400, 'Choose a colleague.')
  const { rows: [them] } = await db.query('SELECT name, role FROM users WHERE id = $1 AND active', [b.toId])
  if (them?.role !== s.role || (s.queue_id && !(await db.query('SELECT 1 FROM staff_queues WHERE user_id = $1 AND queue_id = $2', [b.toId, s.queue_id])).rowCount)) throw new HttpError(409, 'That colleague doesn’t do this work.')
  if (b.returnId) {
    const back = await getShift(db, b.returnId)
    notPast(back)
    if (back.user_id !== b.toId) throw new HttpError(409, `That shift isn’t ${them.name}’s any more.`)
  }
  if ((await db.query(`SELECT 1 FROM shift_swaps WHERE shift_id = $1 AND status IN ('asked', 'agreed')`, [b.shiftId])).rowCount) throw new HttpError(409, 'You’ve already asked someone to take this shift.')
  await db.query('INSERT INTO shift_swaps (shift_id, from_id, to_id, return_id) VALUES ($1, $2, $3, $4)', [b.shiftId, user.id, b.toId, b.returnId])
})
export async function answerSwap(user: User, swapId: number, yes: boolean) {
  const { rowCount } = await pool.query(`UPDATE shift_swaps SET status = $3 WHERE id = $1 AND to_id = $2 AND status = 'asked'`, [swapId, user.id, yes ? 'agreed' : 'refused'])
  if (!rowCount) throw new HttpError(409, 'This request is no longer open.')
}
export async function cancelSwap(user: User, swapId: number) {
  const { rowCount } = await pool.query(`UPDATE shift_swaps SET status = 'cancelled' WHERE id = $1 AND from_id = $2 AND status IN ('asked', 'agreed')`, [swapId, user.id])
  if (!rowCount) throw new HttpError(409, 'This request is no longer open.')
}
export const decideSwap = (actor: User, swapId: number, yes: boolean) => tx(async (db) => {
  const { rows: [w] } = await db.query('SELECT * FROM shift_swaps WHERE id = $1 FOR UPDATE', [swapId])
  if (w?.status !== 'agreed') throw new HttpError(409, 'This request is no longer open.')
  if (yes) {
    await db.query('SELECT 1 FROM users WHERE id = ANY($1) ORDER BY id FOR NO KEY UPDATE', [[w.from_id, w.to_id]])
    const shifts = new Map<number, Shift>()
    for (const s of [w.shift_id, w.return_id].filter((s) => s).sort((a, b) => a - b)) shifts.set(s, await getShift(db, s))
    const s = shifts.get(w.shift_id)!, back = shifts.get(w.return_id)
    for (const x of shifts.values()) notPast(x)
    if (s.user_id !== w.from_id || (back && back.user_id !== w.to_id)) throw new HttpError(409, 'One of these shifts has changed. Ask them to start again.')
    await db.query('UPDATE work_shifts SET user_id = NULL, changed_at = now() WHERE id = ANY($1)', [[...shifts.keys()]])
    await assertCanWork(db, w.to_id, s)
    await db.query('UPDATE work_shifts SET user_id = $2, changed_at = now() WHERE id = $1', [s.id, w.to_id])
    if (back) { await assertCanWork(db, w.from_id, back); await db.query('UPDATE work_shifts SET user_id = $2, changed_at = now() WHERE id = $1', [back.id, w.from_id]) }
  }
  await db.query('UPDATE shift_swaps SET status = $2, decided_by = $3 WHERE id = $1', [swapId, yes ? 'approved' : 'refused', actor.id])
  if (yes) await dropSwaps(db, [w.shift_id, w.return_id].filter((s) => s))
})
