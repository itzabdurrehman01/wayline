// The people one account looks after. `null` always means the account's owner.
import type { User } from './auth.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'

export type Person = { memberId: number | null; name: string }
const MOST = 6

export async function findPerson(user: User, memberId: number | null | undefined): Promise<Person> {
  if (!memberId) return { memberId: null, name: user.name }
  const { rows: [m] } = await pool.query('SELECT id, name FROM members WHERE id = $1 AND owner_id = $2 AND archived_at IS NULL', [memberId, user.id])
  if (!m) throw new HttpError(404, 'That person is no longer on your account.')
  return { memberId: m.id, name: m.name }
}

export async function listPeople(user: User) {
  const { rows } = await pool.query(
    `SELECT p.id, p.name, (SELECT q.prefix || '-' || lpad(t.number::text, greatest(3, length(t.number::text)), '0') FROM tickets t JOIN queues q ON q.id = t.queue_id
              WHERE t.patient_id = $1 AND t.member_id IS NOT DISTINCT FROM p.id AND t.day = current_date AND t.status IN ('waiting', 'called', 'serving', 'skipped')) AS token
     FROM (SELECT NULL::int AS id, $2::text AS name UNION ALL SELECT id, name FROM members WHERE owner_id = $1 AND archived_at IS NULL) p ORDER BY p.id NULLS FIRST`, [user.id, user.name])
  return rows
}

export const addPerson = (user: User, name: string): Promise<number> => tx(async (db) => {
  await db.query('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [user.id])
  const { rows: [{ count }] } = await db.query('SELECT count(*) FROM members WHERE owner_id = $1 AND archived_at IS NULL', [user.id])
  if (count >= MOST) throw new HttpError(409, `You can look after up to ${MOST} people.`)
  return (await db.query('INSERT INTO members (owner_id, name) VALUES ($1, $2) RETURNING id', [user.id, name])).rows[0].id
})

export async function removePerson(user: User, memberId: number) {
  const { name } = await findPerson(user, memberId)
  const { rowCount } = await pool.query(
    `UPDATE members m SET archived_at = now() WHERE id = $1
     AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.member_id = m.id AND t.day = current_date AND t.status IN ('waiting', 'called', 'serving', 'skipped'))
     AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.member_id = m.id AND a.day >= current_date AND a.status = 'booked')`, [memberId])
  if (!rowCount) throw new HttpError(409, `${name} is in a queue or has an appointment. Leave or cancel it first.`)
}
