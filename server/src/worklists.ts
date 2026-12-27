// One page for each job in the hospital: everything that person must do next, from every queue and ward.
import type { User } from './auth.ts'
import { onTheWay } from './ambulances.ts'
import { pool } from './db.ts'
import { worksIn } from './duty.ts'
import { HttpError } from './errors.ts'
import { NUMBER } from './files.ts'
import { openFile } from './records.ts'
import { inStock } from './stock.ts'
import { SCANS, TESTS } from './tests.ts'
import { TARGETS } from './triage.ts'
import { wardWork } from './wards.ts'

const rows = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows
const by = (column: string) => `(SELECT name FROM users u WHERE u.id = ${column})`
const TOKEN = `q.prefix || '-' || lpad(t.number::text, greatest(3, length(t.number::text)), '0')`
const testName = (key: string) => TESTS[key]?.name ?? key

/** Nurses: every dose and task due soon, on every ward. */
export async function nursingRound() {
  const wards = await Promise.all((await rows('SELECT id FROM wards WHERE archived_at IS NULL ORDER BY id')).map((w) => wardWork(w.id)))
  return {
    lateMinutes: wards[0]?.lateMinutes ?? 0,
    wards: wards.map((w) => ({ id: w.id as number, name: w.name as string, patients: w.patients.length, due: w.due.length })),
    due: wards.flatMap((w) => w.due.map((d: { dueAt: Date }) => ({ ...d, wardId: w.id as number, ward: w.name as string }))).sort((a, b) => Number(a.dueAt) - Number(b.dueAt)),
    // Patients whose readings are oldest come first, because nobody else is watching for that.
    readings: wards.flatMap((w) => w.patients.map((p: { stay: number; name: string; bed: string; vitals: { at: string } | null }) => ({ stay: p.stay, name: p.name, bed: p.bed, ward: w.name as string, at: (p.vitals?.at ?? null) as string | null })))
      .filter((p) => !p.at || Date.parse(p.at) < Date.now() - 4 * 3_600_000).sort((a, b) => Date.parse(a.at ?? '1970') - Date.parse(b.at ?? '1970')),
  }
}

/** Doctors: results of the tests they ordered. The values open one at a time, and each opening is recorded. */
export async function resultsInbox(user: User) {
  const found = await rows(
    `SELECT o.id, o.test, o.done_at AS "doneAt", o.corrected_at IS NOT NULL AS corrected, o.read_at AS "readAt", f.name, ${NUMBER} AS number, o.results @> '[{"outside": true}]' AS outside
     FROM lab_orders o JOIN visits v ON v.id = o.visit_id JOIN patient_files f ON f.id = v.file_id WHERE o.by_id = $1 AND o.status = 'done' AND f.erased_at IS NULL
       AND (o.read_at IS NULL AND o.done_at > now() - interval '14 days' OR o.read_at > now() - interval '3 days') ORDER BY o.read_at IS NOT NULL, outside DESC, coalesce(o.corrected_at, o.done_at) LIMIT 80`, [user.id])
  const waiting = await rows(`SELECT o.id, o.test, o.at, f.name FROM lab_orders o JOIN visits v ON v.id = o.visit_id JOIN patient_files f ON f.id = v.file_id WHERE o.by_id = $1 AND o.status = 'ordered' AND o.at::date >= current_date - 1 ORDER BY o.id LIMIT 30`, [user.id])
  const scans = await rows(
    `SELECT o.id, o.scan, o.done_at AS "doneAt", o.at, o.status = 'done' AS done, o.corrected_at IS NOT NULL AS corrected, o.read_at AS "readAt", o.attention, f.name, ${NUMBER} AS number
     FROM scan_orders o JOIN visits v ON v.id = o.visit_id JOIN patient_files f ON f.id = v.file_id WHERE o.by_id = $1 AND f.erased_at IS NULL
       AND (o.status = 'ordered' AND o.at > now() - interval '2 days' OR o.status = 'done' AND (o.read_at IS NULL AND o.done_at > now() - interval '14 days' OR o.read_at > now() - interval '3 days')) ORDER BY o.attention DESC, coalesce(o.corrected_at, o.done_at, o.at) LIMIT 80`, [user.id])
  const named = (r: { test: string }) => ({ ...r, test: testName(r.test) })
  return { results: found.map(named), waiting: waiting.map(named), scans: scans.map((s) => ({ ...s, scan: SCANS[s.scan]?.name ?? s.scan })) }
}
export async function openResult(user: User, orderId: number) {
  const [o] = await rows(`SELECT o.id, o.results, o.note, v.file_id FROM lab_orders o JOIN visits v ON v.id = o.visit_id WHERE o.id = $1 AND o.by_id = $2 AND o.status = 'done'`, [orderId, user.id])
  if (!o) throw new HttpError(404, 'That result isn’t from a test you ordered.')
  await openFile(user, o.file_id)
  return { id: o.id, results: o.results, note: o.note }
}
export async function markRead(user: User, orderId: number) {
  const { rowCount } = await pool.query(`UPDATE lab_orders SET read_by = $2, read_at = now() WHERE id = $1 AND by_id = $2 AND status = 'done' AND read_at IS NULL`, [orderId, user.id])
  if (!rowCount) throw new HttpError(409, 'You’ve already read this result.')
}

/** Emergency: the whole department on one screen. */
export async function emergencyBoard(user: User) {
  if (user.role !== 'nurse' && !await worksIn(user, 'clinic', true)) throw new HttpError(403, 'This board is for the emergency department.')
  const [patients, coming, beds, [today]] = await Promise.all([
    rows(`SELECT t.id, q.id AS "queueId", v.file_id AS "fileId", v.patient_name AS name, ${TOKEN} AS token, t.level, t.status, t.joined_at AS "joinedAt", t.started_at AS "startedAt", c.name AS room, (SELECT reason FROM triages x WHERE x.ticket_id = t.id ORDER BY id DESC LIMIT 1) AS reason
      FROM tickets t JOIN visits v ON v.id = t.visit_id JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id LEFT JOIN counters c ON c.id = t.counter_id
      WHERE d.emergency AND t.day = current_date AND t.status IN ('waiting', 'called', 'serving', 'skipped') ORDER BY t.level NULLS FIRST, t.joined_at`),
    onTheWay(),
    rows(`SELECT w.id, w.name || branch_tail(w.branch_id) AS name, count(b.id)::int AS beds, count(b.id) FILTER (WHERE b.state = 'ready' AND u.id IS NULL)::int AS free, count(b.id) FILTER (WHERE b.state = 'cleaning')::int AS cleaning, (SELECT count(*) FROM stays s WHERE s.ward_id = w.id AND s.status = 'waiting')::int AS waiting
      FROM wards w LEFT JOIN beds b ON b.ward_id = w.id AND b.archived_at IS NULL LEFT JOIN bed_uses u ON u.bed_id = b.id AND u.to_at IS NULL WHERE w.archived_at IS NULL GROUP BY w.id ORDER BY w.id`),
    rows(`SELECT count(*) FILTER (WHERE t.status = 'done')::int AS seen, count(*) FILTER (WHERE t.level <= 2)::int AS serious, round(extract(epoch FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY t.called_at - t.joined_at) FILTER (WHERE t.called_at IS NOT NULL)) / 60)::int AS wait
      FROM tickets t JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id WHERE d.emergency AND t.day = current_date`)])
  return { patients, coming, beds, today, targets: TARGETS }
}

/** Laboratory and pharmacy: everything ordered today for the queues this person works in. */
export async function serviceWork(user: User) {
  const [lab, imaging, pharmacy] = await Promise.all([worksIn(user, 'lab'), worksIn(user, 'imaging'), worksIn(user, 'pharmacy')])
  if (!lab && !imaging && !pharmacy) throw new HttpError(403, 'This list is for the laboratory, imaging and the pharmacy.')
  const list = (table: string, columns: string, kind: string) => rows(
    `SELECT p.id, v.file_id AS "fileId", v.patient_name AS name, p.at, ${by('p.by_id')} AS doctor, ${columns}, t.token, coalesce(t.place, 'later') AS place
     FROM ${table} p JOIN visits v ON v.id = p.visit_id
     LEFT JOIN LATERAL (SELECT ${TOKEN} AS token, CASE WHEN t.status IN ('called', 'serving') THEN 'now' WHEN t.checked_in_at IS NOT NULL THEN 'here' ELSE 'coming' END AS place
       FROM tickets t JOIN queues q ON q.id = t.queue_id JOIN staff_queues s ON s.queue_id = q.id AND s.user_id = $1 WHERE t.visit_id = v.id AND t.status IN ('waiting', 'called', 'serving', 'skipped') LIMIT 1) t ON true
     WHERE p.status = 'ordered' AND p.ticket_id IS NOT NULL AND v.day = current_date AND EXISTS (SELECT 1 FROM staff_queues s JOIN queues q ON q.id = s.queue_id JOIN departments d ON d.id = q.department_id WHERE s.user_id = $1 AND d.kind = '${kind}' AND (q.id = ANY(v.route) OR EXISTS (SELECT 1 FROM tickets x WHERE x.visit_id = v.id AND x.queue_id = q.id)))
     ORDER BY array_position(ARRAY['now', 'here', 'coming', 'later'], coalesce(t.place, 'later')), p.id LIMIT 120`, [user.id])
  // People in bed don't stand in a queue: someone goes to them, or takes packs to the ward.
  const BED = `coalesce((SELECT w.name || ', ' || b.name FROM bed_uses u JOIN beds b ON b.id = u.bed_id JOIN wards w ON w.id = b.ward_id WHERE u.stay_id = s.id AND u.to_at IS NULL), 'Waiting for a bed') AS bed`
  const onWard = (table: string, columns: string) => rows(
    `SELECT p.id, v.file_id AS "fileId", v.patient_name AS name, p.at, ${by('p.by_id')} AS doctor, ${columns}, NULL AS token, 'ward' AS place, ${BED} FROM ${table} p JOIN visits v ON v.id = p.visit_id JOIN stays s ON s.id = p.stay_id WHERE p.status = 'ordered' ORDER BY p.at LIMIT 60`)
  if (imaging && !lab) {
    const [work, ward, done] = await Promise.all([list('scan_orders', 'p.scan AS what, p.question AS detail, p.urgent', 'imaging'), onWard('scan_orders', 'p.scan AS what, p.question AS detail, p.urgent'),
      rows(`SELECT scan, count(*)::int AS n, round(extract(epoch FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY done_at - at)) / 60)::int AS minutes, count(*) FILTER (WHERE attention)::int AS outside FROM scan_orders WHERE status = 'done' AND done_at >= current_date GROUP BY scan ORDER BY n DESC`)])
    const scanName = (key: string) => SCANS[key]?.name ?? key
    return { kind: 'imaging' as const, work: [...ward, ...work].map((w) => ({ ...w, what: scanName(w.what) })), done: done.map((d) => ({ ...d, name: scanName(d.scan) })) }
  }
  if (lab) {
    const [work, ward, done] = await Promise.all([list('lab_orders', 'p.test AS what', 'lab'), onWard('lab_orders', 'p.test AS what'),
      rows(`SELECT test, count(*)::int AS n, round(extract(epoch FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY done_at - at)) / 60)::int AS minutes, count(*) FILTER (WHERE results @> '[{"outside": true}]')::int AS outside FROM lab_orders WHERE status = 'done' AND done_at >= current_date GROUP BY test ORDER BY n DESC`)])
    return { kind: 'lab' as const, work: [...ward, ...work].map((w) => ({ ...w, what: testName(w.what) })), done: done.map((d) => ({ ...d, name: testName(d.test) })) }
  }
  const [supplies, work, done] = await Promise.all([
    rows(`SELECT x.id, s.file_id AS "fileId", f.name, x.asked_at AS at, ${by('x.asked_by')} AS who, p.medicine || ', ' || p.dose AS what, CASE WHEN p.gap_hours IS NULL THEN cardinality(p.times) || ' a day' ELSE 'When needed' END AS detail, p.allergy_reason AS "allergyReason", ${inStock('(SELECT branch_id FROM wards WHERE id = s.ward_id)')} AS "inStock", ${BED}
          FROM ward_supplies x JOIN ward_medicines p ON p.id = x.medicine_id JOIN stays s ON s.id = p.stay_id JOIN patient_files f ON f.id = s.file_id WHERE x.status = 'asked' ORDER BY x.asked_at LIMIT 80`),
    list('prescriptions', `p.medicine || ', ' || p.dose AS what, p.how_often AS detail, ${inStock()} AS "inStock"`, 'pharmacy'),
    rows(`SELECT p.medicine AS name, count(*)::int AS n, round(extract(epoch FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY p.handled_at - p.at)) / 60)::int AS minutes, ${inStock('first_branch()')} AS "inStock" FROM prescriptions p WHERE p.status = 'given' AND p.handled_at >= current_date GROUP BY p.medicine ORDER BY n DESC LIMIT 12`)])
  return { kind: 'pharmacy' as const, work, done, supplies }
}

/** Reception: every booking today, in every clinic. */
export const arrivals = () => rows(
  `SELECT a.id, a.queue_id AS "queueId", a.patient_name AS name, a.phone, to_char(a.at, 'HH24:MI') AS time, a.late_minutes AS "lateMinutes", a.status, a.day + a.at + make_interval(mins => a.late_minutes + 15) < localtimestamp AND a.status = 'booked' AS missed, q.name AS queue, d.name || branch_tail(d.branch_id) AS department, d.location, d.color
   FROM appointments a JOIN queues q ON q.id = a.queue_id JOIN departments d ON d.id = q.department_id WHERE a.day = current_date AND a.status IN ('booked', 'arrived') ORDER BY a.at, a.id`)

/** Cashiers: what insurers and companies still owe, and this person's own drawers and payments. */
export async function cashierBooks(user: User) {
  const [claims, shifts, today] = await Promise.all([
    rows(`SELECT b.id, y.name AS payer, v.patient_name AS name, ${NUMBER} AS number, v.day, b.policy, m.payer_due AS due, current_date - v.day AS days FROM bills b JOIN bill_totals m ON m.bill_id = b.id JOIN payers y ON y.id = b.payer_id JOIN visits v ON v.id = b.visit_id LEFT JOIN patient_files f ON f.id = v.file_id
      WHERE m.payer_due > 0 ORDER BY y.name, v.day, b.id LIMIT 300`),
    rows(`SELECT s.id, s.opened_at AS "openedAt", s.closed_at AS "closedAt", s.start_cash AS "startCash", s.expected, s.counted, s.note, (SELECT count(*) FROM payments p WHERE p.shift_id = s.id)::int AS payments FROM shifts s WHERE s.user_id = $1 ORDER BY s.id DESC LIMIT 14`, [user.id]),
    rows(`SELECT p.id, p.bill_id AS bill, v.patient_name AS name, p.kind, p.method, p.amount, p.at FROM payments p JOIN bills b ON b.id = p.bill_id JOIN visits v ON v.id = b.visit_id WHERE p.by_id = $1 AND p.at >= current_date ORDER BY p.id DESC LIMIT 100`, [user.id])])
  return { claims, shifts, today }
}

/** Support: how each machine has behaved in the last year, worst first, and how fast work gets done. */
export async function machineHistory() {
  const [machines, jobs, week] = await Promise.all([
    rows(`SELECT e.id, e.name, e.place, e.working, e.problem, e.service_due AS "serviceDue", e.service_due <= current_date AS overdue, count(j.id) FILTER (WHERE j.kind = 'repair')::int AS repairs, max(j.done_at) FILTER (WHERE j.kind = 'service') AS serviced,
            round(coalesce(sum(extract(epoch FROM coalesce(j.done_at, now()) - j.at)) FILTER (WHERE j.kind = 'repair'), 0) / 3600)::int AS hours
          FROM equipment e LEFT JOIN jobs j ON j.equipment_id = e.id AND j.status <> 'cancelled' AND j.at > now() - interval '1 year' WHERE e.archived_at IS NULL GROUP BY e.id ORDER BY e.working, repairs DESC, e.name`),
    rows(`SELECT id, equipment_id AS machine, kind, what, status, at, done_at AS "doneAt", note, ${by('done_by')} AS by FROM jobs WHERE equipment_id IS NOT NULL AND status <> 'cancelled' AND at > now() - interval '1 year' ORDER BY id DESC LIMIT 400`),
    rows(`SELECT kind, count(*) FILTER (WHERE status = 'done')::int AS done, count(*) FILTER (WHERE status IN ('open', 'taken'))::int AS open, round(extract(epoch FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY done_at - at) FILTER (WHERE status = 'done')) / 60)::int AS minutes
      FROM jobs WHERE kind <> 'service' AND (at > now() - interval '7 days' OR status IN ('open', 'taken')) GROUP BY kind ORDER BY kind`)])
  return { machines: machines.map((m) => ({ ...m, history: jobs.filter((j) => j.machine === m.id).slice(0, 8) })), week }
}

/** Everyone who works here: who is on duty, and who comes next. */
export const onDuty = () => rows(
  `SELECT s.id, u.name, s.role, s.starts_at AS "from", s.ends_at AS "to", s.starts_at <= now() AS now, coalesce(q.name, w.name) AS place, coalesce(d.name || branch_tail(d.branch_id), w.location) AS part, d.color
   FROM work_shifts s LEFT JOIN users u ON u.id = s.user_id LEFT JOIN queues q ON q.id = s.queue_id LEFT JOIN departments d ON d.id = q.department_id LEFT JOIN wards w ON w.id = s.ward_id
   WHERE s.ends_at > now() AND s.starts_at < now() + interval '6 hours' ORDER BY now DESC, s.starts_at, place NULLS LAST, u.name`)

/** Administrators: what patients say. Scores and questions, without names. */
export async function patientVoice() {
  const [departments, weeks, topics, [answers], questions] = await Promise.all([
    rows(`SELECT d.id, d.name || branch_tail(d.branch_id) AS name, d.color, count(*)::int AS n, round(avg(r.rating), 1) AS average, count(*) FILTER (WHERE r.rating <= 2)::int AS low
      FROM feedback r JOIN visits v ON v.id = r.visit_id JOIN LATERAL (SELECT DISTINCT q.department_id FROM tickets t JOIN queues q ON q.id = t.queue_id WHERE t.visit_id = v.id AND t.status = 'done') t ON true JOIN departments d ON d.id = t.department_id
      WHERE v.day > current_date - 30 GROUP BY d.id ORDER BY average, d.name`),
    rows(`SELECT date_trunc('week', v.day)::date AS week, round(avg(r.rating), 2) AS average, count(*)::int AS n FROM feedback r JOIN visits v ON v.id = r.visit_id WHERE v.day > current_date - 84 GROUP BY 1 ORDER BY 1`),
    rows(`SELECT topic, count(*)::int AS n, count(*) FILTER (WHERE answered_at IS NULL)::int AS open FROM questions WHERE at > now() - interval '30 days' GROUP BY topic ORDER BY n DESC`),
    rows(`SELECT count(*) FILTER (WHERE answered_at IS NULL)::int AS open, count(*) FILTER (WHERE answered_at IS NULL AND at < now() - interval '1 day')::int AS late, round(extract(epoch FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY answered_at - at)) / 60)::int AS minutes FROM questions WHERE at > now() - interval '30 days'`),
    rows(`SELECT id, topic, text, at, answer, answered_at AS "answeredAt" FROM questions WHERE topic IN ('complaint', 'thanks') ORDER BY id DESC LIMIT 20`)])
  return { departments, weeks, topics, answers, questions }
}

/** Administrators: everything done to a queue, searchable. Tokens only, never patients' names. */
export async function auditTrail(f: { actor: number | null; action: string; from: string | null; to: string | null; limit: number }) {
  const [entries, people, actions] = await Promise.all([
    rows(`SELECT a.id, a.at, a.action, a.detail, CASE WHEN u.role = 'patient' THEN 'A patient' ELSE u.name END AS actor, q.name AS queue, d.color, CASE WHEN t.id IS NOT NULL THEN ${TOKEN} END AS token
      FROM audit_log a JOIN queues q ON q.id = a.queue_id JOIN departments d ON d.id = q.department_id LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN tickets t ON t.id = a.ticket_id
      WHERE ($1::int IS NULL OR a.actor_id = $1) AND ($2 = '' OR a.action = $2) AND ($3::date IS NULL OR a.at >= $3::date) AND ($4::date IS NULL OR a.at < $4::date + 1) ORDER BY a.id DESC LIMIT $5`, [f.actor, f.action, f.from, f.to, f.limit]),
    rows(`SELECT id, name FROM users WHERE role <> 'patient' AND EXISTS (SELECT 1 FROM audit_log a WHERE a.actor_id = users.id) ORDER BY name`),
    rows('SELECT DISTINCT action FROM audit_log ORDER BY action')])
  return { entries, people, actions: actions.map((a) => a.action as string) }
}
