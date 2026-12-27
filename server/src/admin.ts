import { randomBytes } from 'node:crypto'
import type pg from 'pg'
import { z } from 'zod'
import { changedDays } from './appointments.ts'
import { hashPassword, type User } from './auth.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'
import { hospitalSetup } from './hospital.ts'
import { ALL, canOf, PERMISSIONS, savePermissions } from './permissions.ts'
import { listBranches } from './branches.ts'
import { email, id, name, password, time } from './validate.ts'

export const departmentBody = z.object({
  name, location: z.string().trim().min(1, 'Enter a location.').max(80),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/), selfJoin: z.boolean(), kind: z.enum(['clinic', 'lab', 'pharmacy', 'imaging']).default('clinic'), emergency: z.boolean().default(false),
  branchId: id.nullish(), // left out: the first branch, or where it is now
}).refine((d) => !d.emergency || (d.kind === 'clinic' && !d.selfJoin), 'An emergency department is where doctors see patients, and people can’t join it from the app.')
export const queueBody = z.object({
  departmentId: id, name, detail: z.string().trim().max(80).default(''),
  prefix: z.string().trim().toUpperCase().regex(/^[A-Z]{1,3}$/, 'Use 1 to 3 letters for the token letters.'),
  dailyLimit: z.number().int().min(1).max(1000), minutes: z.number().min(1).max(240),
  rooms: z.array(z.object({ id: id.optional(), name: z.string().trim().min(1, 'Enter a name for each room.').max(40) })).min(1, 'Add at least one room.').max(20),
  hours: z.array(z.object({ weekday: z.number().int().min(0).max(6), opens: time, closes: time })
    .refine((h) => h.closes > h.opens, 'Closing time must be after opening time.')).max(7).default([]),
  rota: z.boolean().default(false), // hours come from the rota instead of `hours`
  video: z.boolean().default(false), // appointments can be by video
  booking: z.object({ from: time, to: time, minutes: z.number().int().min(5).max(240) })
    .refine((b) => b.to > b.from, 'The last appointment must be after the first.').nullable().default(null),
})
export const staffBody = z.object({
  can: z.array(z.string().max(30)).max(30).optional(),
  name, email, role: z.enum(['reception', 'nurse', 'cashier', 'staff', 'support', 'admin']), queueIds: z.array(id).max(50),
  password: password.optional().or(z.literal('').transform(() => undefined)),
})

const ACTIVE = `('waiting', 'called', 'serving', 'skipped')`

export async function readSetup() {
  const { rows: departments } = await pool.query(
    `SELECT id, name, location, color, self_join AS "selfJoin", kind, emergency, branch_id AS "branchId" FROM departments WHERE archived_at IS NULL ORDER BY id`)
  const { rows: queues } = await pool.query(
    `SELECT q.id, q.department_id AS "departmentId", q.name, q.detail, q.prefix, q.daily_limit AS "dailyLimit", q.default_minutes AS minutes, q.rota,
       CASE WHEN q.book_from IS NOT NULL THEN json_build_object('from', to_char(q.book_from, 'HH24:MI'), 'to', to_char(q.book_to, 'HH24:MI'), 'minutes', q.slot_minutes) END AS booking, q.video,
       (SELECT coalesce(json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY c.id), '[]') FROM counters c WHERE c.queue_id = q.id AND c.archived_at IS NULL) AS rooms,
       (SELECT coalesce(json_agg(json_build_object('weekday', h.weekday, 'opens', to_char(h.opens, 'HH24:MI'), 'closes', to_char(h.closes, 'HH24:MI')) ORDER BY h.weekday), '[]')
        FROM queue_hours h WHERE h.queue_id = q.id) AS hours
     FROM queues q WHERE q.archived_at IS NULL ORDER BY q.department_id, q.id`)
  const { rows: people } = await pool.query(
    `SELECT u.id, u.name, u.email, u.role, u.totp_on_at IS NOT NULL AS "twoStep", (SELECT json_object_agg(p.permission, p.allowed) FROM permissions p WHERE p.user_id = u.id) AS changes, coalesce(array_agg(q.id ORDER BY q.id) FILTER (WHERE q.id IS NOT NULL), '{}') AS "queueIds"
     FROM users u LEFT JOIN staff_queues s ON s.user_id = u.id LEFT JOIN queues q ON q.id = s.queue_id AND q.archived_at IS NULL
     WHERE u.role <> 'patient' AND u.active GROUP BY u.id ORDER BY u.name`)
  return {
    departments, queues, people: people.map(({ changes, ...p }) => ({ ...p, can: canOf(p.role, changes) })), days: await changedDays(), hospital: await hospitalSetup(),
    branches: await listBranches(), permissions: ALL.map((key) => ({ key, ...PERMISSIONS[key] })),
  }
}

const need = (rowCount: number | null, what: string) => { if (!rowCount) throw new HttpError(404, `That ${what} no longer exists.`) }

export async function saveDepartment(departmentId: number | null, b: z.infer<typeof departmentBody>): Promise<number> {
  const values = [b.name, b.location, b.color, b.selfJoin, b.kind, b.emergency, b.branchId ?? null]
  if (b.branchId) need((await pool.query('SELECT 1 FROM branches WHERE id = $1 AND archived_at IS NULL', [b.branchId])).rowCount, 'branch')
  const { rows, rowCount } = departmentId === null
    ? await pool.query('INSERT INTO departments (name, location, color, self_join, kind, emergency, branch_id) VALUES ($1, $2, $3, $4, $5, $6, coalesce($7, first_branch())) RETURNING id', values)
    : await pool.query('UPDATE departments SET name = $1, location = $2, color = $3, self_join = $4, kind = $5, emergency = $6, branch_id = coalesce($7, branch_id) WHERE id = $8 AND archived_at IS NULL RETURNING id', [...values, departmentId])
  need(rowCount, 'department')
  return rows[0].id
}

export const removeDepartment = (departmentId: number) => tx(async (db) => {
  need((await db.query('SELECT 1 FROM departments WHERE id = $1 AND archived_at IS NULL FOR UPDATE', [departmentId])).rowCount, 'department')
  const { rowCount } = await db.query('SELECT 1 FROM queues WHERE department_id = $1 AND archived_at IS NULL', [departmentId])
  if (rowCount) throw new HttpError(409, 'Remove or move this department’s queues first.')
  await db.query('UPDATE departments SET archived_at = now() WHERE id = $1', [departmentId])
})

async function saveRooms(db: pg.PoolClient, queueId: number, rooms: { id?: number; name: string }[]) {
  const { rows: existing } = await db.query('SELECT id FROM counters WHERE queue_id = $1 AND archived_at IS NULL', [queueId])
  const kept = rooms.flatMap((r) => r.id ?? [])
  if (kept.some((k) => !existing.some((e) => e.id === k))) throw new HttpError(409, 'The rooms changed while you were editing. Close this and try again.')
  const removed = existing.map((e) => e.id).filter((e) => !kept.includes(e))
  const { rows: [busy] } = await db.query(
    `SELECT c.name FROM tickets t JOIN counters c ON c.id = t.counter_id WHERE c.id = ANY($1) AND t.day = current_date AND t.status IN ('called', 'serving')`, [removed])
  if (busy) throw new HttpError(409, `${busy.name} has a patient in it. Finish with them before removing the room.`)
  await db.query('UPDATE counters SET archived_at = now() WHERE id = ANY($1)', [removed])
  // Renamed in two steps so that swapping two names doesn't clash halfway.
  await db.query(`UPDATE counters SET name = 'renaming-' || id WHERE id = ANY($1)`, [kept])
  for (const r of rooms) {
    if (r.id) await db.query('UPDATE counters SET name = $2 WHERE id = $1', [r.id, r.name])
    else await db.query('INSERT INTO counters (queue_id, name) VALUES ($1, $2)', [queueId, r.name])
  }
}

export const saveQueue = (queueId: number | null, b: z.infer<typeof queueBody>): Promise<number> => tx(async (db) => {
  const { rowCount: department } = await db.query('SELECT 1 FROM departments WHERE id = $1 AND archived_at IS NULL FOR SHARE', [b.departmentId])
  need(department, 'department')
  const values = [b.departmentId, b.name, b.detail, b.prefix, b.dailyLimit, b.minutes, b.booking?.from ?? null, b.booking?.to ?? null, b.booking?.minutes ?? 30, b.rota, !!b.booking && b.video]
  const { rows, rowCount } = queueId === null
    ? await db.query(`INSERT INTO queues (department_id, name, detail, prefix, daily_limit, default_minutes, book_from, book_to, slot_minutes, rota, video, qr_token) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [...values, randomBytes(16).toString('hex')])
    : await db.query(`UPDATE queues SET department_id = $1, name = $2, detail = $3, prefix = $4, daily_limit = $5, default_minutes = $6,
        book_from = $7, book_to = $8, slot_minutes = $9, rota = $10, video = $11 WHERE id = $12 AND archived_at IS NULL RETURNING id`, [...values, queueId])
  need(rowCount, 'queue')
  const saved: number = rows[0].id
  await saveRooms(db, saved, b.rooms)
  await db.query('DELETE FROM queue_hours WHERE queue_id = $1', [saved])
  for (const h of b.hours) await db.query('INSERT INTO queue_hours VALUES ($1, $2, $3, $4)', [saved, h.weekday, h.opens, h.closes])
  return saved
})

export const removeQueue = (queueId: number) => tx(async (db) => {
  need((await db.query('SELECT 1 FROM queues WHERE id = $1 AND archived_at IS NULL FOR UPDATE', [queueId])).rowCount, 'queue')
  const { rows: [{ count }] } = await db.query(`SELECT count(*) FROM tickets WHERE queue_id = $1 AND day = current_date AND status IN ${ACTIVE}`, [queueId])
  if (count) throw new HttpError(409, `${count} ${count === 1 ? 'patient is' : 'patients are'} still in this queue. Close it to new patients and finish with them first.`)
  const { rows: [{ booked }] } = await db.query(`SELECT count(*) AS booked FROM appointments WHERE queue_id = $1 AND status = 'booked' AND day >= current_date`, [queueId])
  if (booked) throw new HttpError(409, `${booked} ${booked === 1 ? 'appointment is' : 'appointments are'} booked here. Cancel them on the queue’s page first.`)
  await db.query('DELETE FROM work_shifts WHERE queue_id = $1 AND starts_at > now()', [queueId])
  await db.query('UPDATE queues SET archived_at = now() WHERE id = $1', [queueId])
  await db.query('DELETE FROM staff_queues WHERE queue_id = $1', [queueId])
})

/** After someone's work changes, shifts they can no longer do are left open for a colleague. */
async function freeShifts(db: pg.PoolClient, userId: number) {
  const { rows } = await db.query(
    `UPDATE work_shifts s SET user_id = NULL, changed_at = now() FROM users u WHERE u.id = $1 AND s.user_id = u.id AND s.starts_at > now()
       AND (NOT u.active OR u.role <> s.role OR (s.queue_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM staff_queues x WHERE x.user_id = u.id AND x.queue_id = s.queue_id)))
     RETURNING (SELECT q.rota FROM queues q WHERE q.id = s.queue_id) AS follows`, [userId])
  // Patients may be booked in these hours, and only the rota can tell them.
  if (rows.some((r) => r.follows)) throw new HttpError(409, 'They still have shifts that patients can book into. Give those to someone else on the rota first.')
}

/** `signedOut` is true when the change must end the person's open sessions. */
export async function saveStaff(actor: User, userId: number | null, b: z.infer<typeof staffBody>): Promise<{ id: number; signedOut: boolean }> {
  if (userId === null && !b.password) throw new HttpError(400, 'Enter a first password.')
  if (userId === actor.id && b.role !== 'admin') throw new HttpError(409, 'You can’t remove your own administrator access. Ask another administrator.')
  const hash = b.password ? await hashPassword(b.password) : null
  return tx(async (db) => {
    const { rows, rowCount } = userId === null
      ? await db.query('INSERT INTO users (name, email, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING id', [b.name, b.email, b.role, hash])
      : await db.query(
          `UPDATE users SET name = $1, email = $2, role = $3, password_hash = coalesce($4, password_hash),
             token_version = token_version + CASE WHEN $4::text IS NULL THEN 0 ELSE 1 END
           WHERE id = $5 AND active AND role <> 'patient' RETURNING id`, [b.name, b.email, b.role, hash, userId])
    need(rowCount, 'staff member')
    const saved: number = rows[0].id
    await db.query('DELETE FROM staff_queues WHERE user_id = $1', [saved])
    if (b.role === 'staff') await db.query('INSERT INTO staff_queues SELECT $1, id FROM queues WHERE id = ANY($2) AND archived_at IS NULL', [saved, b.queueIds])
    if (b.can) await savePermissions(db as never, saved, b.role, b.can)
    await freeShifts(db, saved)
    return { id: saved, signedOut: userId !== null && !!hash }
  })
}

export async function removeStaff(actor: User, userId: number) {
  if (userId === actor.id) throw new HttpError(409, 'You can’t remove your own account. Ask another administrator.')
  // The address is freed so the person can be added again, or join as a patient.
  await tx(async (db) => {
    const { rowCount } = await db.query(
      `UPDATE users SET active = false, token_version = token_version + 1, email = 'removed-' || id || ':' || email
       WHERE id = $1 AND active AND role <> 'patient'`, [userId])
    need(rowCount, 'staff member')
    await freeShifts(db, userId)
  })
}
