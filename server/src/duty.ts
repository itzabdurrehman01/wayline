// What a member of staff works on, for the parts of the hospital that aren't about one queue.
import type { User } from './auth.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'

/** The live channel for stock, rota, equipment, blood and ambulances. Real queues start at 1. */
export const HOUSE = -1

export async function worksIn(user: User, kind: 'clinic' | 'lab' | 'pharmacy' | 'imaging', emergency = false) {
  if (user.role !== 'staff') return false
  return !!(await pool.query(
    `SELECT 1 FROM staff_queues s JOIN queues q ON q.id = s.queue_id JOIN departments d ON d.id = q.department_id WHERE s.user_id = $1 AND d.kind = $2 AND (d.emergency OR NOT $3) AND q.archived_at IS NULL LIMIT 1`, [user.id, kind, emergency])).rowCount
}
export async function only(user: User, kind: 'clinic' | 'lab' | 'pharmacy' | 'imaging', message: string) {
  if (!await worksIn(user, kind)) throw new HttpError(403, message)
}
