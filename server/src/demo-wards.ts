// Demo only. An invented emergency department and two wards, kept busy enough to explore.
import { randomBytes } from 'node:crypto'
import type { User } from './auth.ts'
import { SAMPLE_NAMES } from './demo-care.ts'
import { pool, tx, type Db } from './db.ts'
import { HttpError } from './errors.ts'
import { endOperation, bookOperation } from './theatre.ts'
import { triage } from './triage.ts'
import { finishTask, leaveHospital, placeInBed, recordDose, setBed } from './wards.ts'

const URDU: Record<string, string> = {
  'Emergency': 'ایمرجنسی', 'Emergency care': 'ایمرجنسی', 'Open day and night': 'دن رات کھلا', 'Back entrance': 'پچھلا دروازہ', 'Bay 1': 'بے 1', 'Bay 2': 'بے 2',
  'General ward': 'جنرل وارڈ', 'Surgical ward': 'سرجیکل وارڈ', 'Second floor': 'دوسری منزل', 'Third floor': 'تیسری منزل',
}
/** Added once, and only to the demo hospital. */
export async function seedWards(db: Db, passwordHash: string) {
  if ((await db.query(`SELECT 1 FROM wards UNION ALL SELECT 1 FROM departments WHERE emergency UNION ALL SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'admin@demo.test') LIMIT 1`)).rowCount) return
  const { rows: [d] } = await db.query(`INSERT INTO departments (name, location, color, self_join, kind, emergency) VALUES ('Emergency', 'Back entrance', '#B8430B', false, 'clinic', true) RETURNING id`)
  const { rows: [q] } = await db.query(
    `INSERT INTO queues (department_id, name, detail, prefix, daily_limit, default_minutes, qr_token) VALUES ($1, 'Emergency care', 'Open day and night', 'E', 400, 15, $2) RETURNING id`, [d.id, randomBytes(16).toString('hex')])
  await db.query(`INSERT INTO counters (queue_id, name) VALUES ($1, 'Bay 1'), ($1, 'Bay 2')`, [q.id])
  for (const [name, email, prefix] of [['Dr. Tariq Mehmood', 'emergency@demo.test', 'E'], ['Dr. Amna Siddiqui', 'doctor3@demo.test', 'C']]) await db.query(
    `WITH u AS (INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'staff') ON CONFLICT DO NOTHING RETURNING id) INSERT INTO staff_queues SELECT u.id, q.id FROM u, queues q WHERE q.prefix = $4 AND q.archived_at IS NULL`, [name, email, passwordHash, prefix])
  for (const [name, location, beds, price] of [['General ward', 'Second floor', 8, 225000], ['Surgical ward', 'Third floor', 6, 350000]] as const) {
    const { rows: [w] } = await db.query('INSERT INTO wards (name, location) VALUES ($1, $2) RETURNING id', [name, location])
    await db.query(`INSERT INTO beds (ward_id, name) SELECT $1, 'Bed ' || n FROM generate_series(1, $2::int) n`, [w.id, beds])
    await db.query(`INSERT INTO services (kind, ref, name, price) VALUES ('bed', $1, $2, $3) ON CONFLICT DO NOTHING`, [String(w.id), name, price])
  }
  await db.query(`INSERT INTO services (kind, ref, name, price) SELECT 'consultation', $1, 'Emergency care', 125000 ON CONFLICT DO NOTHING`, [String(q.id)])
  await db.query(`INSERT INTO services (kind, ref, name, price) VALUES ('other', 'appendix removal', 'Appendix removal', 4500000), ('other', 'hernia repair', 'Hernia repair', 3750000), ('other', 'gallbladder removal', 'Gallbladder removal', 5250000) ON CONFLICT DO NOTHING`)
  await db.query(`INSERT INTO theatre_things (kind, name) VALUES ('theatre', 'Theatre 1'), ('theatre', 'Theatre 2'), ('equipment', 'Keyhole camera'), ('equipment', 'X-ray arm'), ('equipment', 'Heart-lung machine')`)
  await db.query('INSERT INTO wordings SELECT * FROM unnest($1::text[], $2::text[]) ON CONFLICT DO NOTHING', [Object.keys(URDU), Object.values(URDU)])
}

const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]
type Case = { ward: string; reason: string; note: string; medicines: [string, string, number, string][]; needed?: [string, string, number]; tasks: [string, number, number | null][]; operation?: string; diagnosis: string; treatment: string; home: string; advice: string }
const CASES: Case[] = [
  { ward: 'General ward', reason: 'Pneumonia, needs oxygen', note: 'Breathing easier than yesterday. Watch the oxygen level overnight.', medicines: [['Ceftriaxone 1 g', '1 injection', 24, 'Slowly, over 30 minutes']], needed: ['Paracetamol 500 mg', '2 tablets', 6], tasks: [['Check oxygen and temperature', 15, 4]], diagnosis: 'Pneumonia', treatment: 'Oxygen for two days and antibiotics by injection. Breathing back to normal.', home: 'Finish the antibiotic tablets, twice a day for five days.', advice: 'Rest at home for a week. Come back at once if breathing gets harder.' },
  { ward: 'General ward', reason: 'High blood sugar, needs a drip', note: 'Sugar coming down. Check it before each meal.', medicines: [['Metformin 500 mg', '1 tablet', 12, 'With meals']], tasks: [['Check blood sugar', 40, 6], ['Weigh the patient', 100, 24]], diagnosis: 'High blood sugar', treatment: 'Fluids by drip and new medicine doses. Sugar now steady.', home: 'Metformin 500 mg twice a day, with meals.', advice: 'Check your sugar each morning and write it down.' },
  { ward: 'General ward', reason: 'Dehydrated after a stomach infection', note: 'Drinking a little. Drip can stop when they manage a full glass.', medicines: [['Ondansetron 4 mg', '1 tablet', 8, '']], tasks: [['Note how much they drink', -75, 4]], diagnosis: 'Stomach infection', treatment: 'Fluids by drip for a day.', home: 'None.', advice: 'Small sips often, and plain food for two days.' },
  { ward: 'Surgical ward', reason: 'Appendix infection, needs an operation', note: 'Nothing to eat or drink before the operation.', medicines: [['Metronidazole 500 mg', '1 injection', 8, '']], needed: ['Morphine 5 mg', '1 injection', 4], tasks: [['Check the consent form is signed', 30, null]], operation: 'Appendix removal', diagnosis: 'Appendix infection', treatment: 'Appendix removed by keyhole surgery. No problems afterwards.', home: 'Paracetamol 500 mg, every 6 hours if needed.', advice: 'No lifting for two weeks. Keep the wound dry for three days.' },
  { ward: 'Surgical ward', reason: 'Recovering after hernia repair', note: 'Walked to the bathroom with help. Change the dressing tomorrow morning.', medicines: [['Ibuprofen 400 mg', '1 tablet', 8, 'With food']], tasks: [['Look at the wound', 60, 8]], diagnosis: 'Hernia', treatment: 'Hernia repaired. Healing well.', home: 'Ibuprofen 400 mg three times a day for five days, with food.', advice: 'Walk a little each day. No heavy lifting for six weeks.' },
]
const hourText = (h: number) => `${String(((h % 24) + 24) % 24).padStart(2, '0')}:00`

/** Admits one invented person, as the doctors and nurses would have earlier today. */
async function admitSample() {
  await tx(async (db) => {
    const { rows: [who] } = await db.query(
      `SELECT n.name, (SELECT id FROM patient_files f WHERE f.owner_id IS NULL AND f.name = n.name ORDER BY id LIMIT 1) AS file FROM unnest($1::text[]) n(name)
       WHERE NOT EXISTS (SELECT 1 FROM stays s JOIN patient_files f ON f.id = s.file_id WHERE f.name = n.name AND s.status IN ('waiting', 'in'))
         AND NOT EXISTS (SELECT 1 FROM visits v JOIN tickets t ON t.visit_id = v.id WHERE v.day = current_date AND v.patient_name = n.name AND t.status IN ('waiting', 'called', 'serving', 'skipped')) ORDER BY random() LIMIT 1`, [SAMPLE_NAMES])
    const { rows: used } = await db.query(`SELECT reason FROM stays WHERE status IN ('waiting', 'in')`)
    const least = Math.min(...CASES.map((c) => used.filter((u) => u.reason === c.reason).length))
    const c = pick(CASES.filter((c) => used.filter((u) => u.reason === c.reason).length === least))
    const { rows: [bed] } = await db.query(
      `SELECT b.id, b.ward_id FROM beds b JOIN wards w ON w.id = b.ward_id WHERE w.name = $1 AND b.archived_at IS NULL AND w.archived_at IS NULL AND b.state = 'ready' AND NOT EXISTS (SELECT 1 FROM bed_uses u WHERE u.bed_id = b.id AND u.to_at IS NULL) ORDER BY b.id LIMIT 1 FOR UPDATE OF b SKIP LOCKED`, [c.ward])
    const { rows: people } = await db.query(`SELECT id, email FROM users WHERE email IN ('doctor@demo.test', 'doctor3@demo.test', 'emergency@demo.test', 'nurse@demo.test') AND active`)
    const person = (email: string) => people.find((p) => p.email === `${email}@demo.test`)?.id
    const nurse = person('nurse'), doctor = c.operation ? person('doctor') : person(pick(['doctor', 'doctor', 'emergency']))
    if (!who || !bed || !nurse || !doctor) return
    const file = who.file ?? (await db.query(
      `INSERT INTO patient_files (name, born, sex, blood_group) VALUES ($1, current_date - $2::int, $3, $4) RETURNING id`, [who.name, 9000 + Math.floor(Math.random() * 18000), pick(['female', 'male']), pick(['A+', 'B+', 'O+'])])).rows[0].id
    const { rows: [v] } = await db.query('INSERT INTO visits (patient_name, file_id) VALUES ($1, $2) RETURNING id', [who.name, file])
    const { rows: [s] } = await db.query(
      `INSERT INTO stays (file_id, visit_id, ward_id, doctor_id, reason, status, asked_at, admitted_at) VALUES ($1, $2, $3, $4, $5, 'in', now() - interval '3 hours', now() - interval '150 minutes') RETURNING id, extract(hour FROM localtime)::int AS hour`, [file, v.id, bed.ward_id, doctor, c.reason])
    await db.query(`INSERT INTO bed_uses (stay_id, bed_id, by_id, from_at) VALUES ($1, $2, $3, now() - interval '150 minutes')`, [s.id, bed.id, nurse])
    await db.query('INSERT INTO vitals (visit_id, by_id, temperature, systolic, diastolic, pulse, oxygen) VALUES ($1, $2, $3, 124, 78, $4, $5)', [v.id, nurse, 36.6 + Math.random(), 70 + Math.floor(Math.random() * 25), 93 + Math.floor(Math.random() * 6)])
    for (const [medicine, dose, every, note] of c.medicines) await db.query(
      `INSERT INTO ward_medicines (stay_id, medicine, dose, times, note, by_id, started_at) VALUES ($1, $2, $3, $4, $5, $6, now() - interval '90 minutes')`, [s.id, medicine, dose, Array.from({ length: 24 / every }, (_, i) => hourText(s.hour + Number(Math.random() < 0.5) + i * every)).sort(), note, doctor])
    if (c.needed) await db.query(`INSERT INTO ward_medicines (stay_id, medicine, dose, gap_hours, by_id, started_at) VALUES ($1, $2, $3, $4, $5, now() - interval '90 minutes')`, [s.id, ...c.needed, doctor])
    for (const [what, due, repeat] of c.tasks) await db.query('INSERT INTO ward_tasks (stay_id, what, due_at, repeat_hours, by_id) VALUES ($1, $2, now() + make_interval(mins => $3), $4, $5)', [s.id, what, due, repeat, doctor])
    await db.query('INSERT INTO stay_notes (stay_id, text, handover, by_id) VALUES ($1, $2, true, $3)', [s.id, c.note, nurse])
  })
}

const LEAST = 8
/** One small thing on the wards. Returns whether anything changed. Leaves recent work for the visitor to try. */
export async function wardStep(autopilot: User): Promise<boolean> {
  const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0]
  const { rows: [n] } = await pool.query(`SELECT (SELECT count(*) FROM stays WHERE status IN ('waiting', 'in')) AS stays, (SELECT count(*) FROM wards WHERE archived_at IS NULL) AS wards`)
  if (!n.wards) return false
  const nurse = { ...autopilot, role: 'nurse' as const }
  const clean = await one(`SELECT id FROM beds WHERE state = 'cleaning' AND archived_at IS NULL AND changed_at < now() - interval '12 minutes' LIMIT 1`)
  if (clean) return setBed(clean.id, 'ready').then(() => true)
  if (n.stays < LEAST) return admitSample().then(() => true)
  // Anything a visitor asked for is done after a few minutes, so nobody waits for ever.
  const waiting = await one(
    `SELECT s.id, (SELECT b.id FROM beds b WHERE b.ward_id = s.ward_id AND b.archived_at IS NULL AND b.state = 'ready' AND NOT EXISTS (SELECT 1 FROM bed_uses u WHERE u.bed_id = b.id AND u.to_at IS NULL) ORDER BY b.id LIMIT 1) AS bed FROM stays s WHERE s.status = 'waiting' AND s.asked_at < now() - interval '4 minutes' LIMIT 1`)
  if (waiting?.bed) return placeInBed(nurse, waiting.id, waiting.bed).then(() => true)
  const over = await one(`SELECT o.id, o.surgeon_id FROM operations o WHERE o.status = 'booked' AND o.ends_at < now() LIMIT 1`)
  if (over) return endOperation({ ...autopilot, id: over.surgeon_id }, over.id, true).then(() => true)
  const dose = await one(
    `SELECT m.id, (d::date + t)::timestamptz AS due FROM ward_medicines m JOIN stays s ON s.id = m.stay_id AND s.status = 'in', generate_series(greatest(m.started_at::date, current_date - 4), current_date, interval '1 day') d, unnest(m.times) t
     WHERE m.stopped_at IS NULL AND (d::date + t)::timestamptz BETWEEN m.started_at AND now() - interval '50 minutes' AND NOT EXISTS (SELECT 1 FROM ward_doses o WHERE o.medicine_id = m.id AND o.due_at = (d::date + t)::timestamptz) ORDER BY 2 LIMIT 1`)
  if (dose) {
    const old = Date.now() - dose.due.getTime() > 3 * 3600_000
    return recordDose(nurse, dose.id, { dueAt: dose.due.toISOString(), given: !old, note: old ? 'Nobody was playing the nurse' : '', sure: true }).then(() => true)
  }
  const task = await one(`SELECT k.id FROM ward_tasks k JOIN stays s ON s.id = k.stay_id AND s.status = 'in' WHERE k.done_at IS NULL AND k.removed_at IS NULL AND k.due_at < now() - interval '90 minutes' ORDER BY k.due_at LIMIT 1`)
  if (task) return finishTask(nurse, task.id, false).then(() => true)
  // Someone with an appendix problem gets their operation.
  const plan = await one(
    `SELECT s.id, s.doctor_id, s.reason FROM stays s WHERE s.status = 'in' AND s.reason = ANY($1) AND NOT EXISTS (SELECT 1 FROM operations o WHERE o.stay_id = s.id) LIMIT 1`, [CASES.filter((c) => c.operation).map((c) => c.reason)])
  if (plan) {
    const { rows: [need] } = await pool.query(
      `SELECT (SELECT id FROM theatre_things WHERE kind = 'theatre' AND archived_at IS NULL ORDER BY random() LIMIT 1) AS theatre, (SELECT id FROM theatre_things WHERE name = 'Keyhole camera' AND archived_at IS NULL LIMIT 1) AS camera, (SELECT id FROM users WHERE email = 'doctor3@demo.test') AS surgeon,
              to_char(x.at, 'YYYY-MM-DD') AS day, to_char(x.at, 'HH24:MI') AS time FROM (SELECT date_trunc('hour', localtimestamp) + make_interval(hours => 2 + floor(random() * 20)::int) AS at) x`)
    // The time is picked at random, so it may be taken. Then try another on a later turn.
    if (need.theatre && need.surgeon && await bookOperation({ ...autopilot, id: plan.doctor_id }, { stayId: plan.id, what: CASES.find((c) => c.reason === plan.reason)!.operation!, theatreId: need.theatre, surgeonId: need.surgeon, equipmentIds: need.camera ? [need.camera] : [], day: need.day, time: need.time, minutes: 60 }).then(() => true, (e) => { if (e instanceof HttpError && e.status === 409) return false; throw e })) return true
  }
  const home = await one(`SELECT s.id, s.doctor_id, s.reason FROM stays s WHERE s.status = 'in' AND s.admitted_at < now() - interval '2 days' AND NOT EXISTS (SELECT 1 FROM operations o WHERE o.stay_id = s.id AND o.status = 'booked') ORDER BY s.id LIMIT 1`)
  if (home) {
    const c = CASES.find((c) => c.reason === home.reason) ?? CASES[0]
    return leaveHospital({ ...autopilot, id: home.doctor_id }, home.id, { diagnosis: c.diagnosis, treatment: c.treatment, medicines: c.home, advice: c.advice, usualDoctor: '' }).then(() => true)
  }
  return false
}

const ARRIVALS: [level: number, reason: string][] = [[2, 'Chest pain since this morning'], [3, 'Fell from a ladder, arm swollen'], [3, 'High fever and vomiting'], [4, 'Deep cut on the hand'], [4, 'Twisted ankle, can still stand'], [5, 'Rash for three days'], [5, 'Needs a repeat prescription']]
/** Assesses whoever has waited longest without a level, after leaving a visitor time to do it. */
export async function triageStep(autopilot: User) {
  const { rows: [t] } = await pool.query(
    `SELECT t.id FROM tickets t JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id WHERE d.emergency AND t.day = current_date AND t.status = 'waiting' AND t.level IS NULL AND t.joined_at < now() - interval '2 minutes' ORDER BY t.id LIMIT 1`)
  if (!t) throw new HttpError(409, 'Everyone has been assessed.')
  const [level, reason] = pick(ARRIVALS)
  return triage({ ...autopilot, role: 'nurse' }, t.id, { level, reason })
}
/** Fills the wards before the first visitor sees them. */
export async function fillWards(autopilot: User) {
  for (let i = 0; i < LEAST + 4; i++) {
    const { rows: [{ stays }] } = await pool.query(`SELECT count(*) AS stays FROM stays WHERE status IN ('waiting', 'in')`)
    if (stays >= LEAST) break
    await admitSample()
  }
  await wardStep(autopilot)
}
