// The public demo (DEMO_MODE=true) lets visitors try each role without a
// password. Anything that could break it for the next visitor is switched off.
import { randomBytes, randomInt } from 'node:crypto'
import { book, freeSlots } from './appointments.ts'
import { hashPassword, type User } from './auth.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'
import { addWalkIn } from './queue.ts'

export const DEMO_ROLES = ['patient', 'reception', 'doctor', 'lab', 'pharmacy', 'admin'] as const
export const SAMPLE_NAMES = [
  'Tomas Berg', 'Ines Costa', 'Hugo Lind', 'Mara Quist', 'Noel Abara', 'Yuki Sato', 'Priya Nair', 'Bilal Aziz',
  'Clara Voss', 'Idris Kone', 'Lucia Prieto', 'Owen Hart', 'Zara Iqbal', 'Mateo Silva', 'Anya Petrov', 'Hana Kim',
]

async function staffUser(role: string): Promise<{ user: User; version: number }> {
  const { rows: [row] } = await pool.query(
    'SELECT id, name, email, phone, role, token_version FROM users WHERE email = $1 AND active', [`${role}@demo.test`])
  if (!row) throw new HttpError(503, 'The demo isn’t ready. Try again in a minute.')
  const { token_version: version, ...user } = row
  return { user, version }
}

export async function demoUser(role: (typeof DEMO_ROLES)[number]): Promise<{ user: User; version: number }> {
  await tidy((await staffUser('reception')).user)
  if (role !== 'patient') return staffUser(role)
  // Everyone gets their own patient, so visitors don't share one ticket.
  const { rows: [user] } = await pool.query(
    `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'patient') RETURNING id, name, email, phone, role`,
    [`Guest ${randomInt(1000, 10_000)}`, `guest-${randomBytes(8).toString('hex')}@demo.invalid`, await hashPassword(randomBytes(24).toString('hex'))])
  return { user, version: 0 }
}

/** Reopens queues an earlier visitor left closed, and makes sure the doctor is in and someone is waiting. */
async function tidy(actor: User) {
  await pool.query(
    `UPDATE queues q SET status = 'open' WHERE status <> 'open'
     AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.queue_id = q.id AND a.action = 'status' AND a.at > now() - interval '30 minutes')`)
  await pool.query(`UPDATE queues SET arrived_on = current_date, late_on = NULL, late_minutes = 0 WHERE prefix = 'A' AND archived_at IS NULL AND arrived_on IS DISTINCT FROM current_date`)
  const { rows: [q] } = await pool.query(
    `SELECT q.id, (SELECT count(*) FROM tickets t WHERE t.queue_id = q.id AND t.day = current_date AND t.status = 'waiting' AND t.checked_in_at IS NOT NULL) AS waiting
     FROM queues q WHERE q.prefix = 'A' AND q.archived_at IS NULL AND q.status = 'open'`)
  const first = randomInt(SAMPLE_NAMES.length)
  for (let n = q ? q.waiting : 3; n < 3; n++) {
    await addWalkIn(actor, q.id, { name: SAMPLE_NAMES[(first + n) % SAMPLE_NAMES.length] })
      .catch((e) => { if (!(e instanceof HttpError)) throw e }) // full for today
  }

  // Times that visitors held and left are freed, and every doctor has a few bookings.
  await pool.query(
    `UPDATE appointments a SET status = 'cancelled' FROM users u WHERE u.id = a.patient_id AND u.email LIKE '%@demo.invalid' AND a.status = 'booked' AND a.created_at < now() - interval '3 hours'`)
  const { rows: doctors } = await pool.query(
    `SELECT q.id, (SELECT count(*) FROM appointments a WHERE a.queue_id = q.id AND a.status = 'booked' AND a.day BETWEEN current_date AND current_date + 1) AS booked
     FROM queues q WHERE q.prefix IN ('A', 'B', 'C') AND q.archived_at IS NULL AND q.book_from IS NOT NULL`)
  for (const d of doctors) {
    if (d.booked >= 4) continue
    const free = (await freeSlots(d.id)).slice(0, 2).flatMap((f) => f.times.map((time) => ({ day: f.day, time })))
    const { rows: known } = await pool.query(`SELECT patient_name AS name FROM appointments WHERE status = 'booked' AND day >= current_date`)
    const names = SAMPLE_NAMES.filter((n) => !known.some((k) => k.name === n))
    for (let n = d.booked; n < 4 && free.length && names.length; n++) {
      const [slot] = free.splice(randomInt(Math.min(free.length, 10)), 1)
      await book(actor, d.id, { patientId: null, name: names.splice(randomInt(names.length), 1)[0] }, slot)
        .catch((e) => { if (!(e instanceof HttpError) && e.code !== '23505') throw e }) // another visitor took it
    }
  }
}
