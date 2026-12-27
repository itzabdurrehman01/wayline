// What patients can ask for: a copy of everything, who may read it, and closing the account.
// And what the hospital must do in the end: erase who an old record was about.
import { randomBytes } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { checkPassword, userById, type User } from './auth.ts'
import { config } from './config.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'
import { bundle, recordOf } from './fhir.ts'
import { NUMBER } from './files.ts'
import type { Person } from './people.ts'
import { ownFile } from './records.ts'
import { SCANS } from './tests.ts'
import { DOSES } from './vaccines.ts'

export async function readPrivacy(user: User, person: Person) {
  const fileId = await ownFile(user, person)
  const { rows: [now] } = await pool.query(`SELECT f.sharing, ${NUMBER} AS number, u.texts, (SELECT keep_years FROM hospital) AS "keepYears" FROM patient_files f, users u WHERE f.id = $1 AND u.id = $2`, [fileId, user.id])
  const { rows: choices } = await pool.query('SELECT id, kind, given, at FROM consents WHERE user_id = $1 OR file_id = $2 ORDER BY id DESC LIMIT 20', [user.id, fileId])
  const { rows: systems } = await pool.query('SELECT c.name, max(r.at) AS at, count(*) AS times FROM connection_reads r JOIN connections c ON c.id = r.connection_id WHERE r.file_id = $1 GROUP BY c.id ORDER BY 2 DESC LIMIT 20', [fileId])
  return { ...now, choices, systems }
}
export const setSharing = async (user: User, person: Person, on: boolean) => { await pool.query('UPDATE patient_files SET sharing = $2 WHERE id = $1', [await ownFile(user, person), on]) }

// ---- A copy of everything ----
// The copy opens in a browser, which can't send the login. This link works for ten minutes, for one account.
export const copyLink = (user: User, version: number) => `/api/my-copy/${jwt.sign({ v: version, for: 'copy' }, config.jwtSecret, { subject: String(user.id), expiresIn: '10m' })}`
export async function ownerOfCopy(token: string): Promise<User> {
  try {
    const t = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload
    if (t.for === 'copy') {
      const u = await userById(Number(t.sub), t.v)
      if (u?.role === 'patient') return u
    }
  } catch (e) { if (!(e instanceof jwt.JsonWebTokenError)) throw e }
  throw new HttpError(404, 'This link has expired. Ask for a new copy in the app.')
}
export async function everything(user: User) {
  const rows = async (sql: string) => (await pool.query(sql, [user.id])).rows
  const files = await rows(`SELECT f.id, ${NUMBER} AS number, f.name FROM patient_files f WHERE f.owner_id = $1 ORDER BY f.member_id NULLS FIRST, f.id`)
  return {
    made: new Date().toISOString(),
    account: (await rows('SELECT name, email, phone, language, texts, created_at AS "since" FROM users WHERE id = $1'))[0],
    appointments: await rows(`SELECT a.patient_name AS name, a.day, to_char(a.at, 'HH24:MI') AS time, q.name AS with, a.status FROM appointments a JOIN queues q ON q.id = a.queue_id WHERE a.patient_id = $1 ORDER BY a.day DESC, a.at DESC`),
    bills: await rows(`SELECT v.day, v.patient_name AS name, m.total, m.paid, m.due FROM bills b JOIN bill_totals m ON m.bill_id = b.id JOIN visits v ON v.id = b.visit_id WHERE v.patient_id = $1 ORDER BY v.day DESC`),
    choices: await rows(`SELECT kind, given, at FROM consents WHERE user_id = $1 OR file_id IN (SELECT id FROM patient_files WHERE owner_id = $1) ORDER BY id`),
    questions: await rows(`SELECT topic, text, at, answer, answered_at AS "answeredAt" FROM questions WHERE user_id = $1 ORDER BY id DESC`),
    repeatMedicines: await rows(`SELECT p.medicine, r.note, r.at, r.status, r.reply FROM repeat_requests r JOIN prescriptions p ON p.id = r.prescription_id WHERE r.user_id = $1 ORDER BY r.id DESC`),
    vaccinations: await rows(`SELECT f.name, v.dose, v.given_on AS day, v.place, v.batch FROM vaccinations v JOIN patient_files f ON f.id = v.file_id WHERE f.owner_id = $1 AND v.removed_at IS NULL ORDER BY f.id, v.given_on`),
    pregnancies: await rows(`SELECT f.name, p.due_on AS "dueOn", p.status, (SELECT count(*) FROM pregnancy_visits c WHERE c.pregnancy_id = p.id) AS visits FROM pregnancies p JOIN patient_files f ON f.id = p.file_id WHERE f.owner_id = $1 ORDER BY p.id DESC`),
    scans: await rows(`SELECT v.patient_name AS name, o.scan, o.done_at AS at, o.findings, o.conclusion FROM scan_orders o JOIN visits v ON v.id = o.visit_id JOIN patient_files f ON f.id = v.file_id WHERE f.owner_id = $1 AND o.status = 'done' ORDER BY o.id DESC`),
    letters: await rows(`SELECT f.name, r.at, r.hospital, r.department, r.reason, r.reply FROM referrals r JOIN patient_files f ON f.id = r.file_id WHERE f.owner_id = $1 ORDER BY r.id DESC`),
    homeReadings: await rows(`SELECT f.name, h.at, h.systolic, h.diastolic, h.pulse, h.sugar, h.fasting, h.weight::float AS weight FROM home_readings h JOIN patient_files f ON f.id = h.file_id WHERE f.owner_id = $1 AND h.removed_at IS NULL ORDER BY h.at DESC`),
    dosesTaken: await rows(`SELECT f.name, p.medicine, t.day, t.slot FROM dose_ticks t JOIN prescriptions p ON p.id = t.prescription_id JOIN visits v ON v.id = p.visit_id JOIN patient_files f ON f.id = v.file_id WHERE f.owner_id = $1 ORDER BY t.day DESC, t.at DESC`),
    sharedLinks: await rows(`SELECT f.name, s.shown_to AS "shownTo", s.at, s.open_until AS "openUntil", s.opens FROM shared_records s JOIN patient_files f ON f.id = s.file_id WHERE f.owner_id = $1 ORDER BY s.id DESC`),
    openedBy: await rows(`SELECT f.name AS file, u.name AS by, w.at FROM file_views w JOIN users u ON u.id = w.user_id JOIN patient_files f ON f.id = w.file_id WHERE f.owner_id = $1
      UNION ALL SELECT f.name, c.name, r.at FROM connection_reads r JOIN connections c ON c.id = r.connection_id JOIN patient_files f ON f.id = r.file_id WHERE f.owner_id = $1 ORDER BY at DESC`),
    records: await Promise.all(files.map(async (f) => ({ name: f.name, number: f.number, fhir: bundle(await recordOf(f.id), 'collection') }))),
  }
}
const safe = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const day = (v: unknown) => new Date(String(v).length === 10 ? `${v}T12:00` : v as string).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: config.timeZone })
/** The same copy, for reading and printing. */
export function copyPage(d: Awaited<ReturnType<typeof everything>>, token: string) {
  const table = (title: string, rows: unknown[][]) => rows.length ? `<h3>${title}</h3><table>${rows.map((r) => `<tr>${r.map((c) => `<td>${safe(c)}</td>`).join('')}</tr>`).join('')}</table>` : ''
  const person = (r: (typeof d.records)[number]) => {
    const of = (type: string) => r.fhir.entry.map((e) => e.resource as any).filter((x) => x.resourceType === type)
    const value = (o: any): string => o.component ? o.component.map((c: any) => c.valueQuantity.value).join('/') + ' mmHg' : o.valueQuantity ? `${o.valueQuantity.value} ${o.valueQuantity.unit}` : o.valueString
    return `<section><h2>${safe(r.name)}, ${r.number}</h2>${r.fhir.entry.length > 1 ? '' : '<p>Nothing has been recorded yet.</p>'}${table('Allergies', of('AllergyIntolerance').map((a) => [a.code.text, a.note?.[0].text]))}${table('Conditions and diagnoses', of('Condition').map((c) => [day(c.recordedDate), c.code.text]))}${
      table('Medicines', [...of('MedicationRequest').map((m) => [day(m.authoredOn), m.medicationCodeableConcept.text, m.dosageInstruction[0].text]), ...of('MedicationStatement').map((m) => ['Now', m.medicationCodeableConcept.text, m.dosage?.[0].text])])}${
      table('Readings and results', of('Observation').map((o) => [day(o.effectiveDateTime), o.code.text, value(o), o.referenceRange ? `Usual: ${o.referenceRange[0].text}` : '']))}${table('Visits', of('Encounter').map((v) => [day(v.period.start), v.type?.[0].text]))}</section>`
  }
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Your data at the hospital</title>
<style>body{font:17px/1.5 system-ui,sans-serif;max-width:46rem;margin:0 auto;padding:1.5rem;color:#11262c;background:#fff}h1{line-height:1.15}section{border-top:3px solid #11262c;margin-top:2rem}h3{margin:1.25rem 0 .25rem}table{width:100%;border-collapse:collapse}td{padding:.4rem .75rem .4rem 0;border-top:1px solid #cfd9dc;vertical-align:top;overflow-wrap:anywhere}a{color:#1d5fc4}@media print{.no-print{display:none}}</style>
<h1>Everything the hospital keeps about you</h1><p>Made for ${safe(d.account.name)} on ${day(d.made)}. The doctor’s working notes aren’t included. Ask the hospital if you want to see them.</p>
<p class="no-print"><a href="/api/my-copy/${safe(token)}?as=json" download="wayline-my-data.json">Download as a file other health systems can read</a></p>
<section><h2>Your account</h2>${table('Details', [['Name', d.account.name], ['Email', d.account.email], ['Phone', d.account.phone || 'None'], ['Since', day(d.account.since)]])}${
  table('Your choices', d.choices.map((c) => [day(c.at), c.kind === 'texts' ? 'Text messages' : 'Sharing with other health systems', c.given ? 'Yes' : 'No']))}${
  table('Appointments', d.appointments.map((a) => [day(a.day), a.time, a.name, a.with, a.status]))}${table('Bills', d.bills.map((b) => [day(b.day), b.name, `Total ${(b.total / 100).toFixed(2)}`, `Paid ${(b.paid / 100).toFixed(2)}`]))}${
  table('Your questions', d.questions.map((q) => [day(q.at), q.text, q.answer ?? 'Not answered yet']))}${table('Medicines asked for again', d.repeatMedicines.map((r) => [day(r.at), r.medicine, r.status, r.reply]))}${
  table('Scans', d.scans.map((o) => [day(o.at), o.name, SCANS[o.scan]?.name ?? o.scan, o.conclusion]))}${table('Letters to other hospitals', d.letters.map((l) => [day(l.at), l.name, l.hospital, l.reason]))}${
  table('Vaccinations', d.vaccinations.map((v) => [day(v.day), v.name, DOSES[v.dose]?.name ?? v.dose, v.place]))}${table('Pregnancies', d.pregnancies.map((p) => [p.name, `Due ${day(p.dueOn)}`, `${p.visits} visits`]))}${
  table('Readings from home', d.homeReadings.map((r) => [day(r.at), r.name, [r.systolic && `${r.systolic}/${r.diastolic} mmHg`, r.pulse && `pulse ${r.pulse}`, r.sugar && `sugar ${r.sugar} mg/dL`, r.weight && `${r.weight} kg`].filter(Boolean).join(', ')]))}${
  table('Doses you ticked', d.dosesTaken.map((t) => [day(t.day), t.name, t.medicine, t.slot]))}${table('Links to your record', d.sharedLinks.map((s) => [day(s.at), s.name, s.shownTo, `Opened ${s.opens} times`]))}${
  table('Who opened your files', d.openedBy.map((o) => [day(o.at), o.by, o.file]))}</section>${d.records.map(person).join('')}</html>`
}

// ---- Closing an account ----
/**
 * The login, contact details and family list go at once. A hospital must keep treatment records for some
 * years, so the files stay, no longer joined to an account, until eraseOld() reaches them.
 */
export async function closeAccount(user: User, typed: string | null): Promise<{ queueIds: number[] }> {
  if (typed !== null) {
    const { rows: [u] } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [user.id])
    if (!(await checkPassword(typed, u.password_hash))) throw new HttpError(403, 'That password isn’t right.')
  }
  return tx(async (db) => {
    await db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [user.id])
    const { rowCount: here } = await db.query(
      `SELECT 1 FROM tickets WHERE patient_id = $1 AND day = current_date AND status IN ('waiting', 'called', 'serving', 'skipped')
       UNION ALL SELECT 1 FROM stays s JOIN patient_files f ON f.id = s.file_id WHERE f.owner_id = $1 AND s.status IN ('waiting', 'in')`, [user.id])
    if (here) throw new HttpError(409, 'Someone on this account is in a queue or on a ward. Close it after the visit.')
    const { rows: freed } = await db.query(`UPDATE appointments SET status = 'cancelled' WHERE patient_id = $1 AND status = 'booked' AND day >= current_date RETURNING queue_id`, [user.id])
    await db.query('DELETE FROM sessions WHERE user_id = $1', [user.id])
    await db.query('UPDATE patient_files SET owner_id = NULL, member_id = NULL, sharing = false, dose_alerts = false WHERE owner_id = $1', [user.id])
    await db.query('UPDATE shared_records SET stopped_at = coalesce(stopped_at, now()) WHERE by_id = $1', [user.id])
    await db.query(`UPDATE members SET name = 'Removed', archived_at = coalesce(archived_at, now()) WHERE owner_id = $1`, [user.id])
    await db.query(`UPDATE repeat_requests SET status = 'cancelled' WHERE user_id = $1 AND status IN ('asked', 'approved')`, [user.id])
    for (const table of ['questions', 'push_tokens', 'browser_alerts', 'password_resets', 'phone_checks', 'consents', 'recovery_codes', 'code_tries']) await db.query(`DELETE FROM ${table} WHERE user_id = $1`, [user.id])
    await db.query(
      `UPDATE users SET name = 'Closed account', email = 'closed-' || id || '@closed.invalid', phone = NULL, password_hash = $2, active = false, closed_at = now(), token_version = token_version + 1 WHERE id = $1`,
      [user.id, `${randomBytes(16).toString('hex')}:${randomBytes(64).toString('hex')}`]) // no password matches
    return { queueIds: [...new Set(freed.map((a) => a.queue_id as number))] }
  })
}

// ---- Erasing old records ----
// Only when the hospital has said how long it keeps them. Never for an open account, an unpaid bill, or someone expected.
const OLD = `SELECT f.id FROM patient_files f WHERE f.erased_at IS NULL AND f.owner_id IS NULL
  AND greatest(f.created_at::date, (SELECT max(v.day) FROM visits v WHERE v.file_id = f.id), (SELECT max(s.left_at)::date FROM stays s WHERE s.file_id = f.id)) < current_date - make_interval(years => $1)
  AND NOT EXISTS (SELECT 1 FROM stays s WHERE s.file_id = f.id AND s.status IN ('waiting', 'in'))
  AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.file_id = f.id AND a.status = 'booked' AND a.day >= current_date)
  AND NOT EXISTS (SELECT 1 FROM visits v JOIN bills b ON b.visit_id = v.id JOIN bill_totals m ON m.bill_id = b.id WHERE v.file_id = f.id AND m.due <> 0)`
export const keepBody = z.object({ years: z.number().int().min(1).max(50).nullable(), sure: z.boolean().default(false) })
/** Everything that says who it was, and everything written in someone's own words. Counts for reports stay. */
export const eraseOld = () => tx(async (db) => {
  const { rows: [{ years }] } = await db.query('SELECT keep_years AS years FROM hospital')
  if (!years) return 0
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('erase old records'))`)
  const ids = (await db.query(`${OLD} LIMIT 500 FOR UPDATE OF f`, [years])).rows.map((r) => r.id as number)
  if (!ids.length) return 0
  const visits = 'SELECT id FROM visits WHERE file_id = ANY($1)', stays = 'SELECT id FROM stays WHERE file_id = ANY($1)', tickets = `SELECT t.id FROM tickets t JOIN visits v ON v.id = t.visit_id WHERE v.file_id = ANY($1)`
  for (const sql of [
    `UPDATE patient_files SET name = 'Erased', phone = NULL, born = NULL, sex = NULL, blood_group = NULL, sharing = false, erased_at = now() WHERE id = ANY($1)`,
    'DELETE FROM health_notes WHERE file_id = ANY($1)', 'DELETE FROM consents WHERE file_id = ANY($1)',
    `DELETE FROM ambulance_steps WHERE call_id IN (SELECT id FROM ambulance_calls WHERE ticket_id IN (${tickets}))`, `DELETE FROM ambulance_calls WHERE ticket_id IN (${tickets})`,
    `UPDATE triages SET reason = '' WHERE ticket_id IN (${tickets})`, `UPDATE tickets SET advice = NULL, priority_reason = CASE WHEN priority THEN 'Erased' END WHERE id IN (${tickets})`,
    `UPDATE consultations SET complaint = '', notes = '', diagnosis = '' WHERE visit_id IN (${visits})`, `UPDATE prescriptions SET note = '', handled_note = '', allergy_reason = NULL WHERE visit_id IN (${visits})`,
    `UPDATE lab_orders SET note = '', results = NULL, before = '[]' WHERE visit_id IN (${visits})`, `DELETE FROM vitals WHERE visit_id IN (${visits})`,
    `UPDATE stays SET reason = '' WHERE file_id = ANY($1)`, `DELETE FROM stay_notes WHERE stay_id IN (${stays})`, `DELETE FROM discharge_summaries WHERE stay_id IN (${stays})`, `DELETE FROM visitor_passes WHERE stay_id IN (${stays})`,
    `DELETE FROM ward_tasks WHERE stay_id IN (${stays})`, `UPDATE ward_medicines SET note = '', allergy_reason = NULL WHERE stay_id IN (${stays})`,
    `UPDATE ward_doses SET note = CASE WHEN given THEN '' ELSE 'Erased' END WHERE medicine_id IN (SELECT id FROM ward_medicines WHERE stay_id IN (${stays}))`,
    `UPDATE repeat_requests SET note = '', reply = CASE WHEN status = 'refused' THEN 'Erased' ELSE '' END WHERE prescription_id IN (SELECT id FROM prescriptions WHERE visit_id IN (${visits}))`,
    `DELETE FROM scan_images WHERE order_id IN (SELECT id FROM scan_orders WHERE visit_id IN (${visits}))`, `UPDATE scan_orders SET question = '', risk_reason = NULL, findings = '', conclusion = '', before = '[]' WHERE visit_id IN (${visits})`,
    'DELETE FROM home_readings WHERE file_id = ANY($1)', 'DELETE FROM shared_records WHERE file_id = ANY($1)', 'DELETE FROM dose_reminders WHERE file_id = ANY($1)', `DELETE FROM dose_ticks WHERE prescription_id IN (SELECT id FROM prescriptions WHERE visit_id IN (${visits}))`,
    'DELETE FROM referrals WHERE file_id = ANY($1)', `UPDATE ward_supplies SET note = '' WHERE medicine_id IN (SELECT id FROM ward_medicines WHERE stay_id IN (${stays}))`,
    'DELETE FROM vaccinations WHERE file_id = ANY($1)', 'DELETE FROM vaccine_reminders WHERE file_id = ANY($1)', 'UPDATE births SET note = \'\', baby_file_id = NULL WHERE baby_file_id = ANY($1)',
    `DELETE FROM pregnancy_visits WHERE pregnancy_id IN (SELECT id FROM pregnancies WHERE file_id = ANY($1))`, `UPDATE pregnancies SET watch = '', end_note = '' WHERE file_id = ANY($1)`,
    `UPDATE bills SET policy = '' WHERE visit_id IN (${visits})`,
    `UPDATE blood_requests SET reason = '' WHERE file_id = ANY($1)`, `UPDATE appointments SET patient_name = 'Erased', phone = NULL WHERE file_id = ANY($1)`,
    `UPDATE visits SET patient_name = 'Erased', phone = NULL WHERE file_id = ANY($1)`,
  ]) await db.query(sql, [ids])
  await db.query('DELETE FROM texts WHERE at < now() - make_interval(years => $1)', [years])
  await db.query('INSERT INTO erasures (files) VALUES ($1)', [ids.length])
  return ids.length
})
export async function keepFor(b: z.infer<typeof keepBody>): Promise<{ saved: boolean; due: number }> {
  const due = b.years ? (await pool.query(`SELECT count(*) AS due FROM (${OLD}) x`, [b.years])).rows[0].due as number : 0
  if (due && !b.sure) return { saved: false, due }
  await pool.query('UPDATE hospital SET keep_years = $1', [b.years])
  return { saved: true, due }
}
export async function retention() {
  const { rows: [r] } = await pool.query(
    `SELECT h.keep_years AS years, (SELECT count(*) FROM users WHERE closed_at IS NOT NULL) AS closed, (SELECT count(*) FROM patient_files WHERE erased_at IS NULL) AS files FROM hospital h`)
  return { ...r, erasures: (await pool.query('SELECT id, at, files FROM erasures ORDER BY id DESC LIMIT 10')).rows }
}
