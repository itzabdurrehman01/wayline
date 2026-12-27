// Keeps the sample hospital (DEMO_MODE=true) lively. Its people are invented, and nobody can log in as them.
import { randomInt } from 'node:crypto'
import { book, freeSlots } from './appointments.ts'
import type { User } from './auth.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'
import { addSample, SAMPLE_NAMES } from './demo-care.ts'
import { fillFamilies } from './demo-family.ts'
import { fillRequests } from './demo-guest.ts'
import { tidyHouse } from './demo-house.ts'

/** Reopens queues left closed, and makes sure the doctor is in and someone is waiting. */
export async function tidy(actor: User) {
  await tidyHouse(actor)
  await fillRequests()
  await fillFamilies(actor)
  await pool.query(
    `UPDATE queues q SET status = 'open' WHERE status <> 'open'
     AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.queue_id = q.id AND a.action = 'status' AND a.at > now() - interval '30 minutes')`)
  await pool.query(`UPDATE queues SET arrived_on = current_date, late_on = NULL, late_minutes = 0 WHERE prefix = 'A' AND archived_at IS NULL AND arrived_on IS DISTINCT FROM current_date`)
  const { rows: [q] } = await pool.query(
    `SELECT q.id, (SELECT count(*) FROM tickets t WHERE t.queue_id = q.id AND t.day = current_date AND t.status = 'waiting' AND t.checked_in_at IS NOT NULL) AS waiting
     FROM queues q WHERE q.prefix = 'A' AND q.archived_at IS NULL AND q.status = 'open'`)
  for (let n = q ? q.waiting : 3; n < 3; n++) {
    await addSample(actor, q.id)
      .catch((e) => { if (!(e instanceof HttpError)) throw e }) // full for today
  }

  // Every doctor has a few bookings.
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
      const name = names.splice(randomInt(names.length), 1)[0]
      const { rows: [file] } = await pool.query('SELECT id FROM patient_files WHERE owner_id IS NULL AND name = $1 ORDER BY id LIMIT 1', [name])
      await book(actor, d.id, { patientId: null, name, fileId: file?.id }, slot)
        .catch((e) => { if (!(e instanceof HttpError) && e.code !== '23505') throw e }) // someone took it
    }
  }
}
