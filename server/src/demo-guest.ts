// Demo only. Gives each guest an invented past, so their record, charts and bills have something in them,
// and keeps a few patients' questions and medicine requests waiting for whoever plays the staff.
import { randomInt } from 'node:crypto'
import type { User } from './auth.ts'
import { chargeVisit } from './billing.ts'
import { pool, tx, type Db } from './db.ts'
import { answerQuestion, decideRepeat } from './requests.ts'
import { readResults } from './tests.ts'

type Past = {
  back: number; prefix: string; complaint: string; diagnosis: string; advice: string; vitals: [temperature: number, systolic: number, diastolic: number, pulse: number, oxygen: number, weight: number]
  tests: Record<string, Record<string, string>>; medicines: [name: string, dose: string, howOften: string, days: number, note: string][]
}
// One person getting better: high blood pressure and sugar, both coming down over ten months.
const STORY: Past[] = [
  { back: 296, prefix: 'A', complaint: 'Thirsty and tired', diagnosis: 'Type 2 diabetes, newly found', advice: 'Walk for 30 minutes a day, and leave out sugary drinks.', vitals: [36.8, 156, 98, 86, 98, 84.5],
    tests: { hba1c: { HbA1c: '8.4' }, sugar: { Glucose: '182' }, cholesterol: { 'Total cholesterol': '238', LDL: '152' } }, medicines: [['Metformin 500 mg', '1 tablet', 'Twice a day', 30, 'With meals']] },
  { back: 187, prefix: 'C', complaint: 'Blood pressure check', diagnosis: 'High blood pressure', advice: 'Less salt, and check your pressure at home each morning.', vitals: [36.6, 148, 94, 80, 97, 82.1],
    tests: { kidney: { Creatinine: '1.0', Urea: '31' }, cholesterol: { 'Total cholesterol': '211', LDL: '134' } }, medicines: [['Amlodipine 5 mg', '1 tablet', 'Once a day', 30, 'Same time each day']] },
  { back: 96, prefix: 'A', complaint: 'Diabetes review', diagnosis: 'Diabetes, improving', advice: 'Your sugar is better. Keep walking.', vitals: [36.7, 138, 88, 76, 98, 79.8],
    tests: { hba1c: { HbA1c: '7.1' }, sugar: { Glucose: '128' } }, medicines: [['Metformin 500 mg', '1 tablet', 'Twice a day', 30, 'With meals']] },
  { back: 24, prefix: 'A', complaint: 'Diabetes and blood pressure review', diagnosis: 'Diabetes and blood pressure under control', advice: 'Come back in three months. Bring your home readings.', vitals: [36.6, 126, 81, 72, 98, 77.9],
    tests: { hba1c: { HbA1c: '6.2' }, cholesterol: { 'Total cholesterol': '188', LDL: '117' }, kidney: { Creatinine: '0.9', Urea: '28' } }, medicines: [['Metformin 500 mg', '1 tablet', 'Twice a day', 30, 'With meals'], ['Amlodipine 5 mg', '1 tablet', 'Once a day', 30, 'Same time each day']] },
]

async function addPast(db: Db, user: { id: number; name: string }, story: Past[]) {
  const staff = Object.fromEntries((await db.query(`SELECT split_part(email, '@', 1) AS who, id FROM users WHERE email IN ('doctor@demo.test', 'nurse@demo.test', 'lab@demo.test', 'pharmacy@demo.test')`)).rows.map((r) => [r.who, r.id as number]))
  const queues = Object.fromEntries((await db.query(`SELECT prefix, id FROM queues WHERE prefix IN ('A', 'C', 'L', 'P') AND archived_at IS NULL`)).rows.map((r) => [r.prefix, r.id as number]))
  if (!staff.doctor || !queues.A || !queues.L || !queues.P) return
  const { rows: [file] } = await db.query(
    `INSERT INTO patient_files (owner_id, name, born, sex, blood_group) VALUES ($1, $2, current_date - 18700, $3, $4)
     ON CONFLICT (owner_id, coalesce(member_id, 0)) WHERE owner_id IS NOT NULL DO UPDATE SET born = EXCLUDED.born RETURNING id`, [user.id, user.name, randomInt(2) ? 'female' : 'male', ['A+', 'B+', 'O+', 'AB+'][randomInt(4)]])
  await db.query(`INSERT INTO health_notes (file_id, kind, name, detail, added_by) VALUES ($1, 'allergy', 'Penicillin', 'Rash', $2), ($1, 'condition', 'Type 2 diabetes', '', $2)`, [file.id, staff.doctor])
  for (const p of story) {
    const start = `current_date - ${p.back + randomInt(3)} + time '09:00' + make_interval(mins => ${randomInt(150)})`
    const { rows: [v] } = await db.query(`INSERT INTO visits (patient_id, patient_name, day, file_id, created_at) SELECT $1, $2, s::date, $3, s FROM (SELECT (${start})::timestamptz AS s) x RETURNING id, created_at`, [user.id, user.name, file.id])
    // Numbers no real line reaches, so these never take someone's place.
    const ticket = async (queue: number, from: number, advice: string | null) => (await db.query(
      `INSERT INTO tickets (visit_id, patient_id, queue_id, day, number, status, joined_at, checked_in_at, called_at, started_at, finished_at, advice)
       SELECT $1, $2, $3, $4::timestamptz::date, 100000 + $1, 'done', s, s, s + interval '14 minutes', s + interval '15 minutes', s + interval '24 minutes', $6 FROM (SELECT $4::timestamptz + make_interval(mins => $5) AS s) x RETURNING id`,
      [v.id, user.id, queue, v.created_at, from, advice])).rows[0].id as number
    const seen = await ticket(queues[p.prefix] ?? queues.A, 0, p.advice)
    if (Object.keys(p.tests).length) await ticket(queues.L, 26, null)
    await ticket(queues.P, 55, null)
    await db.query('INSERT INTO vitals (visit_id, by_id, at, temperature, systolic, diastolic, pulse, oxygen, weight) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [v.id, staff.nurse, v.created_at, ...p.vitals])
    await db.query('INSERT INTO consultations (ticket_id, visit_id, by_id, updated_at, complaint, diagnosis) VALUES ($1, $2, $3, $4, $5, $6)', [seen, v.id, staff.doctor, v.created_at, p.complaint, p.diagnosis])
    for (const [test, values] of Object.entries(p.tests)) await db.query(
      `INSERT INTO lab_orders (visit_id, ticket_id, by_id, at, test, status, results, done_by, done_at, read_by, read_at) VALUES ($1, $2, $3, $4, $5, 'done', $6, $7, $4::timestamptz + interval '50 minutes', $3, $4::timestamptz + interval '2 hours')`,
      [v.id, seen, staff.doctor, v.created_at, test, JSON.stringify(readResults(test, values)), staff.lab])
    for (const m of p.medicines) await db.query(
      `INSERT INTO prescriptions (visit_id, ticket_id, by_id, at, medicine, dose, how_often, days, note, status, handled_by, handled_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'given', $10, $4::timestamptz + interval '75 minutes')`,
      [v.id, seen, staff.doctor, v.created_at, ...m, staff.pharmacy])
    await db.query('INSERT INTO file_views (file_id, user_id, at) VALUES ($1, $2, $3), ($1, $4, $3)', [file.id, staff.nurse, v.created_at, staff.doctor])
    await chargeVisit(db, v.id)
    await db.query(
      `INSERT INTO payments (bill_id, kind, method, amount, at, key) SELECT m.bill_id, 'payment', 'card', m.due, $2::timestamptz + interval '80 minutes', 'sample' FROM bill_totals m WHERE m.visit_id = $1 AND m.due > 0`, [v.id, v.created_at])
  }
}

export const guestPast = (user: { id: number; name: string }) => tx(async (db) => {
  await addPast(db, user, STORY)
  // Three weeks of readings from home, settling slowly, as the last visit asked for.
  await db.query(
    `INSERT INTO home_readings (file_id, by_id, at, systolic, diastolic, pulse, sugar, fasting)
     SELECT f.id, $1, current_date - n + time '07:30', CASE WHEN n % 4 <> 0 THEN 122 + n / 2 + n % 3 * 2 END, CASE WHEN n % 4 <> 0 THEN 78 + n / 3 END, CASE WHEN n % 4 <> 0 THEN 70 + n % 5 END, CASE WHEN n % 4 = 0 THEN 108 + n + n % 3 END, CASE WHEN n % 4 = 0 THEN true END
     FROM patient_files f, generate_series(1, 21, 1) n WHERE f.owner_id = $1 AND f.member_id IS NULL AND n % 3 <> 1`, [user.id])
  // Most doses of the last week, so the list looks like a real one.
  await db.query(
    `INSERT INTO dose_ticks (prescription_id, day, slot) SELECT p.id, current_date - n, s FROM prescriptions p JOIN visits v ON v.id = p.visit_id, generate_series(1, 6) n, unnest(ARRAY['morning', 'evening']) s
     WHERE v.patient_id = $1 AND v.day > current_date - 28 AND (s = 'morning' OR p.how_often = 'Twice a day') AND NOT (n = 3 AND s = 'evening') ON CONFLICT DO NOTHING`, [user.id])
  await db.query(
    `INSERT INTO questions (user_id, topic, text, at, answer, answered_by, answered_at) SELECT $1, 'visit', 'Do I need to come fasting for my next blood test?', now() - interval '20 days', 'Yes, please. Have nothing but water for eight hours before it.', id, now() - interval '20 days' + interval '35 minutes' FROM users WHERE email = 'reception@demo.test'`, [user.id])
})

const ASKERS: [name: string, topic: string, text: string][] = [
  ['Salma Noor (sample)', 'complaint', 'I waited almost two hours last Tuesday and nobody told us the doctor was late. Please send a message next time.'],
  ['Imran Shah (sample)', 'bill', 'My bill shows two blood tests, but I only had one. Can someone check it?'],
  ['Farah Siddiq (sample)', 'visit', 'My mother uses a wheelchair. Is there a lift to the second floor?'],
  ['Bilal Aziz (sample)', 'thanks', 'The nurse in the children’s ward was very kind to my son. Thank you.'],
]
/** Makes sure some questions and medicine requests from sample patients are waiting. */
export async function fillRequests() {
  const { rows: [now] } = await pool.query(
    `SELECT (SELECT count(*) FROM questions q JOIN users u ON u.id = q.user_id WHERE q.answered_at IS NULL AND u.email LIKE 'sample-%@demo.invalid') AS questions,
            (SELECT count(*) FROM repeat_requests r JOIN users u ON u.id = r.user_id WHERE r.status = 'asked' AND u.email LIKE 'sample-%@demo.invalid') AS repeats`)
  if (now.questions >= 2 && now.repeats >= 1) return
  for (const [i, [name, topic, text]] of ASKERS.entries()) {
    const user = await tx(async (db) => {
      // Nobody can log in as these: no password matches, and the account isn't active.
      const { rows: [made] } = await db.query(`INSERT INTO users (name, email, password_hash, role, active) VALUES ($1, $2, 'none', 'patient', false) ON CONFLICT (email) DO NOTHING RETURNING id, name`, [name, `sample-${i}@demo.invalid`])
      if (made) await addPast(db, made, STORY.slice(i % 2 ? 2 : 3))
      return made ?? (await db.query('SELECT id, name FROM users WHERE email = $1', [`sample-${i}@demo.invalid`])).rows[0]
    })
    if (now.questions < 2) await pool.query(
      `INSERT INTO questions (user_id, topic, text, at) SELECT $1, $2, $3, now() - make_interval(mins => $4) WHERE NOT EXISTS (SELECT 1 FROM questions WHERE user_id = $1 AND answered_at IS NULL)`, [user.id, topic, text, 25 + i * 40])
    if (now.repeats < 1 && i < 3) await pool.query(
      `INSERT INTO repeat_requests (prescription_id, queue_id, user_id, note, at) SELECT p.id, t.queue_id, $1, $2, now() - make_interval(mins => $3) FROM prescriptions p JOIN visits v ON v.id = p.visit_id JOIN tickets t ON t.id = p.ticket_id
       WHERE v.patient_id = $1 AND p.medicine = $4 ORDER BY p.id DESC LIMIT 1 ON CONFLICT DO NOTHING`, [user.id, ['Four tablets left.', '', 'I’m travelling next week.'][i], 30 + i * 55, i === 1 ? 'Amlodipine 5 mg' : 'Metformin 500 mg'])
  }
}

const REPLIES: Record<string, string> = {
  complaint: 'Thank you for telling us. We’re sorry, and we’ve passed this to the administrator.', bill: 'We’ve asked the cashier to check your bill. If something is wrong, they’ll put it right.', thanks: 'Thank you. We’ll tell the team.',
}
/** When nobody plays the staff, a guest still gets an answer after a minute and a half. */
export async function answerGuests(): Promise<number[]> {
  const old = `u.email LIKE 'guest-%@demo.invalid' AND`
  const { rows: [q] } = await pool.query(`SELECT q.id, q.topic, (SELECT id FROM users WHERE email = 'reception@demo.test') AS staff FROM questions q JOIN users u ON u.id = q.user_id WHERE ${old} q.answered_at IS NULL AND q.at < now() - interval '90 seconds' ORDER BY q.id LIMIT 1`)
  const { rows: [r] } = await pool.query(`SELECT r.id, (SELECT min(s.user_id) FROM staff_queues s WHERE s.queue_id = r.queue_id) AS staff FROM repeat_requests r JOIN users u ON u.id = r.user_id WHERE ${old} r.status = 'asked' AND r.at < now() - interval '90 seconds' ORDER BY r.id LIMIT 1`)
  const owners: number[] = []
  if (q?.staff) owners.push(await answerQuestion({ id: q.staff } as User, q.id, `${REPLIES[q.topic] ?? 'Thank you for asking. Reception has read this and will help you when you arrive.'} (An automatic answer in this demo.)`))
  if (r?.staff) owners.push((await decideRepeat({ id: r.staff } as User, r.id, { yes: true, reply: 'Same dose as before. Book a review if anything changes.' })).owner)
  return owners
}
