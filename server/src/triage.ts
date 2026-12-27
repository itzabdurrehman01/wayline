// Five levels of urgency. A nurse decides the level; nothing here works it out.
import { z } from 'zod'
import { pool, tx } from './db.ts'
import type { User } from './auth.ts'
import { HttpError } from './errors.ts'
import { lockQueue, log, type Change } from './queue.ts'

/** Minutes within which each level should be seen. A hospital should replace these with its own. */
export const TARGETS: Record<number, number> = { 1: 0, 2: 10, 3: 30, 4: 60, 5: 120 }
export const triageBody = z.object({ level: z.number().int().min(1).max(5), reason: z.string().trim().min(3, 'Write what’s wrong.').max(300) })

export const triage = (user: User, ticketId: number, t: z.infer<typeof triageBody>): Promise<Change> => tx(async (db) => {
  const { rows: [ticket] } = await db.query(
    `SELECT t.queue_id, d.emergency FROM tickets t JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id WHERE t.id = $1 AND t.day = current_date`, [ticketId])
  if (!ticket?.emergency) throw new HttpError(404, 'That patient isn’t in the emergency department.')
  if (user.role !== 'nurse' && !(await db.query('SELECT 1 FROM staff_queues WHERE user_id = $1 AND queue_id = $2', [user.id, ticket.queue_id])).rowCount) throw new HttpError(403, 'You aren’t assigned to this queue.')
  await lockQueue(db, ticket.queue_id)
  const { rowCount } = await db.query(`UPDATE tickets SET level = $2 WHERE id = $1 AND status IN ('waiting', 'skipped')`, [ticketId, t.level])
  if (!rowCount) throw new HttpError(409, 'This patient has already gone in.')
  await db.query('INSERT INTO triages (ticket_id, level, reason, by_id) VALUES ($1, $2, $3, $4)', [ticketId, t.level, t.reason, user.id])
  await log(db, user.id, ticket.queue_id, ticketId, 'triage', `level ${t.level}`)
  return { queueIds: [ticket.queue_id], ticketId }
})

/** For the nurse: everyone waiting in emergency, those not yet assessed first. */
export async function emergencyList() {
  const { rows } = await pool.query(
    `SELECT t.id, v.file_id AS "fileId", v.patient_name AS name, q.prefix || '-' || lpad(t.number::text, greatest(3, length(t.number::text)), '0') AS token, t.level, t.joined_at AS "joinedAt", d.color,
            (SELECT reason FROM triages x WHERE x.ticket_id = t.id ORDER BY id DESC LIMIT 1) AS reason, (SELECT concat_ws('. ', c.problem, nullif(c.condition, '')) FROM ambulance_calls c WHERE c.ticket_id = t.id) AS ambulance, (SELECT max(at) FROM vitals r WHERE r.visit_id = v.id) AS "measuredAt"
     FROM tickets t JOIN visits v ON v.id = t.visit_id JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id
     WHERE d.emergency AND t.day = current_date AND t.status IN ('waiting', 'skipped') ORDER BY t.level NULLS FIRST, t.joined_at`)
  return { patients: rows, targets: TARGETS }
}
