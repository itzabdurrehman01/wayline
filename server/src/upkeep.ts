// Equipment, and the support team's work: repairs, services and cleaning.
import { z } from 'zod'
import type { User } from './auth.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'
import { TESTS } from './tests.ts'
import { day, id } from './validate.ts'

export const jobBody = z.object({ kind: z.enum(['repair', 'cleaning']), what: z.string().trim().min(3, 'Say what’s needed.').max(200), place: z.string().trim().max(80).default(''), equipmentId: id.nullable().default(null), urgent: z.boolean().default(false), broken: z.boolean().default(false) })
  .refine((j) => j.equipmentId || j.place, 'Say where it is.').refine((j) => !j.equipmentId || j.kind === 'repair', 'Equipment is repaired, not cleaned.')
export const doneBody = z.object({ note: z.string().trim().max(200).default('') })
export const equipmentBody = z.object({
  name: z.string().trim().min(2, 'Enter a name.').max(80), place: z.string().trim().min(2, 'Say where it is.').max(80), serviceMonths: z.number().int().min(1).max(120).nullable().default(null), serviceDue: day.nullable().default(null),
  tests: z.array(z.string().refine((t) => t in TESTS, 'That test isn’t on the list.')).max(30).default([]), thingId: id.nullable().default(null),
}).refine((e) => (e.serviceMonths === null) === (e.serviceDue === null), 'Enter both how often it’s serviced and when it’s next due.')

const by = (column: string) => `(SELECT name FROM users u WHERE u.id = ${column})`
export async function readUpkeep(user: User) {
  const { rows: equipment } = await pool.query(
    `SELECT e.id, e.name, e.place, e.working, e.problem, e.service_months AS "serviceMonths", e.service_due AS "serviceDue", e.service_due <= current_date AS overdue, e.service_due <= current_date + 14 AS soon, e.tests, e.thing_id AS "thingId",
            (SELECT max(done_at)::date FROM jobs j WHERE j.equipment_id = e.id AND j.kind = 'service') AS serviced FROM equipment e WHERE e.archived_at IS NULL ORDER BY e.working, e.name`)
  const { rows: jobs } = await pool.query(
    `SELECT j.id, j.kind, j.what, coalesce(e.place, j.place) AS place, e.name AS equipment, j.bed_id IS NOT NULL AS bed, j.urgent, j.status, j.at, ${by('j.by_id')} AS by, j.by_id = $1 AS mine, ${by('j.taken_by')} AS "takenBy", j.taken_by = $1 AS "takenByMe", ${by('j.done_by')} AS "doneBy", j.done_at AS "doneAt", j.note
     FROM jobs j LEFT JOIN equipment e ON e.id = j.equipment_id WHERE j.status IN ('open', 'taken') OR (j.status = 'done' AND j.done_at > now() - interval '24 hours')
     ORDER BY j.status = 'done', j.urgent DESC, CASE WHEN j.status = 'done' THEN j.done_at END DESC, j.at LIMIT 120`, [user.id])
  return { equipment: equipment.map((e) => ({ ...e, testNames: e.tests.map((t: string) => TESTS[t]?.name ?? t) })), jobs }
}
/** What can't be done today because a machine is out of order. */
export async function outages() {
  const { rows } = await pool.query(`SELECT id, name, problem, tests, thing_id AS "thingId" FROM equipment WHERE NOT working AND archived_at IS NULL ORDER BY name`)
  return rows as { id: number; name: string; problem: string; tests: string[]; thingId: number | null }[]
}

export const report = (user: User, j: z.infer<typeof jobBody>) => tx(async (db) => {
  if (j.equipmentId) {
    const { rows: [e] } = await db.query('SELECT place FROM equipment WHERE id = $1 AND archived_at IS NULL FOR UPDATE', [j.equipmentId])
    if (!e) throw new HttpError(404, 'That equipment is no longer on the list.')
    if (j.broken) await db.query('UPDATE equipment SET working = false, problem = $2 WHERE id = $1', [j.equipmentId, j.what])
    j = { ...j, place: e.place }
  }
  await db.query('INSERT INTO jobs (kind, what, place, equipment_id, urgent, by_id) VALUES ($1, $2, $3, $4, $5, $6)', [j.kind, j.what, j.place, j.equipmentId, j.urgent, user.id])
})
export async function takeJob(user: User, jobId: number) {
  const { rowCount } = await pool.query(`UPDATE jobs SET status = 'taken', taken_by = $2, taken_at = now() WHERE id = $1 AND status = 'open'`, [jobId, user.id])
  if (!rowCount) throw new HttpError(409, 'Someone has already taken this.')
}
/** Finishing a repair puts the machine back in use, and finishing a bed makes it free. Returns whether a bed changed. */
export const endJob = (user: User, jobId: number, done: boolean, note = '') => tx(async (db) => {
  const { rows: [found] } = await db.query('SELECT equipment_id, bed_id FROM jobs WHERE id = $1', [jobId])
  if (!found) throw new HttpError(404, 'That job doesn’t exist.')
  // The same order as a nurse marking the bed clean: the bed first, then its job.
  if (found.bed_id) await db.query('SELECT 1 FROM beds WHERE id = $1 FOR UPDATE', [found.bed_id])
  if (found.equipment_id) await db.query('SELECT 1 FROM equipment WHERE id = $1 FOR UPDATE', [found.equipment_id])
  if (!done) {
    if (found.bed_id) throw new HttpError(409, 'A bed must be cleaned before it’s used again.')
    const { rows: [j] } = await db.query('SELECT by_id, status FROM jobs WHERE id = $1', [jobId])
    if (user.role !== 'support' && user.role !== 'admin' && j.by_id !== user.id) throw new HttpError(403, 'Only the person who asked, or the support team, can cancel this.')
  }
  const { rowCount } = await db.query(`UPDATE jobs SET status = $2, done_by = $3, done_at = now(), note = $4 WHERE id = $1 AND status IN ('open', 'taken')`, [jobId, done ? 'done' : 'cancelled', user.id, note])
  if (!rowCount) throw new HttpError(409, 'This is already finished.')
  if (found.equipment_id) await db.query(`UPDATE equipment SET working = true, problem = '' WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM jobs WHERE equipment_id = $1 AND kind = 'repair' AND status IN ('open', 'taken'))`, [found.equipment_id])
  if (found.bed_id) await db.query(`UPDATE beds SET state = 'ready', changed_at = now() WHERE id = $1 AND state = 'cleaning'`, [found.bed_id])
  return !!found.bed_id
})
export const serviced = (user: User, equipmentId: number, note: string) => tx(async (db) => {
  const { rows: [e] } = await db.query(
    `UPDATE equipment SET service_due = (current_date + make_interval(months => service_months))::date WHERE id = $1 AND archived_at IS NULL AND service_months IS NOT NULL RETURNING name, place`, [equipmentId])
  if (!e) throw new HttpError(409, 'This equipment has no service dates.')
  await db.query(`INSERT INTO jobs (kind, what, place, equipment_id, status, by_id, done_by, done_at, note) VALUES ('service', 'Service', $2, $1, 'done', $3, $3, now(), $4)`, [equipmentId, e.place, user.id, note])
})

export async function saveEquipment(equipmentId: number | null, e: z.infer<typeof equipmentBody>) {
  if (e.thingId && !(await pool.query('SELECT 1 FROM theatre_things WHERE id = $1 AND archived_at IS NULL', [e.thingId])).rowCount) throw new HttpError(404, 'That theatre or machine is no longer in the theatre plan.')
  const values = [e.name, e.place, e.serviceMonths, e.serviceDue, e.tests, e.thingId]
  const { rowCount } = equipmentId === null ? await pool.query('INSERT INTO equipment (name, place, service_months, service_due, tests, thing_id) VALUES ($1, $2, $3, $4, $5, $6)', values)
    : await pool.query('UPDATE equipment SET name = $1, place = $2, service_months = $3, service_due = $4, tests = $5, thing_id = $6 WHERE id = $7 AND archived_at IS NULL', [...values, equipmentId])
  if (!rowCount) throw new HttpError(404, 'That equipment is no longer on the list.')
}
export const removeEquipment = (equipmentId: number) => tx(async (db) => {
  await db.query('SELECT 1 FROM equipment WHERE id = $1 FOR UPDATE', [equipmentId])
  await db.query(`UPDATE jobs SET status = 'cancelled' WHERE equipment_id = $1 AND status IN ('open', 'taken')`, [equipmentId])
  await db.query('UPDATE equipment SET archived_at = now() WHERE id = $1', [equipmentId])
})
