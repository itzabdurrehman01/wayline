// Demo only. An invented store room, rota, workshop, blood bank and two ambulances.
import type { User } from './auth.ts'
import { askForBlood, GROUPS, handOver, keepBags, LOW, releaseBags } from './blood.ts'
import { moveCall, takeCall } from './ambulances.ts'
import { SAMPLE_NAMES } from './demo-care.ts'
import { pool, tx, type Db } from './db.ts'
import type { Change } from './queue.ts'
import { moveBatch, placeOrder, receive, suggestions } from './stock.ts'
import { endJob, report, takeJob } from './upkeep.ts'

const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]
const digits = (n: number) => String(Math.floor(Math.random() * 10 ** n)).padStart(n, '0')

const STAFF = [
  ['Imran Ali', 'support', 'support', ''], ['Nasreen Akhtar', 'support2', 'support', ''], ['Sadia Batool', 'nurse2', 'nurse', ''], ['Faisal Rehman', 'nurse3', 'nurse', ''], ['Hira Nawaz', 'reception2', 'reception', ''], ['Usman Ghani', 'pharmacy2', 'staff', 'P'],
]
// name, supplier, reorder at, fill up to, then batches as [packs, days until it expires]
const MEDICINES: [string, number, number, number, [number, number][]][] = [
  ['Paracetamol 500 mg', 0, 40, 160, [[34, 45], [90, 410]]], ['Saline nasal spray', 1, 12, 50, [[31, 300]]], ['Ferrous sulfate 200 mg', 0, 15, 60, [[9, 220]]],
  ['Metformin 500 mg', 0, 25, 100, [[62, 380]]], ['Amlodipine 5 mg', 1, 20, 80, [[14, 24], [38, 290]]], ['Ibuprofen 400 mg', 0, 30, 120, [[77, 500]]],
  ['Amoxicillin 500 mg', 1, 20, 80, [[6, -3], [44, 160]]], ['Omeprazole 20 mg', 1, 15, 60, [[41, 330]]], ['Salbutamol inhaler', 0, 10, 40, [[8, 240]]],
]
const EQUIPMENT: [string, string, number | null, number, string[], string?][] = [
  ['Blood analyser', 'Laboratory', 6, 74, ['sugar', 'kidney', 'liver', 'cholesterol', 'thyroid', 'hba1c']], ['Cell counter', 'Laboratory', 12, 210, ['blood-count']],
  ['Keyhole camera', 'Theatres', 6, 9, [], 'Keyhole camera'], ['X-ray arm', 'Theatres', 12, 160, [], 'X-ray arm'], ['ECG machine', 'Room 3', 12, -6, []],
  ['Infusion pump 1', 'General ward', 12, 130, []], ['Infusion pump 2', 'General ward', 12, 130, []], ['Main lift', 'Main entrance', 3, 21, []],
]
/** Added once, and only to the demo hospital. */
export async function seedHouse(db: Db, passwordHash: string) {
  if ((await db.query(`SELECT 1 FROM medicines UNION ALL SELECT 1 FROM equipment UNION ALL SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'admin@demo.test') LIMIT 1`)).rowCount) return
  for (const [name, email, role, prefix] of STAFF) await db.query(
    `WITH u AS (INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id) INSERT INTO staff_queues SELECT u.id, q.id FROM u, queues q WHERE q.prefix = $5 AND q.archived_at IS NULL`, [name, `${email}@demo.test`, passwordHash, role, prefix])
  const { rows: [{ by }] } = await db.query(`SELECT id AS by FROM users WHERE email = 'admin@demo.test'`)
  const { rows: suppliers } = await db.query(`INSERT INTO suppliers (name, phone, email) VALUES ('Chenab Medical Supplies (invented)', '+92 61 000 0140', 'orders@chenab-medical.invalid'), ('Chenar Pharma (invented)', '+92 61 000 0171', 'sales@chenar-pharma.invalid') RETURNING id`)
  for (const [name, supplier, at, to, batches] of MEDICINES) {
    const { rows: [m] } = await db.query('INSERT INTO medicines (name, supplier_id, reorder_at, reorder_to) VALUES ($1, $2, $3, $4) RETURNING id', [name, suppliers[supplier].id, at, to])
    for (const [packs, days] of batches) await db.query(
      `WITH b AS (INSERT INTO batches (medicine_id, number, expires, packs) VALUES ($1, $2, current_date + $3::int, $4) RETURNING id) INSERT INTO stock_moves (batch_id, change, kind, note, by_id) SELECT id, $4, 'counted', 'First count', $5 FROM b`, [m.id, `B${digits(5)}`, days, packs, by])
  }
  for (const [name, place, months, due, tests, thing] of EQUIPMENT) await db.query(
    `INSERT INTO equipment (name, place, service_months, service_due, tests, thing_id) VALUES ($1, $2, $3, current_date + $4::int, $5, (SELECT id FROM theatre_things WHERE name = $6 AND archived_at IS NULL LIMIT 1))`, [name, place, months, due, tests, thing ?? null])
  await db.query(`INSERT INTO ambulances (name) VALUES ('Ambulance 1'), ('Ambulance 2')`)
  await db.query(`UPDATE queues SET rota = true WHERE prefix = 'C' AND archived_at IS NULL`)
}

// ---- Rota ----
// Who usually works: account, days of the week, from, to, queue letter, ward.
const USUAL: [string, number[], string, string, string?, string?][] = [
  ['doctor3', [0, 1, 2, 3, 4, 5, 6], '07:00', '21:00', 'C'], ['doctor', [1, 2, 3, 4, 5], '08:00', '16:00', 'A'], ['doctor2', [1, 2, 3, 4, 6], '09:00', '17:00', 'B'], ['emergency', [0, 1, 2, 5, 6], '08:00', '20:00', 'E'],
  ['lab', [1, 2, 3, 4, 5], '08:00', '16:00', 'L'], ['pharmacy', [1, 2, 3, 4, 5], '08:00', '16:00', 'P'], ['pharmacy2', [0, 3, 4, 5, 6], '16:00', '23:00', 'P'],
  ['nurse', [1, 2, 3, 4, 5], '07:00', '15:00', , 'General ward'], ['nurse2', [0, 1, 2, 3, 6], '15:00', '23:00', , 'General ward'], ['nurse3', [0, 2, 4, 5, 6], '23:00', '07:00', , 'Surgical ward'],
  ['reception', [1, 2, 3, 4, 5], '08:00', '16:00'], ['reception2', [0, 2, 4, 6], '12:00', '20:00'], ['cashier', [1, 2, 3, 4, 5], '09:00', '17:00'], ['support', [1, 2, 3, 4, 5], '07:00', '15:00'], ['support2', [0, 3, 4, 5, 6], '15:00', '23:00'],
]
/** Keeps two weeks planned ahead, and undoes visitors' changes to the heart clinic after two hours. */
export async function tidyHouse(autopilot: User) {
  await tx(async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('demo rota'))`)
    const { rows: days } = await db.query(
      `SELECT d::date AS day, extract(dow FROM d)::int AS weekday FROM generate_series(coalesce((SELECT max(starts_at::date) + 1 FROM work_shifts WHERE by_id = $1 AND starts_at::date <= current_date + 14), date_trunc('week', current_date)::date), current_date + 14, interval '1 day') d`, [autopilot.id])
    for (const { day, weekday } of days) for (const [email, on, from, to, prefix, ward] of USUAL) if (on.includes(weekday)) await db.query(
      `INSERT INTO work_shifts (user_id, role, queue_id, ward_id, starts_at, ends_at, by_id)
       SELECT CASE WHEN EXISTS (SELECT 1 FROM leave_requests l WHERE l.user_id = u.id AND l.status = 'approved' AND $2::date BETWEEN l.from_day AND l.to_day) THEN NULL ELSE u.id END, u.role, q.id, w.id, x.a, x.b, $7
       FROM users u LEFT JOIN queues q ON q.prefix = $5 AND q.archived_at IS NULL LEFT JOIN wards w ON w.name = $6 AND w.archived_at IS NULL,
         LATERAL (SELECT ($2::date + $3::time)::timestamptz AS a, ($2::date + $4::time + CASE WHEN $4::time <= $3::time THEN interval '1 day' ELSE interval '0' END)::timestamptz AS b) x
       WHERE u.email = $1 AND u.active AND NOT EXISTS (SELECT 1 FROM work_shifts s WHERE s.user_id = u.id AND tstzrange(s.starts_at, s.ends_at) && tstzrange(x.a, x.b))`,
      [`${email}@demo.test`, day, from, to, prefix ?? null, ward ?? null, autopilot.id])
    const { rows: [heart] } = await db.query(`SELECT u.id, s.queue_id AS queue FROM users u JOIN staff_queues s ON s.user_id = u.id WHERE u.email = 'doctor3@demo.test' LIMIT 1`)
    if (heart) {
      await db.query(`UPDATE leave_requests SET status = 'cancelled' WHERE user_id = $1 AND status = 'approved' AND decided_at < now() - interval '2 hours'`, [heart.id])
      await db.query(
        `UPDATE work_shifts s SET user_id = $1 WHERE s.queue_id = $2 AND s.user_id IS NULL AND s.starts_at > now() AND s.changed_at < now() - interval '2 hours'
           AND NOT EXISTS (SELECT 1 FROM leave_requests l WHERE l.user_id = $1 AND l.status = 'approved' AND s.starts_at::date BETWEEN l.from_day AND l.to_day)
           AND NOT EXISTS (SELECT 1 FROM work_shifts x WHERE (x.user_id = $1 OR (x.id < s.id AND x.queue_id = $2 AND x.user_id IS NULL)) AND tstzrange(x.starts_at, x.ends_at) && tstzrange(s.starts_at, s.ends_at))`, [heart.id, heart.queue])
    }
    // Something for a visitor to decide: leave for the administrator, a swap for the nurse, an open shift for each.
    await db.query(
      `INSERT INTO leave_requests (user_id, from_day, to_day, reason, note) SELECT u.id, current_date + 5, current_date + 7, 'holiday', 'My sister’s wedding' FROM users u
       WHERE u.email = 'pharmacy2@demo.test' AND u.active AND NOT EXISTS (SELECT 1 FROM leave_requests l WHERE l.user_id = u.id AND (l.status IN ('asked', 'approved') AND l.to_day >= current_date OR l.decided_at > now() - interval '30 minutes'))`)
    await db.query(
      `INSERT INTO shift_swaps (shift_id, from_id, to_id) SELECT s.id, a.id, b.id FROM users a JOIN users b ON b.email = 'nurse@demo.test' AND b.active JOIN work_shifts s ON s.user_id = a.id AND s.starts_at > now() + interval '20 hours'
       WHERE a.email = 'nurse2@demo.test' AND NOT EXISTS (SELECT 1 FROM shift_swaps w WHERE w.from_id = a.id AND (w.status IN ('asked', 'agreed') OR w.asked_at > now() - interval '30 minutes'))
         AND NOT EXISTS (SELECT 1 FROM work_shifts x WHERE x.user_id = b.id AND tstzrange(x.starts_at, x.ends_at) && tstzrange(s.starts_at, s.ends_at)) ORDER BY s.starts_at LIMIT 1`)
  })
}

// ---- What happens during the day ----
const PROBLEMS = ['The tap in the staff room drips', 'A light flickers in the corridor', 'The printer at the desk jams', 'A door closes too hard', 'A wheelchair has a flat tyre', 'The window blind is stuck']
const PLACES = ['Outpatients', 'General ward', 'Surgical ward', 'Reception', 'Laboratory']
const CALLS: [place: string, problem: string, condition: string][] = [
  ['Canal Road, by the bakery', 'Fell off a bicycle, arm hurts', 'Arm in a splint. Awake and talking.'], ['Street 4, Satellite Town', 'Chest pain for an hour', 'Given oxygen. Pain a little better.'],
  ['Lari Adda bus stand', 'Fainted in the queue', 'Awake again. Blood pressure low.'], ['Government school, Canal Road', 'Trouble breathing, has asthma', 'Inhaler given. Breathing easier.'],
]
/** One small thing in the store room, workshop, blood bank or on the road. Leaves recent work for the visitor to try. */
export async function houseStep(autopilot: User): Promise<{ changed: boolean; arrived?: Change | null }> {
  const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0]
  const done = { changed: true }
  const calls = await one(`SELECT count(*) AS active, (SELECT count(*) FROM ambulances WHERE archived_at IS NULL) AS cars FROM ambulance_calls WHERE status NOT IN ('arrived', 'cancelled')`)
  if (!calls.cars) return { changed: false }

  // A visitor's calls and orders are finished after a while too, so nothing waits for ever.
  const call = await one(
    `SELECT * FROM (SELECT c.id, c.status, c.problem, l.at, c.by_id IS NULL AS online, (SELECT a.id FROM ambulances a WHERE a.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM ambulance_calls x WHERE x.ambulance_id = a.id AND x.status IN ('sent', 'there', 'coming')) ORDER BY a.id LIMIT 1) AS car
     FROM ambulance_calls c JOIN LATERAL (SELECT by_id, at FROM ambulance_steps s WHERE s.call_id = c.id ORDER BY at DESC LIMIT 1) l ON true
     WHERE c.status NOT IN ('arrived', 'cancelled') AND l.at < now() - CASE WHEN c.status = 'coming' AND c.due_at > now() THEN interval '1 day' WHEN c.by_id IS NULL THEN interval '45 seconds' WHEN c.by_id = $1 AND l.by_id = $1 THEN interval '3 minutes' ELSE interval '15 minutes' END) x WHERE status <> 'asked' OR car IS NOT NULL ORDER BY online DESC, at LIMIT 1`, [autopilot.id])
  if (call) {
    const step = call.status === 'asked' ? { to: 'sent' as const, ambulanceId: call.car } : call.status === 'sent' ? { to: 'there' as const } : call.status === 'coming' ? { to: 'arrived' as const }
      : { to: 'coming' as const, minutes: 6, condition: CALLS.find((c) => c[1] === call.problem)?.[2] ?? '' }
    return { changed: true, arrived: await moveCall(autopilot, call.id, step) }
  }
  if (calls.active < Math.max(1, calls.cars - 1) && Math.random() < 0.3) {
    const [place, problem] = pick(CALLS)
    const known = await one(`SELECT 1 FROM ambulance_calls WHERE problem = $1 AND at > now() - interval '40 minutes'`, [problem])
    const free = await one(
      `SELECT n AS name FROM unnest($1::text[]) n WHERE NOT EXISTS (SELECT 1 FROM visits v WHERE v.day = current_date AND v.patient_name = n) AND NOT EXISTS (SELECT 1 FROM stays s JOIN patient_files f ON f.id = s.file_id WHERE f.name = n AND s.status IN ('waiting', 'in')) ORDER BY random() LIMIT 1`, [SAMPLE_NAMES])
    if (!known) return takeCall(autopilot, { place, problem, phone: `+92 300 000 0${digits(3)}`, patient: free?.name ?? '', urgent: /Chest|breathing/.test(problem) }).then(() => done)
  }

  const order = await one(`SELECT o.id, l.medicine_id AS medicine, l.packs - l.received AS packs FROM purchase_orders o JOIN purchase_lines l ON l.order_id = o.id AND l.received < l.packs WHERE o.status = 'ordered'
     AND o.at < now() - CASE WHEN (SELECT coalesce(sum(packs), 0) FROM batches b WHERE b.medicine_id = l.medicine_id AND b.branch_id = o.branch_id AND b.expires > current_date) < 4 THEN interval '3 minutes' ELSE interval '25 minutes' END ORDER BY o.id LIMIT 1`)
  if (order) {
    const { expires } = await one(`SELECT current_date + 200 + floor(random() * 400)::int AS expires`)
    return receive(autopilot, order.id, { medicineId: order.medicine, number: `B${digits(5)}`, expires, packs: order.packs }).then(() => done)
  }
  // Only when a medicine has nearly run out: the rest is for a visitor to order.
  const empty = await one(
    `SELECT m.supplier_id AS supplier FROM medicines m WHERE m.archived_at IS NULL AND m.supplier_id IS NOT NULL AND (SELECT coalesce(sum(packs), 0) FROM batches b WHERE b.medicine_id = m.id AND b.branch_id = first_branch() AND b.expires > current_date) < 4
       AND NOT EXISTS (SELECT 1 FROM purchase_lines l JOIN purchase_orders o ON o.id = l.order_id WHERE l.medicine_id = m.id AND o.status = 'ordered') LIMIT 1`)
  if (empty) {
    const lines = (await suggestions()).filter((s) => s.supplierId === empty.supplier).map(({ medicineId, packs }) => ({ medicineId, packs }))
    if (lines.length) return placeOrder(autopilot, { supplierId: empty.supplier, lines }).then(() => done)
  }

  // The clinic's shelf is filled from the main hospital's.
  const clinic = await one(
    `SELECT b.branch_id AS branch, (SELECT x.id FROM batches x WHERE x.medicine_id = b.medicine_id AND x.branch_id = first_branch() AND x.expires > current_date AND x.packs >= 20 ORDER BY x.packs DESC LIMIT 1) AS batch
     FROM batches b JOIN branches r ON r.id = b.branch_id AND r.archived_at IS NULL WHERE b.branch_id <> first_branch() GROUP BY b.branch_id, b.medicine_id HAVING coalesce(sum(b.packs) FILTER (WHERE b.expires > current_date), 0) < 4 LIMIT 1`)
  if (clinic?.batch) return moveBatch(autopilot, clinic.batch, { packs: 10, branchId: clinic.branch }).then(() => done)

  const job = await one(`SELECT id, status FROM jobs WHERE bed_id IS NULL AND status IN ('open', 'taken') AND coalesce(taken_at, at) < now() - interval '40 minutes' ORDER BY id LIMIT 1`)
  if (job) return (job.status === 'open' ? takeJob(autopilot, job.id) : endJob(autopilot, job.id, true, 'Fixed')).then(() => done)
  const jobs = await one(`SELECT count(*) FILTER (WHERE equipment_id IS NULL) AS other, count(*) FILTER (WHERE equipment_id IS NOT NULL) AS machines FROM jobs WHERE bed_id IS NULL AND status IN ('open', 'taken')`)
  const base = { place: '', equipmentId: null, urgent: false, broken: false }
  const asker = { ...autopilot, id: (await one(`SELECT coalesce((SELECT id FROM users WHERE email = 'nurse2@demo.test'), $1) AS id`, [autopilot.id])).id as number }
  if (!jobs.machines) {
    const pump = await one(`SELECT id FROM equipment WHERE name LIKE 'Infusion pump%' AND archived_at IS NULL ORDER BY random() LIMIT 1`)
    if (pump) return report(asker, { ...base, kind: 'repair', what: 'Stops with an alarm after a few minutes', equipmentId: pump.id, broken: true }).then(() => done)
  }
  if (jobs.other < 2) {
    const { rows: known } = await pool.query(`SELECT what FROM jobs WHERE status IN ('open', 'taken')`)
    return report(asker, { ...base, kind: 'repair', what: pick(PROBLEMS.filter((p) => !known.some((k) => k.what === p))), place: pick(PLACES) }).then(() => done)
  }

  await pool.query(`UPDATE blood_bags SET state = 'thrown' WHERE state = 'free' AND expires < current_date - 1`)
  // The rarest group stays low, so the warning can be seen.
  const { rows: bags } = await pool.query(`SELECT g AS group, count(b.id) AS free FROM unnest($1::text[]) g LEFT JOIN blood_bags b ON b.blood_group = g AND b.state = 'free' AND b.expires >= current_date GROUP BY g`, [GROUPS])
  const short = bags.find((b) => b.free < (b.group === 'AB-' ? 1 : b.group.endsWith('-') ? LOW + 1 : LOW + 3))
  if (short) return pool.query(`INSERT INTO blood_bags (number, blood_group, expires, by_id) VALUES ($1, $2, current_date + 2 + floor(random() * 33)::int, $3) ON CONFLICT DO NOTHING`, [`HR${digits(6)}`, short.group, autopilot.id]).then(() => done)
  const asked = await one(`SELECT r.id, r.status, r.by_id, f.blood_group AS group FROM blood_requests r JOIN patient_files f ON f.id = r.file_id WHERE r.status IN ('asked', 'ready') AND coalesce(r.ready_at, r.at) < now() - interval '15 minutes' ORDER BY r.id LIMIT 1`)
  if (asked?.status === 'ready') return handOver(autopilot, asked.id).then(() => done)
  if (asked) return (asked.group ? keepBags(autopilot, asked.id, { group: asked.group, sure: false }) : releaseBags(autopilot, asked.id, false, true)).then(() => done)
  const stay = await one(
    `SELECT s.file_id AS file, s.doctor_id AS doctor FROM stays s JOIN patient_files f ON f.id = s.file_id JOIN wards w ON w.id = s.ward_id WHERE s.status = 'in' AND w.name = 'Surgical ward' AND f.blood_group IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM blood_requests r WHERE r.status IN ('asked', 'ready') OR (r.file_id = s.file_id AND r.at > now() - interval '1 day')) ORDER BY random() LIMIT 1`)
  if (stay) return askForBlood({ ...autopilot, id: stay.doctor }, stay.file, { bags: 2, urgent: false, reason: 'Kept ready for an operation' }).then(() => done)
  return { changed: false }
}
/** Gives the store room, workshop and blood bank something to show before the first visitor. */
export async function fillHouse(autopilot: User) {
  await tidyHouse(autopilot)
  for (let i = 0; i < 60; i++) if (!(await houseStep(autopilot)).changed) break
}
