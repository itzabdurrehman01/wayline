// Fills an empty database with a demo hospital. Demo accounts only: every
// name is invented, and all of them share the password below.
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { hashPassword } from './auth.ts'
import { migrate, pool, tx } from './db.ts'
import { seedHistory } from './history.ts'

export const DEMO_PASSWORD = 'demo-pass-123'

const DEPARTMENTS = [
  { name: 'Outpatients', location: 'Ground floor', color: '#1D5FC4', selfJoin: true, kind: 'clinic', queues: [
    { name: 'Dr. Sana Malik', detail: 'General medicine', prefix: 'A', limit: 40, minutes: 10, rooms: ['Room 1'] },
    { name: 'Dr. Omar Reyes', detail: 'Children', prefix: 'B', limit: 40, minutes: 12, rooms: ['Room 2'] },
    { name: 'Dr. Lena Fischer', detail: 'Heart', prefix: 'C', limit: 25, minutes: 15, rooms: ['Room 3'] },
  ] },
  { name: 'Laboratory', location: 'First floor', color: '#B3246B', selfJoin: false, kind: 'lab', queues: [
    { name: 'Blood and samples', detail: 'Blood tests and sample drop-off', prefix: 'L', limit: 200, minutes: 5, rooms: ['Booth 1', 'Booth 2'] },
  ] },
  { name: 'Pharmacy', location: 'Main entrance', color: '#1A7A4C', selfJoin: false, kind: 'pharmacy', queues: [
    { name: 'Medicine collection', detail: 'Prescriptions', prefix: 'P', limit: 300, minutes: 4, rooms: ['Window 1', 'Window 2'] },
  ] },
]
const PEOPLE = [
  { name: 'Ada Admin', email: 'admin@demo.test', role: 'admin', prefixes: [] },
  { name: 'Remy Desk', email: 'reception@demo.test', role: 'reception', prefixes: [] },
  { name: 'Nour Aziz', email: 'nurse@demo.test', role: 'nurse', prefixes: [] },
  { name: 'Dr. Sana Malik', email: 'doctor@demo.test', role: 'staff', prefixes: ['A'] },
  { name: 'Dr. Omar Reyes', email: 'doctor2@demo.test', role: 'staff', prefixes: ['B'] },
  { name: 'Lou Tran', email: 'lab@demo.test', role: 'staff', prefixes: ['L'] },
  { name: 'Pia Novak', email: 'pharmacy@demo.test', role: 'staff', prefixes: ['P'] },
  { name: 'Pat Sample', email: 'patient@demo.test', role: 'patient', prefixes: [] },
]

export async function seed() {
  await migrate()
  await pool.query(
    `UPDATE hospital SET name = 'Harbour Road Hospital', address = '12 Harbour Road', phone = '555 0100', emergency = '555 0199',
       notice = 'Flu vaccines are given every morning at Outpatients. No appointment needed.' WHERE name = ''`)
  const hash = await hashPassword(DEMO_PASSWORD)
  return tx(async (db) => {
    if ((await db.query('SELECT 1 FROM departments LIMIT 1')).rowCount) {
      // Demo hospitals made before nurses existed get one too.
      await db.query(`INSERT INTO users (name, email, password_hash, role) SELECT 'Nour Aziz', 'nurse@demo.test', $1, 'nurse' WHERE EXISTS (SELECT 1 FROM users WHERE email = 'admin@demo.test') ON CONFLICT DO NOTHING`, [hash])
      return false
    }
    for (const d of DEPARTMENTS) {
      const { rows: [dep] } = await db.query('INSERT INTO departments (name, location, color, self_join, kind) VALUES ($1, $2, $3, $4, $5) RETURNING id', [d.name, d.location, d.color, d.selfJoin, d.kind])
      for (const q of d.queues) {
        const { rows: [queue] } = await db.query(
          `INSERT INTO queues (department_id, name, detail, prefix, daily_limit, default_minutes, qr_token) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [dep.id, q.name, q.detail, q.prefix, q.limit, q.minutes, randomBytes(16).toString('hex')])
        if (d.selfJoin) await db.query(`UPDATE queues SET book_from = '09:00', book_to = '17:00' WHERE id = $1`, [queue.id])
        await db.query('INSERT INTO counters (queue_id, name) SELECT $1, unnest($2::text[])', [queue.id, q.rooms])
        // Doctors see patients every day in the demo, so it works whenever you try it.
        if (d.selfJoin) await db.query(`INSERT INTO queue_hours SELECT $1, day, '00:00', '23:59' FROM generate_series(0, 6) day`, [queue.id])
      }
    }
    for (const p of PEOPLE) {
      const { rows: [u] } = await db.query('INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id', [p.name, p.email, hash, p.role])
      await db.query('INSERT INTO staff_queues SELECT $1, id FROM queues WHERE prefix = ANY($2)', [u.id, p.prefixes])
    }
    return true
  })
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await seed() ? 'Demo hospital added.' : 'The database already has data, so nothing was changed.')
  if (await seedHistory()) console.log('Invented past visits added for insights.')
  await pool.end()
}
