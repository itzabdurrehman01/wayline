// The queue engine. Every change runs in a transaction that first locks the
// queue's row, so two staff members can never call the same patient.
import type pg from 'pg'
import type { User } from './auth.ts'
import { pool, tx, type Db } from './db.ts'
import { arrive, FREE, queueAppointments } from './appointments.ts'
import { chargeVisit } from './billing.ts'
import { HttpError } from './errors.ts'
import { fileFor, returning } from './files.ts'
import type { Person } from './people.ts'

type Queue = { id: number; department_id: number; name: string; status: string; daily_limit: number; prefix: string; self_join: boolean; emergency: boolean; archived_at: Date | null }
type Ticket = {
  id: number; visit_id: number; patient_id: number | null; member_id: number | null; queue_id: number; counter_id: number | null
  status: string; number: number; checked_in_at: Date | null
}
export type Change = { queueIds: number[]; ticketId?: number }
/** How to reach someone without the app. */
export type Contact = { language?: 'en' | 'ur'; texts?: boolean }

// NO KEY UPDATE still lets another queue refer a patient here while we work.
export async function lockQueue(db: Db, id: number): Promise<Queue> {
  const { rows } = await db.query(
    `SELECT q.*, d.self_join, d.emergency FROM queues q JOIN departments d ON d.id = q.department_id
     WHERE q.id = $1 FOR NO KEY UPDATE OF q`, [id])
  if (!rows[0] || rows[0].archived_at) throw new HttpError(404, 'That queue doesn’t exist.')
  return rows[0]
}

export const log = (db: Db, actor: number | null, queueId: number, ticketId: number | null, action: string, detail?: string) =>
  db.query('INSERT INTO audit_log (actor_id, queue_id, ticket_id, action, detail) VALUES ($1, $2, $3, $4, $5)',
    [actor, queueId, ticketId, action, detail ?? null])

// Who goes first. In emergency, the most urgent level; anyone not assessed yet ranks as level 3.
// Elsewhere nobody has a level, so it's: urgent cases, then booked patients whose time has come, then
// walk-ins by token. Someone early for a booking is called only if nobody else waits.
const LINE_ORDER = `coalesce(t.level, 3), CASE WHEN t.priority THEN 0 WHEN t.slot_at <= now() + interval '5 minutes' THEN 1 WHEN t.slot_at IS NULL THEN 2 ELSE 3 END, t.slot_at, t.number`

type NewTicket = { visitId: number; patientId: number | null; memberId?: number | null; queueId: number; checkedIn: boolean; priorityReason?: string; slotAt?: Date | null; byVideo?: boolean }

async function nextNumber(db: Db, queueId: number): Promise<number> {
  const { rows: [day] } = await db.query(
    `INSERT INTO queue_days VALUES ($1, current_date, 1)
     ON CONFLICT (queue_id, day) DO UPDATE SET last_number = queue_days.last_number + 1
     RETURNING last_number`, [queueId])
  return day.last_number
}

export async function insertTicket(db: pg.PoolClient, t: NewTicket): Promise<number> {
  const { rows: [ticket] } = await db.query(
    `INSERT INTO tickets (visit_id, patient_id, queue_id, number, checked_in_at, priority, priority_reason, slot_at, member_id, by_video)
     VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN now() END, $6, $7, $8, $9, $10) RETURNING id`,
    [t.visitId, t.patientId, t.queueId, await nextNumber(db, t.queueId), t.checkedIn, !!t.priorityReason, t.priorityReason ?? null, t.slotAt ?? null, t.memberId ?? null, !!t.byVideo])
  return ticket.id
}

/** `sent` is for people the hospital itself sends on: they need the queue open, but a daily limit never turns them away. */
export async function assertAccepting(db: Db, queue: Queue, sent = false) {
  if (queue.emergency) return // never full, never closed
  if (queue.status !== 'open') throw new HttpError(409, `${queue.name} isn’t taking new patients right now.`)
  if (sent) return
  const { rows: [{ count }] } = await db.query(
    `SELECT (SELECT count(*) FROM tickets WHERE queue_id = $1 AND day = current_date AND status <> 'cancelled')
          + (SELECT count(*) FROM appointments WHERE queue_id = $1 AND day = current_date AND status = 'booked') AS count`, [queue.id]) // booked places are kept
  if (count >= queue.daily_limit) throw new HttpError(409, `${queue.name} is full for today.`)
}

// Patients can join from midnight until closing time on days the doctor works.
// Reception can still add someone outside those hours.
export async function assertHours(db: Db, queue: Queue) {
  const { rows: [h] } = await db.query('SELECT working, closes <= localtime AS over FROM day_hours($1, current_date)', [queue.id])
  if (!h.working) throw new HttpError(409, `${queue.name} isn’t seeing patients today.`)
  if (h.over) throw new HttpError(409, `${queue.name} has finished for today.`)
}

export const joinQueue = (user: User, queueId: number, person: Person, checkedIn = false): Promise<Change> => tx(async (db) => {
  const queue = await lockQueue(db, queueId)
  if (!queue.self_join) throw new HttpError(403, 'You need a referral for this department.')
  await assertAccepting(db, queue)
  await assertHours(db, queue)
  const { rows: [booked] } = await db.query(
    `SELECT to_char(at, 'HH24:MI') AS time FROM appointments WHERE patient_id = $1 AND queue_id = $2 AND day = current_date AND status = 'booked' AND member_id IS NOT DISTINCT FROM $3`, [user.id, queueId, person.memberId])
  if (booked) throw new HttpError(409, `${person.memberId ? `${person.name} already has` : 'You already have'} an appointment here today at ${booked.time}. Check in for it when you arrive.`)
  const { rows: [visit] } = await db.query(
    'INSERT INTO visits (patient_id, patient_name, phone, member_id, file_id) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [user.id, person.name, user.phone, person.memberId, await fileFor(db, { ownerId: user.id, memberId: person.memberId, name: person.name, phone: user.phone })])
  const ticketId = await insertTicket(db, { visitId: visit.id, patientId: user.id, memberId: person.memberId, queueId, checkedIn })
  await log(db, user.id, queueId, ticketId, 'joined')
  return { queueIds: [queueId], ticketId }
})

/** Without an actor it's the kiosk, which follows the same rules as joining by phone. */
export const addWalkIn = (actor: User | null, queueId: number, p: { name: string; phone?: string; priorityReason?: string; fileId?: number } & Contact): Promise<Change> =>
  tx(async (db) => {
    const queue = await lockQueue(db, queueId)
    await assertAccepting(db, queue)
    if (!actor) {
      if (!queue.self_join) throw new HttpError(403, 'You need a referral for this department.')
      await assertHours(db, queue)
    }
    // Someone who has been here before keeps their file, and their app account if they have one.
    const known = p.fileId ? await returning(db, p.fileId) : null
    if (known) {
      const { rows: [booked] } = await db.query(
        `SELECT to_char(at, 'HH24:MI') AS time FROM appointments WHERE queue_id = $1 AND day = current_date AND status = 'booked' AND (file_id = $2 OR (patient_id = $3 AND member_id IS NOT DISTINCT FROM $4))`, [queueId, known.id, known.owner_id, known.member_id])
      if (booked) throw new HttpError(409, `${known.name} has an appointment here today at ${booked.time}. Check them in for it instead.`)
    }
    const { rows: [visit] } = await db.query(
      'INSERT INTO visits (patient_name, phone, patient_id, member_id, file_id, language, texts) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
      [known?.name ?? p.name, p.phone ?? known?.phone ?? null, known?.owner_id ?? null, known?.member_id ?? null, known?.id ?? await fileFor(db, { ownerId: null, name: p.name, phone: p.phone }), p.language ?? 'en', !!p.texts])
    const ticketId = await insertTicket(db, {
      visitId: visit.id, patientId: known?.owner_id ?? null, memberId: known?.member_id, queueId, checkedIn: true, priorityReason: p.priorityReason,
    })
    await log(db, actor?.id ?? null, queueId, ticketId, actor ? 'walk_in' : 'kiosk', p.priorityReason)
    return { queueIds: [queueId], ticketId }
  })

// Scanning the poster proves the patient is here: check in, or join and check in.
export async function scan(user: User, code: string, person: Person): Promise<Change> {
  const { rows: [queue] } = await pool.query('SELECT id FROM queues WHERE qr_token = $1 AND archived_at IS NULL', [code])
  if (!queue) throw new HttpError(404, 'This QR code isn’t from this hospital.')
  const { rows: [booked] } = await pool.query(
    `SELECT id FROM appointments WHERE patient_id = $1 AND queue_id = $2 AND day = current_date AND status = 'booked' AND member_id IS NOT DISTINCT FROM $3`, [user.id, queue.id, person.memberId])
  if (booked) return arrive(user, booked.id)
  const { rows: [ticket] } = await pool.query(
    `SELECT id FROM tickets WHERE patient_id = $1 AND queue_id = $2 AND day = current_date AND status = 'waiting' AND member_id IS NOT DISTINCT FROM $3`, [user.id, queue.id, person.memberId])
  return ticket ? act(user, ticket.id, 'check-in') : joinQueue(user, queue.id, person, true)
}

export const callNext = (actor: User, queueId: number, counterId: number): Promise<Change> => tx(async (db) => {
  await lockQueue(db, queueId)
  const { rows: [counter] } = await db.query('SELECT id FROM counters WHERE id = $1 AND queue_id = $2 AND archived_at IS NULL', [counterId, queueId])
  if (!counter) throw new HttpError(404, 'That room isn’t part of this queue.')
  const { rowCount: busy } = await db.query(
    `SELECT 1 FROM tickets WHERE counter_id = $1 AND day = current_date AND status IN ('called', 'serving')`, [counterId])
  if (busy) throw new HttpError(409, 'Finish with the current patient first.')
  // Patients who haven't arrived keep their place but are passed over.
  const { rows: [next] } = await db.query(
    `UPDATE tickets SET status = 'called', counter_id = $2, called_at = now()
     WHERE id = (SELECT t.id FROM tickets t WHERE t.queue_id = $1 AND t.day = current_date AND t.status = 'waiting'
                 AND t.checked_in_at IS NOT NULL ORDER BY ${LINE_ORDER} LIMIT 1)
     RETURNING id`, [queueId, counterId])
  if (!next) throw new HttpError(409, 'No checked-in patients are waiting.')
  await db.query('UPDATE queues SET arrived_on = current_date WHERE id = $1', [queueId]) // calling someone means they're here
  await log(db, actor.id, queueId, next.id, 'called')
  return { queueIds: [queueId], ticketId: next.id }
})

export type Action = 'check-in' | 'recall' | 'start' | 'complete' | 'skip' | 'restore' | 'no-show' | 'leave'

const RULES: Record<Action, { from: string[]; set: string }> = {
  'check-in': { from: ['waiting'], set: 'checked_in_at = coalesce(checked_in_at, now())' },
  recall: { from: ['called'], set: 'called_at = now()' },
  start: { from: ['called'], set: `status = 'serving', started_at = now()` },
  complete: { from: ['serving'], set: `status = 'done', finished_at = now()` },
  skip: { from: ['called'], set: `status = 'skipped', counter_id = NULL` },
  restore: { from: ['skipped'], set: `status = 'waiting', checked_in_at = coalesce(checked_in_at, now())` },
  'no-show': { from: ['called', 'skipped', 'waiting'], set: `status = 'no_show', finished_at = now()` },
  leave: { from: ['waiting', 'skipped'], set: `status = 'cancelled', finished_at = now()` },
}

export async function getTicket(id: number): Promise<Ticket> {
  const { rows } = await pool.query('SELECT * FROM tickets WHERE id = $1 AND day = current_date', [id])
  if (!rows[0]) throw new HttpError(404, 'That token isn’t from today.')
  return rows[0]
}

// `route` replaces the rest of the patient's journey, e.g. [lab, pharmacy].
export async function act(actor: User, ticketId: number, action: Action, route?: number[], advice?: string): Promise<Change> {
  const { queue_id: queueId } = await getTicket(ticketId)
  return tx(async (db) => {
    await lockQueue(db, queueId)
    const rule = RULES[action]
    const { rows: [ticket] } = await db.query(
      `UPDATE tickets SET ${rule.set} WHERE id = $1 AND status = ANY($2) RETURNING *`, [ticketId, rule.from])
    if (!ticket) throw new HttpError(409, 'This token has already moved on. The list is now up to date.')
    await log(db, actor.id, queueId, ticketId, action)
    if (action !== 'complete') return { queueIds: [queueId], ticketId }

    await chargeVisit(db, ticket.visit_id)
    if (advice) await db.query('UPDATE tickets SET advice = $2 WHERE id = $1', [ticketId, advice])
    if (route) {
      // Nobody is sent across town by a click.
      const { rows } = await db.query(
        `SELECT q.id FROM queues q JOIN departments d ON d.id = q.department_id WHERE q.id = ANY($1) AND q.archived_at IS NULL
           AND d.branch_id = (SELECT h.branch_id FROM queues x JOIN departments h ON h.id = x.department_id WHERE x.id = $2)`, [route, queueId])
      if (rows.length !== new Set(route).size) throw new HttpError(400, 'One of those departments doesn’t exist, or is in another branch.')
      await db.query('UPDATE visits SET route = $2 WHERE id = $1', [ticket.visit_id, route])
    }
    // Skips any stop that was removed since the route was chosen. The lock
    // keeps the next one from being removed before the patient is in it.
    const { rows: stops } = await db.query(
      `SELECT q.id FROM visits v, unnest(v.route) WITH ORDINALITY r(id, n) JOIN queues q ON q.id = r.id
       WHERE v.id = $1 AND q.archived_at IS NULL ORDER BY r.n FOR KEY SHARE OF q`, [ticket.visit_id])
    const [nextQueue, ...rest] = stops.map((s) => s.id as number)
    if (nextQueue === undefined) return { queueIds: [queueId], ticketId }
    await db.query('UPDATE visits SET route = $2 WHERE id = $1', [ticket.visit_id, rest])
    // A referral is accepted even if that queue is full or paused.
    const newTicket = await insertTicket(db, {
      visitId: ticket.visit_id, patientId: ticket.patient_id, memberId: ticket.member_id, queueId: nextQueue, checkedIn: !ticket.by_video, // someone seen by video still has to travel
    })
    await log(db, actor.id, nextQueue, newTicket, 'referred', `from queue ${queueId}`)
    return { queueIds: [queueId, nextQueue], ticketId: newTicket }
  })
}

/**
 * Hands waiting patients to another queue in the same department, for example
 * when a doctor is called away. They join its end in the order they stood, and
 * keep their priority or booked time. Without ids, everyone waiting moves.
 */
export const moveTickets = (actor: User, fromId: number, toId: number, ticketIds?: number[]): Promise<Change & { moved: number[] }> => tx(async (db) => {
  if (fromId === toId) throw new HttpError(409, 'They’re already in this queue.')
  // Always locked in the same order, so two moves in opposite directions can't block each other.
  const locked = new Map<number, Queue>()
  for (const id of [fromId, toId].sort((a, b) => a - b)) locked.set(id, await lockQueue(db, id))
  const from = locked.get(fromId)!, to = locked.get(toId)!
  if (from.department_id !== to.department_id) throw new HttpError(400, 'Choose a queue in the same department.')
  if (to.status !== 'open') throw new HttpError(409, `${to.name} isn’t taking new patients right now.`)
  const { rows } = await db.query(
    `SELECT t.id FROM tickets t WHERE t.queue_id = $1 AND t.day = current_date AND CASE WHEN $2::int[] IS NULL THEN t.status = 'waiting' ELSE t.id = ANY($2) AND t.status IN ('waiting', 'skipped') END
     ORDER BY ${LINE_ORDER}`, [fromId, ticketIds ?? null])
  if (!rows.length || (ticketIds && rows.length !== new Set(ticketIds).size)) throw new HttpError(409, 'The line has just changed. It’s now up to date, so please try again.')
  for (const t of rows) {
    await db.query(`UPDATE tickets SET queue_id = $2, number = $3, status = 'waiting', near_notified = false WHERE id = $1`, [t.id, toId, await nextNumber(db, toId)])
    await log(db, actor.id, toId, t.id, 'moved', `from ${from.name}`)
  }
  return { queueIds: [fromId, toId], moved: rows.map((t) => t.id) }
})

export const setQueueStatus = (actor: User, queueId: number, status: string): Promise<Change> => tx(async (db) => {
  const { emergency } = await lockQueue(db, queueId)
  if (emergency && status !== 'open') throw new HttpError(409, 'Emergency always takes patients.')
  await db.query('UPDATE queues SET status = $2 WHERE id = $1', [queueId, status])
  await log(db, actor.id, queueId, null, 'status', status)
  return { queueIds: [queueId] }
})

export type Arrival = { arrived: boolean; lateMinutes: number }
export const setArrival = (actor: User, queueId: number, a: Arrival): Promise<Change> => tx(async (db) => {
  await lockQueue(db, queueId)
  await db.query(
    `UPDATE queues SET arrived_on = CASE WHEN $2 THEN current_date END, late_on = CASE WHEN $3 > 0 THEN current_date END, late_minutes = $3 WHERE id = $1`,
    [queueId, a.arrived, a.arrived ? 0 : a.lateMinutes])
  await log(db, actor.id, queueId, null, 'arrival', a.arrived ? 'arrived' : a.lateMinutes ? `late ${a.lateMinutes} min` : 'not here')
  return { queueIds: [queueId] }
})

// ---- Reading ----

// How each queue stands today: its hours, whether the doctor is here, any
// delay, and the minutes until they're due to start.
const TODAY = `
  SELECT q.id AS queue_id, to_char(h.opens, 'HH24:MI') AS opens, to_char(h.closes, 'HH24:MI') AS closes,
         CASE WHEN NOT h.working THEN 'off' WHEN localtime >= h.closes THEN 'finished' ELSE 'open' END AS hours,
         q.arrived_on IS NOT DISTINCT FROM current_date AS arrived,
         CASE WHEN q.late_on = current_date THEN q.late_minutes ELSE 0 END AS late,
         CASE WHEN q.arrived_on = current_date THEN 0 ELSE
           greatest(0, coalesce(extract(epoch FROM h.opens - localtime) / 60, 0) + CASE WHEN q.late_on = current_date THEN q.late_minutes ELSE 0 END) END AS starts_in
  FROM queues q CROSS JOIN LATERAL day_hours(q.id, current_date) h`

const toArrival = (r: { self_join: boolean; arrived: boolean; late: number; opens: string | null; closes: string | null }) =>
  r.self_join ? { arrived: r.arrived, lateMinutes: r.arrived ? 0 : r.late, opens: r.opens, closes: r.closes } : null

// Average of the last 20 finished patients, within reason; else the default.
const PACE = `
  SELECT q.id AS queue_id, greatest(coalesce(r.minutes, q.default_minutes), 1) AS minutes,
         greatest((SELECT count(*) FROM counters c WHERE c.queue_id = q.id AND c.archived_at IS NULL), 1) AS counters,
         (SELECT count(*) FROM tickets t WHERE t.queue_id = q.id AND t.day = current_date AND t.status IN ('called', 'serving')) AS busy
  FROM queues q LEFT JOIN LATERAL (
    SELECT avg(m) AS minutes FROM (
      SELECT extract(epoch FROM finished_at - started_at) / 60 AS m FROM tickets
      WHERE queue_id = q.id AND status = 'done' AND finished_at - started_at BETWEEN interval '30 seconds' AND interval '2 hours'
      ORDER BY finished_at DESC LIMIT 20) recent HAVING count(*) >= 5) r ON true`

const LINE = `
  SELECT t.id, row_number() OVER (PARTITION BY t.queue_id ORDER BY ${LINE_ORDER}) - 1 AS ahead
  FROM tickets t WHERE t.day = current_date AND t.status = 'waiting'`

export type Wait = { low: number; high: number }

export function estimateWait(ahead: number, pace: { minutes: number; counters: number; busy: number; starts_in?: number }): Wait {
  // When every room is busy, one of them frees up about halfway through a turn.
  const untilFree = pace.busy >= pace.counters ? pace.minutes / 2 : 0
  const minutes = (ahead * pace.minutes + untilFree) / pace.counters
  const round = (n: number) => Math.round(n / 5) * 5
  const start = pace.starts_in ?? 0
  return { low: round(start + minutes * 0.75), high: Math.max(round(start + minutes * 1.35), 5) }
}

export async function listDepartments() {
  const { rows } = await pool.query(`
    SELECT d.id AS department_id, d.name AS department, d.location, d.color, d.self_join, d.kind, d.emergency, d.branch_id,
           q.id, q.video, q.name, q.detail, q.prefix, q.status, p.minutes, p.counters, p.busy, o.hours, o.opens, o.closes, o.arrived, o.late, o.starts_in,
           (SELECT count(*) FROM tickets t WHERE t.queue_id = q.id AND t.day = current_date AND t.status = 'waiting') AS waiting,
           q.daily_limit <= (SELECT count(*) FROM tickets t WHERE t.queue_id = q.id AND t.day = current_date AND t.status <> 'cancelled')
             + (SELECT count(*) FROM appointments a WHERE a.queue_id = q.id AND a.day = current_date AND a.status = 'booked') AS full, f.next
    FROM departments d LEFT JOIN queues q ON q.department_id = d.id AND q.archived_at IS NULL
         LEFT JOIN (${PACE}) p ON p.queue_id = q.id LEFT JOIN (${TODAY}) o ON o.queue_id = q.id
         LEFT JOIN LATERAL (SELECT json_build_object('day', x.day, 'time', x.time, 'today', x.day = current_date) AS next FROM (${FREE}) x ORDER BY x.day, x.time LIMIT 1) f ON true
    WHERE d.archived_at IS NULL ORDER BY d.id, q.id`)
  const departments = new Map<number, any>()
  for (const r of rows) {
    if (!departments.has(r.department_id)) departments.set(r.department_id, {
      id: r.department_id, name: r.department, location: r.location, color: r.color, selfJoin: r.self_join, kind: r.kind, emergency: r.emergency, branchId: r.branch_id, queues: [],
    })
    if (r.id) departments.get(r.department_id).queues.push({
      id: r.id, name: r.name, detail: r.detail, prefix: r.prefix, status: r.status, full: r.full, hours: r.hours, arrival: toArrival(r),
      waiting: r.waiting, wait: estimateWait(r.waiting, r), nextSlot: r.next, video: r.video && !!r.next,
    })
  }
  return [...departments.values()]
}

const label = (prefix: string, number: number) => `${prefix}-${String(number).padStart(3, '0')}`

export async function queueBoard(queueId: number) {
  const { rows: [queue] } = await pool.query(
    `SELECT q.id, q.name, q.detail, q.prefix, q.status, q.daily_limit AS "dailyLimit", d.kind, d.emergency, d.branch_id AS "branchId", d.name AS department, d.location, d.color,
            q.book_from IS NOT NULL AS bookable, d.self_join, o.arrived, o.late, o.opens, o.closes
     FROM queues q JOIN departments d ON d.id = q.department_id JOIN (${TODAY}) o ON o.queue_id = q.id WHERE q.id = $1 AND q.archived_at IS NULL`, [queueId])
  if (!queue) throw new HttpError(404, 'That queue doesn’t exist.')
  const { rows: counters } = await pool.query('SELECT id, name FROM counters WHERE queue_id = $1 AND archived_at IS NULL ORDER BY id', [queueId])
  const { rows: tickets } = await pool.query(
    `SELECT t.id, t.number, t.status, t.counter_id AS "counterId", t.priority, t.priority_reason AS "priorityReason", t.level,
            t.checked_in_at IS NOT NULL AS "checkedIn", t.by_video AS "byVideo", t.joined_at AS "joinedAt", t.started_at AS "startedAt",
            v.patient_name AS "patientName", v.file_id AS "fileId", v.phone, v.route, v.code, to_char(t.slot_at, 'HH24:MI') AS slot
     FROM tickets t JOIN visits v ON v.id = t.visit_id
     WHERE t.queue_id = $1 AND t.day = current_date AND t.status IN ('waiting', 'called', 'serving', 'skipped')
     ORDER BY ${LINE_ORDER}`, [queueId])
  const { rows: [done] } = await pool.query(
    `SELECT count(*) FILTER (WHERE status = 'done') AS served, count(*) FILTER (WHERE status = 'no_show') AS "noShows",
            round(avg(extract(epoch FROM called_at - joined_at) / 60) FILTER (WHERE status = 'done')) AS "averageWait"
     FROM tickets WHERE queue_id = $1 AND day = current_date`, [queueId])
  const { rows: moveTo } = await pool.query(
    `SELECT o.id, o.name, (SELECT count(*) FROM tickets t WHERE t.queue_id = o.id AND t.day = current_date AND t.status = 'waiting') AS waiting
     FROM queues q JOIN queues o ON o.department_id = q.department_id AND o.id <> q.id AND o.archived_at IS NULL AND o.status = 'open' WHERE q.id = $1 ORDER BY o.id`, [queueId])
  const { self_join, arrived, late, opens, closes, ...rest } = queue
  return { ...rest, arrival: toArrival({ self_join, arrived, late, opens, closes }), counters, tickets: tickets.map((t) => ({ ...t, token: label(queue.prefix, t.number) })), today: done, moveTo, appointments: await queueAppointments(queueId) }
}

// Public, for waiting-room screens. Never includes a name or phone number.
export async function displayBoard(departmentId: number) {
  const { rows: [department] } = await pool.query('SELECT id, name, location, color FROM departments WHERE id = $1 AND archived_at IS NULL', [departmentId])
  if (!department) throw new HttpError(404, 'That department doesn’t exist.')
  const { rows: rooms } = await pool.query(
    `SELECT c.id, c.name AS room, q.id AS "queueId", q.name AS queue, q.status, q.prefix, t.number, t.status AS "ticketStatus", t.called_at AS "calledAt"
     FROM queues q JOIN counters c ON c.queue_id = q.id
     LEFT JOIN tickets t ON t.counter_id = c.id AND t.day = current_date AND t.status IN ('called', 'serving') AND NOT t.by_video
     WHERE q.department_id = $1 AND q.archived_at IS NULL AND c.archived_at IS NULL ORDER BY q.id, c.id`, [departmentId])
  const { rows: next } = await pool.query(
    `SELECT q.prefix, t.number FROM tickets t JOIN queues q ON q.id = t.queue_id
     WHERE q.department_id = $1 AND t.day = current_date AND t.status = 'waiting' AND t.checked_in_at IS NOT NULL AND NOT t.by_video
     ORDER BY row_number() OVER (PARTITION BY q.id ORDER BY ${LINE_ORDER}), t.joined_at LIMIT 8`, [departmentId])
  return {
    ...department,
    rooms: rooms.map(({ prefix, number, ...r }) => ({ ...r, token: number ? label(prefix, number) : null })),
    next: next.map((t) => label(t.prefix, t.number)),
  }
}

const TICKET_VIEW = `
  SELECT t.id, t.visit_id, t.number, t.status, t.checked_in_at IS NOT NULL AS "checkedIn", t.by_video AS "byVideo", t.advice, q.id AS "queueId", q.name AS queue, q.prefix,
         q.status AS "queueStatus", d.name AS department, d.location, d.color, d.emergency, c.name AS room, CASE WHEN t.slot_at > now() + interval '5 minutes' THEN NULL ELSE l.ahead END AS ahead, to_char(t.slot_at, 'HH24:MI') AS slot, t.slot_at > now() + interval '5 minutes' AS early, p.minutes, p.counters, p.busy,
         d.self_join, o.arrived, o.late, o.opens, o.closes, o.starts_in
  FROM tickets t JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id
  LEFT JOIN counters c ON c.id = t.counter_id LEFT JOIN (${LINE}) l ON l.id = t.id JOIN (${PACE}) p ON p.queue_id = q.id JOIN (${TODAY}) o ON o.queue_id = q.id`

const toStep = ({ visit_id, prefix, minutes, counters, busy, number, ahead, self_join, arrived, late, opens, closes, starts_in, ...t }: any) => ({
  // The sickest go first in emergency, so a place or a time would be a false promise.
  ...t, arrival: toArrival({ self_join, arrived, late, opens, closes }), token: label(prefix, number), ahead: t.emergency ? null : ahead, early: !!t.early, wait: ahead === null || t.emergency ? null : estimateWait(ahead, { minutes, counters, busy, starts_in }),
})

type VisitRow = { id: number; route: number[]; code: string; rating: number | null; language: string; texts: boolean }
const VISIT = 'SELECT v.id, v.route, v.code, v.language, v.texts, f.rating FROM visits v LEFT JOIN feedback f ON f.visit_id = v.id WHERE v.day = current_date AND'

// Departments finished, the current one, and those to come.
async function visitView(visit: VisitRow) {
  const { rows } = await pool.query(`${TICKET_VIEW} WHERE t.visit_id = $1 ORDER BY t.id`, [visit.id])
  const { rows: planned } = await pool.query(
    `SELECT q.id AS "queueId", q.name AS queue, d.name AS department, d.location, d.color
     FROM unnest($1::int[]) WITH ORDINALITY r(id, n) JOIN queues q ON q.id = r.id JOIN departments d ON d.id = q.department_id
     WHERE q.archived_at IS NULL ORDER BY r.n`, [visit.route])
  const steps = rows.map(toStep)
  const active = steps.find((s) => ['waiting', 'called', 'serving', 'skipped'].includes(s.status)) ?? null
  return { id: visit.id, code: visit.code, rating: visit.rating, steps, active, planned: active ? planned : [] }
}

/** The patient's latest visit today. */
export async function currentVisit(patientId: number, memberId: number | null) {
  const { rows: [visit] } = await pool.query(`${VISIT} v.patient_id = $1 AND v.member_id IS NOT DISTINCT FROM $2 ORDER BY v.id DESC LIMIT 1`, [patientId, memberId])
  return visit ? visitView(visit) : null
}

/** For anyone holding the visit's private link. Never includes a name or advice, and stops at midnight. */
export async function trackVisit(code: string) {
  const { rows: [visit] } = await pool.query(`${VISIT} v.code = $1`, [code])
  if (!visit) throw new HttpError(404, 'This link has ended. Links work only on the day of the visit.')
  const { steps, active, ...rest } = await visitView(visit)
  const open = ({ advice: _private, ...step }: any) => step
  return { ...rest, language: visit.language, texts: visit.texts, steps: steps.map(open), active: active && open(active) }
}

/** People here today or booked, by part of a name, phone number or token. Staff find only their own queues' patients. */
export async function searchPatients(user: User, text: string) {
  const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`, digits = text.replace(/\D/g, '')
  const { rows } = await pool.query(
    `WITH found AS (
       SELECT DISTINCT ON (t.visit_id) 'ticket' AS kind, t.id, t.queue_id, v.patient_name AS name, v.phone, t.status,
              q.prefix || '-' || lpad(t.number::text, greatest(3, length(t.number::text)), '0') AS label, NULL::date AS day
       FROM tickets t JOIN visits v ON v.id = t.visit_id JOIN queues q ON q.id = t.queue_id WHERE t.day = current_date ORDER BY t.visit_id, t.id DESC),
     booked AS (
       SELECT 'appointment', a.id, a.queue_id, a.patient_name, a.phone, a.status, to_char(a.at, 'HH24:MI'), a.day FROM appointments a WHERE a.status = 'booked' AND a.day >= current_date)
     SELECT f.kind, f.id, f.queue_id AS "queueId", f.name, f.phone, f.status, f.label, f.day, q.name AS queue, d.color
     FROM (SELECT * FROM found UNION ALL SELECT * FROM booked) f JOIN queues q ON q.id = f.queue_id JOIN departments d ON d.id = q.department_id
     WHERE (f.name ILIKE $1 OR f.label ILIKE $1 OR (length($2) >= 4 AND regexp_replace(f.phone, '\\D', '', 'g') LIKE '%' || $2 || '%'))
       AND ($4 OR EXISTS (SELECT 1 FROM staff_queues s WHERE s.queue_id = q.id AND s.user_id = $3))
     ORDER BY f.day NULLS FIRST, f.status IN ('waiting', 'called', 'serving', 'skipped') DESC, f.name LIMIT 8`, [like, digits, user.id, user.role !== 'staff'])
  return rows
}

export async function rateVisit(code: string, rating: number) {
  const visit = await trackVisit(code)
  if (visit.active || !visit.steps.some((s: { status: string }) => s.status === 'done')) throw new HttpError(409, 'You can rate the visit once it’s finished.')
  await pool.query('INSERT INTO feedback (visit_id, rating) VALUES ($1, $2) ON CONFLICT (visit_id) DO UPDATE SET rating = $2', [visit.id, rating])
  return { ...visit, rating }
}

/** Public, for the live map: every queue as a line, with tokens but no names. */
export async function hospitalMap() {
  const { rows: queues } = await pool.query(
    `SELECT q.id, q.name, q.detail, q.status, d.name AS department, d.id AS "departmentId", d.branch_id AS "branchId", d.location, d.color, d.emergency, d.self_join OR d.emergency AS entry, p.minutes, p.counters, p.busy,
            (SELECT count(*)::int FROM tickets t WHERE t.queue_id = q.id AND t.day = current_date AND t.status = 'done') AS served,
            (SELECT coalesce(json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY c.id), '[]') FROM counters c WHERE c.queue_id = q.id AND c.archived_at IS NULL) AS rooms
     FROM queues q JOIN departments d ON d.id = q.department_id JOIN (${PACE}) p ON p.queue_id = q.id WHERE q.archived_at IS NULL ORDER BY d.emergency DESC, d.id, q.id`)
  const { rows: people } = await pool.query(
    `SELECT t.visit_id AS visit, t.queue_id AS "queueId", q.prefix, t.number, t.status, t.counter_id AS "roomId", t.checked_in_at IS NOT NULL AS "checkedIn"
     FROM tickets t JOIN queues q ON q.id = t.queue_id
     WHERE t.day = current_date AND q.archived_at IS NULL AND t.status IN ('waiting', 'called', 'serving') ORDER BY ${LINE_ORDER}`)
  return {
    lines: queues.map(({ minutes, counters, busy, ...q }) => {
      const waiting = people.filter((p) => p.queueId === q.id && p.status === 'waiting').length
      return { ...q, waiting, wait: estimateWait(waiting, { minutes, counters, busy }) }
    }),
    people: people.map(({ prefix, number, ...p }) => ({ ...p, token: label(prefix, number) })),
  }
}

export async function visitHistory(patientId: number) {
  const { rows } = await pool.query(
    `SELECT v.id, v.day, CASE WHEN v.member_id IS NOT NULL THEN v.patient_name END AS person,
            json_agg(json_build_object('department', d.name, 'queue', q.name, 'color', d.color, 'status', t.status, 'advice', t.advice) ORDER BY t.id) AS steps
     FROM visits v JOIN tickets t ON t.visit_id = v.id JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id
     WHERE v.patient_id = $1 GROUP BY v.id ORDER BY v.id DESC LIMIT 50`, [patientId])
  return rows
}

// Patients who are nearly up and haven't been told yet. Marks them as told.
// Waits until the doctor is due within 15 minutes; arriving triggers it too.
export async function takeNearlyUp(queueId: number): Promise<number[]> {
  const { rows } = await pool.query(
    `UPDATE tickets t SET near_notified = true FROM (${LINE}) l, visits v, (${TODAY}) o
     WHERE o.queue_id = t.queue_id AND o.starts_in <= 15 AND l.id = t.id AND v.id = t.visit_id AND t.queue_id = $1 AND l.ahead <= 2
       AND NOT t.near_notified AND t.status = 'waiting' AND (t.patient_id IS NOT NULL OR v.texts)
       AND NOT EXISTS (SELECT 1 FROM queues q JOIN departments d ON d.id = q.department_id WHERE q.id = t.queue_id AND d.emergency)
     RETURNING t.id`, [queueId])
  return rows.map((r) => r.id)
}
