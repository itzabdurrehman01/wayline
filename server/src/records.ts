// Patient records. The rule for reading: only on a day the patient is with you,
// only the parts your work needs, and every opening is recorded.
import { z } from 'zod'
import type { User } from './auth.ts'
import { book } from './appointments.ts'
import { HOME } from './between.ts'
import { chargeVisit } from './billing.ts'
import { pool, tx, type Db } from './db.ts'
import { HttpError } from './errors.ts'
import { fileFor, NUMBER } from './files.ts'
import type { Person } from './people.ts'
import type { Change } from './queue.ts'
import { inStock, takeStock } from './stock.ts'
import { allergyClash, readResults, SCANS, TESTS } from './tests.ts'
import { wardOrder } from './wards.ts'

type Kind = 'clinic' | 'nurse' | 'lab' | 'pharmacy' | 'imaging'
const short = (max: number) => z.string().trim().max(max, `Keep it under ${max} characters.`).default('')
const reading = (low: number, high: number, what: string) => z.number().min(low, `Check the ${what}.`).max(high, `Check the ${what}.`).nullable().default(null)

export const vitalsBody = z.object({
  temperature: reading(30, 45, 'temperature'), systolic: reading(50, 280, 'blood pressure'), diastolic: reading(20, 180, 'blood pressure'),
  pulse: reading(20, 250, 'pulse'), oxygen: reading(50, 100, 'oxygen level'), weight: reading(0.5, 400, 'weight'),
}).refine((v) => Object.values(v).some((x) => x !== null), 'Enter at least one reading.')
  .refine((v) => (v.systolic === null) === (v.diastolic === null) && (v.systolic === null || v.systolic > v.diastolic!), 'Enter both blood pressure numbers, the higher one first.')
export const noteBody = z.object({ kind: z.enum(['allergy', 'condition', 'medicine']), name: z.string().trim().min(2, 'Enter a name.').max(80), detail: short(160) })
export const consultationBody = z.object({ complaint: short(300), notes: short(3000), diagnosis: short(300) })
export const prescriptionBody = z.object({
  medicine: z.string().trim().min(2, 'Enter the medicine.').max(120), dose: z.string().trim().min(1, 'Enter the dose.').max(60),
  howOften: z.string().trim().min(1, 'Enter how often to take it.').max(80), days: z.number().int().min(1).max(365).nullable().default(null),
  note: short(200), allergyReason: short(200),
})
export const detailsBody = z.object({ born: z.iso.date('Enter a date.').nullable().default(null), sex: z.enum(['female', 'male', 'other']).nullable().default(null) })
  .refine((d) => !d.born || (d.born <= new Date().toISOString().slice(0, 10) && d.born > '1900-01-01'), 'Check the date of birth.')

/** What this person may see in a file today. Throws if the patient isn't with them. */
export async function access(db: Db, user: User, fileId: number): Promise<Set<Kind>> {
  const { rows } = await db.query(
    `SELECT DISTINCT d.kind FROM visits v JOIN queues q ON q.id = ANY(v.route) OR EXISTS (SELECT 1 FROM tickets t WHERE t.visit_id = v.id AND t.queue_id = q.id)
       JOIN departments d ON d.id = q.department_id
     WHERE v.file_id = $1 AND v.day = current_date AND CASE WHEN $3 = 'nurse' THEN d.kind = 'clinic'
       ELSE $3 = 'staff' AND EXISTS (SELECT 1 FROM staff_queues s WHERE s.queue_id = q.id AND s.user_id = $2) END`, [fileId, user.id, user.role])
  // The laboratory, pharmacy and imaging serve people in bed, who never stand in their queue.
  if (user.role === 'staff') rows.push(...(await db.query(
    `SELECT DISTINCT d.kind FROM staff_queues w JOIN queues q ON q.id = w.queue_id AND q.archived_at IS NULL JOIN departments d ON d.id = q.department_id JOIN stays s ON s.file_id = $1
     WHERE w.user_id = $2 AND CASE d.kind WHEN 'lab' THEN EXISTS (SELECT 1 FROM lab_orders o WHERE o.stay_id = s.id AND (o.status = 'ordered' OR o.done_at::date = current_date))
       WHEN 'imaging' THEN EXISTS (SELECT 1 FROM scan_orders o WHERE o.stay_id = s.id AND (o.status = 'ordered' OR o.done_at::date = current_date))
       WHEN 'pharmacy' THEN EXISTS (SELECT 1 FROM ward_supplies x JOIN ward_medicines m ON m.id = x.medicine_id WHERE m.stay_id = s.id AND (x.status = 'asked' OR x.handled_at::date = current_date)) ELSE false END`, [fileId, user.id])).rows)
  // People on a ward are with its nurses, their doctor and their surgeon for as long as they stay.
  const { rowCount: staying } = await db.query(
    `SELECT 1 FROM stays s WHERE s.file_id = $1 AND (s.status IN ('waiting', 'in') OR s.left_at::date = current_date)
       AND ($3 = 'nurse' OR s.doctor_id = $2 OR EXISTS (SELECT 1 FROM operations o WHERE o.stay_id = s.id AND o.surgeon_id = $2 AND o.status = 'booked'))`, [fileId, user.id, user.role])
  if (!rows.length && !staying) {
    // A newborn has no visits of their own yet, so whoever looks after the mother can open the file.
    const { rows: [born] } = await db.query(`SELECT p.file_id AS mother FROM births b JOIN pregnancies p ON p.id = b.pregnancy_id WHERE b.baby_file_id = $1 AND b.born_at > now() - interval '28 days'`, [fileId])
    if (born) return access(db, user, born.mother)
  }
  if (!rows.length && !staying) throw new HttpError(403, 'You can open a patient’s file only on a day they’re with you.')
  return new Set(user.role === 'nurse' ? ['nurse'] : [...rows.map((r) => r.kind), ...(staying ? ['clinic' as const] : [])])
}
export function need(scope: Set<Kind>, ...kinds: Kind[]) {
  if (!kinds.some((k) => scope.has(k))) throw new HttpError(403, 'Your role can’t change this part of the file.')
}

/** Doctors and nurses treating this patient now. */
export const assertClinic = async (user: User, fileId: number) => need(await access(pool, user, fileId), 'clinic', 'nurse')

const PERSON = `f.id, ${NUMBER} AS number, f.name, f.born, date_part('year', age(f.born))::int AS age, f.sex, f.blood_group AS "bloodGroup"`
const by = (column: string) => `(SELECT name FROM users u WHERE u.id = ${column})`
const NOTES = `SELECT n.id, n.kind, n.name, n.detail, ${by('n.added_by')} AS by, n.added_by = $2 AS mine FROM health_notes n WHERE n.file_id = $1 AND n.removed_at IS NULL ORDER BY n.id`
const VITALS = `SELECT r.id, r.at, r.at::date AS day, r.temperature, r.systolic, r.diastolic, r.pulse, r.oxygen, r.weight, ${by('r.by_id')} AS by FROM vitals r JOIN visits v ON v.id = r.visit_id WHERE v.file_id = $1 ORDER BY r.id DESC LIMIT 12`
const CONSULTATIONS = `SELECT c.ticket_id AS id, c.visit_id AS "visitId", v.day, c.complaint, c.notes, c.diagnosis, t.advice, q.name AS queue, d.name AS department
  FROM consultations c JOIN visits v ON v.id = c.visit_id JOIN tickets t ON t.id = c.ticket_id JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id WHERE v.file_id = $1 ORDER BY c.ticket_id DESC LIMIT 30`
const PRESCRIPTIONS = `SELECT p.id, p.visit_id AS "visitId", p.ticket_id AS "ticketId", v.day, v.day = current_date AS today, p.medicine, p.dose, p.how_often AS "howOften", p.days, p.note, p.allergy_reason AS "allergyReason", p.status, p.packs, CASE WHEN p.status = 'ordered' THEN ${inStock()} END AS "inStock", p.handled_note AS "handledNote", q.name AS queue
  FROM prescriptions p JOIN visits v ON v.id = p.visit_id JOIN tickets t ON t.id = p.ticket_id JOIN queues q ON q.id = t.queue_id WHERE v.file_id = $1 AND p.status <> 'cancelled' ORDER BY p.visit_id DESC, p.id LIMIT 60`
const ORDERS = `SELECT o.id, o.visit_id AS "visitId", o.ticket_id AS "ticketId", o.stay_id AS "stayId", o.at::date AS day, (v.day = current_date OR (o.stay_id IS NOT NULL AND (o.status = 'ordered' OR o.done_at::date = current_date))) AS today, o.test, o.status, o.results, o.note, o.done_at AS "doneAt", o.corrected_at IS NOT NULL AS corrected, jsonb_array_length(o.before) AS corrections, coalesce(q.name, 'Ward') AS queue
  FROM lab_orders o JOIN visits v ON v.id = o.visit_id LEFT JOIN tickets t ON t.id = o.ticket_id LEFT JOIN queues q ON q.id = t.queue_id WHERE v.file_id = $1 AND o.status <> 'cancelled' ORDER BY o.visit_id DESC, o.id LIMIT 60`
const named = (rows: { test: string }[]) => rows.map((r) => ({ ...r, name: TESTS[r.test]?.name ?? r.test }))

/** Screens refresh by themselves, so one sitting counts as one opening. */
export const openFile = (user: User, fileId: number) => pool.query(`INSERT INTO file_views (file_id, user_id) SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM file_views WHERE file_id = $1 AND user_id = $2 AND at > now() - interval '10 minutes')`, [fileId, user.id])

export async function readFile(user: User, fileId: number) {
  const scope = await access(pool, user, fileId)
  await openFile(user, fileId)
  const read = async (sql: string, ...kinds: Kind[]) => kinds.some((k) => scope.has(k)) ? (await pool.query(sql, sql === NOTES ? [fileId, user.id] : [fileId])).rows : null
  const { rows: [patient] } = await pool.query(`SELECT ${PERSON} FROM patient_files f WHERE f.id = $1`, [fileId])
  const { rows: [serving] } = await pool.query(
    `SELECT t.id FROM tickets t JOIN visits v ON v.id = t.visit_id JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id JOIN staff_queues s ON s.queue_id = q.id AND s.user_id = $2
     WHERE v.file_id = $1 AND t.day = current_date AND t.status = 'serving' AND d.kind = 'clinic'`, [fileId, user.id])
  const notes = await read(NOTES, 'clinic', 'nurse', 'lab', 'pharmacy', 'imaging')
  const [vitals, home, consultations, prescriptions, orders] = await Promise.all([
    read(VITALS, 'clinic', 'nurse'), read(HOME, 'clinic', 'nurse'), read(CONSULTATIONS, 'clinic'), read(PRESCRIPTIONS, 'clinic', 'pharmacy'), read(ORDERS, 'clinic', 'lab')])
  const { rows: [stay] } = await pool.query(`SELECT id FROM stays WHERE file_id = $1 AND (status IN ('waiting', 'in') OR left_at::date = current_date) ORDER BY id DESC LIMIT 1`, [fileId])
  const { rows: [seen] } = await pool.query(
    `SELECT x.level, x.reason, x.at, u.name AS by FROM triages x JOIN users u ON u.id = x.by_id JOIN tickets t ON t.id = x.ticket_id JOIN visits v ON v.id = t.visit_id WHERE v.file_id = $1 AND t.day = current_date ORDER BY x.id DESC LIMIT 1`, [fileId])
  return {
    triage: scope.has('clinic') || scope.has('nurse') ? seen ?? null : null,
    stayId: scope.has('clinic') || scope.has('nurse') ? stay?.id ?? null : null,
    patient, can: [...scope], ticketId: serving?.id ?? null, // the consultation that can be written in now
    notes: (scope.has('lab') || scope.has('imaging')) && scope.size === 1 ? notes!.filter((n) => n.kind === 'allergy') : notes,
    vitals, home, consultations, prescriptions, orders: orders && named(orders as { test: string }[]),
  }
}

/** The patient's own view. Leaves out the doctor's working notes, and shows who has opened the file. */
export const readHealth = async (user: User, person: Person) => {
  const fileId = await fileFor(pool, { ownerId: user.id, memberId: person.memberId, name: person.name, phone: user.phone })
  const all = async (sql: string) => (await pool.query(sql, sql === NOTES ? [fileId, user.id] : [fileId])).rows
  const [patient, notes, vitals, consultations, prescriptions, orders] = await Promise.all([`SELECT ${PERSON} FROM patient_files f WHERE f.id = $1`, NOTES, VITALS, CONSULTATIONS, PRESCRIPTIONS, ORDERS].map(all))
  const { rows: opened } = await pool.query(
    `SELECT u.name, max(w.at) AS at, count(*) AS times FROM file_views w JOIN users u ON u.id = w.user_id WHERE w.file_id = $1 GROUP BY u.id ORDER BY 2 DESC LIMIT 20`, [fileId])
  return {
    patient: patient[0], notes, vitals, opened,
    stays: await all(`SELECT s.id, s.admitted_at::date AS "from", s.left_at::date AS "to", h.diagnosis, h.treatment, h.medicines, h.advice, u.name AS doctor FROM discharge_summaries h JOIN stays s ON s.id = h.stay_id JOIN users u ON u.id = h.by_id WHERE s.file_id = $1 ORDER BY s.id DESC`),
    diagnoses: consultations.filter((c) => c.diagnosis).map((c) => ({ id: c.id, day: c.day, queue: c.queue, diagnosis: c.diagnosis })),
    prescriptions: prescriptions.map(({ allergyReason, inStock, packs, ...p }) => p), orders: named(orders as { test: string }[]),
  }
}
export const ownFile = (user: User, person: Person) => fileFor(pool, { ownerId: user.id, memberId: person.memberId, name: person.name, phone: user.phone })

export async function saveDetails(fileId: number, d: z.infer<typeof detailsBody>, bloodGroup?: string | null) {
  await pool.query('UPDATE patient_files SET born = $2, sex = $3, blood_group = CASE WHEN $5 THEN $4 ELSE blood_group END WHERE id = $1', [fileId, d.born, d.sex, bloodGroup ?? null, bloodGroup !== undefined])
}
export async function staffDetails(user: User, fileId: number, d: z.infer<typeof detailsBody>, bloodGroup: string | null) {
  need(await access(pool, user, fileId), 'clinic', 'nurse')
  await saveDetails(fileId, d, bloodGroup)
}

export const addNote = (user: User, fileId: number, n: z.infer<typeof noteBody>) =>
  pool.query('INSERT INTO health_notes (file_id, kind, name, detail, added_by) VALUES ($1, $2, $3, $4, $5)', [fileId, n.kind, n.name, n.detail, user.id])
export async function staffNote(user: User, fileId: number, n: z.infer<typeof noteBody>) {
  need(await access(pool, user, fileId), 'clinic', 'nurse', 'pharmacy')
  await addNote(user, fileId, n)
}
/** Patients can take back only what they added; what the hospital recorded stays. */
export async function removeNote(user: User, fileId: number, noteId: number) {
  if (user.role !== 'patient') need(await access(pool, user, fileId), 'clinic', 'nurse', 'pharmacy')
  const { rowCount } = await pool.query('UPDATE health_notes SET removed_at = now(), removed_by = $3 WHERE id = $1 AND file_id = $2 AND removed_at IS NULL AND ($4 OR added_by = $3)', [noteId, fileId, user.id, user.role !== 'patient'])
  if (!rowCount) throw new HttpError(409, 'Only the hospital can remove this. Tell the doctor or nurse if it’s wrong.')
}

export async function addVitals(user: User, fileId: number, r: z.infer<typeof vitalsBody>) {
  need(await access(pool, user, fileId), 'clinic', 'nurse')
  const { rowCount } = await pool.query(
    `INSERT INTO vitals (visit_id, by_id, temperature, systolic, diastolic, pulse, oxygen, weight)
     SELECT v.id, $2, $3, $4, $5, $6, $7, $8 FROM visits v LEFT JOIN stays s ON s.visit_id = v.id AND s.status IN ('waiting', 'in')
     WHERE v.file_id = $1 AND (v.day = current_date OR s.id IS NOT NULL) ORDER BY s.id IS NULL, v.id DESC LIMIT 1`, [fileId, user.id, r.temperature, r.systolic, r.diastolic, r.pulse, r.oxygen, r.weight])
  if (!rowCount) throw new HttpError(409, 'Readings belong to a visit. Ask reception to add one for this patient first.')
}

/** The consultation being held now. Locked, so it can't end while something is added to it. */
export async function consulting(db: Db, user: User, ticketId: number) {
  const { rows: [t] } = await db.query(
    `SELECT t.id, t.visit_id AS visit, v.file_id AS file, t.queue_id AS queue, t.patient_id, t.member_id, v.patient_name AS name, v.language, v.texts, v.phone, t.status
     FROM tickets t JOIN visits v ON v.id = t.visit_id JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id JOIN staff_queues s ON s.queue_id = q.id AND s.user_id = $2
     WHERE t.id = $1 AND t.day = current_date AND d.kind = 'clinic' FOR SHARE OF t`, [ticketId, user.id])
  if (!t) throw new HttpError(403, 'Only the doctor seeing this patient can do this.')
  if (t.status !== 'serving') throw new HttpError(409, 'This consultation isn’t in progress, so it can’t be changed.')
  return t
}

export const saveConsultation = (user: User, ticketId: number, c: z.infer<typeof consultationBody>) => tx(async (db) => {
  const t = await consulting(db, user, ticketId)
  await db.query(
    `INSERT INTO consultations (ticket_id, visit_id, by_id, complaint, notes, diagnosis) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (ticket_id) DO UPDATE SET by_id = $3, complaint = $4, notes = $5, diagnosis = $6, updated_at = now()`, [ticketId, t.visit, user.id, c.complaint, c.notes, c.diagnosis])
})

/** Returns a warning instead of saving when the patient is allergic, until the doctor gives a reason. */
export const prescribe = (user: User, ticketId: number, p: z.infer<typeof prescriptionBody>): Promise<string | null> => tx(async (db) => {
  const t = await consulting(db, user, ticketId)
  const { rows } = await db.query(`SELECT name FROM health_notes WHERE file_id = $1 AND kind = 'allergy' AND removed_at IS NULL`, [t.file])
  const clash = allergyClash(p.medicine, rows.map((r) => r.name))
  if (clash && !p.allergyReason) return `${t.name} is allergic to ${clash}.`
  await db.query('INSERT INTO prescriptions (visit_id, ticket_id, by_id, medicine, dose, how_often, days, note, allergy_reason) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
    [t.visit, ticketId, user.id, p.medicine, p.dose, p.howOften, p.days, p.note, clash ? p.allergyReason : null])
  return null
})

export const orderTests = (user: User, ticketId: number, tests: string[]) => tx(async (db) => {
  const t = await consulting(db, user, ticketId)
  await db.query('INSERT INTO lab_orders (visit_id, ticket_id, by_id, test) SELECT $1, $2, $3, unnest($4::text[]) ON CONFLICT DO NOTHING', [t.visit, ticketId, user.id, tests])
})

/** Takes back a medicine or test that nobody has started on. */
export const withdraw = (user: User, table: 'prescriptions' | 'lab_orders', id: number): Promise<number> => tx(async (db) => {
  const { rows: [row] } = await db.query(`SELECT ticket_id, visit_id, to_jsonb(x)->>'stay_id' AS stay FROM ${table} x WHERE id = $1`, [id])
  if (!row) throw new HttpError(404, 'That no longer exists.')
  if (row.stay) await wardOrder(db, user, Number(row.stay)); else await consulting(db, user, row.ticket_id)
  const { rowCount } = await db.query(`UPDATE ${table} SET status = 'cancelled' WHERE id = $1 AND status = 'ordered'`, [id])
  if (!rowCount) throw new HttpError(409, 'It’s already been handled, so it can’t be taken back.')
  return row.visit_id
})

export const followUp = (user: User, ticketId: number, w: { day: string; time: string }): Promise<Change & { bookingId: number }> => tx((db) => consulting(db, user, ticketId))
  .then((t) => book(user, t.queue, { patientId: t.patient_id, memberId: t.member_id, name: t.name, phone: t.phone, fileId: t.file, language: t.language, texts: t.texts }, w))

export type Handled = { visit: number; owner: number | null; person: string | null }
const HANDLED = `(SELECT v.patient_id FROM visits v WHERE v.id = visit_id) AS owner, (SELECT m.name FROM visits v JOIN members m ON m.id = v.member_id WHERE v.id = visit_id) AS person`

export async function saveResult(user: User, orderId: number, values: Record<string, string>, note: string, correct: boolean): Promise<Handled> {
  const { rows: [o] } = await pool.query('SELECT o.test, v.file_id FROM lab_orders o JOIN visits v ON v.id = o.visit_id WHERE o.id = $1', [orderId])
  if (!o) throw new HttpError(404, 'That test no longer exists.')
  need(await access(pool, user, o.file_id), 'lab')
  const results = readResults(o.test, values)
  if (!results) throw new HttpError(400, 'Enter every result as a number, or choose one from the list.')
  // Only one of two people saving at once can win. A correction keeps what it replaced.
  return tx(async (db) => {
    const { rows: [done] } = await db.query(
    `UPDATE lab_orders SET before = CASE WHEN status = 'done' THEN before || jsonb_build_array(jsonb_build_object('results', results, 'note', note, 'by', done_by, 'at', coalesce(corrected_at, done_at))) ELSE before END,
       corrected_at = CASE WHEN status = 'done' THEN now() END, done_at = coalesce(done_at, now()), read_by = NULL, read_at = NULL, status = 'done', results = $2, note = $3, done_by = $4
     WHERE id = $1 AND status = $5 RETURNING visit_id AS visit, ${HANDLED}`, [orderId, JSON.stringify(results), note, user.id, correct ? 'done' : 'ordered'])
    if (!done) throw new HttpError(409, 'Someone has already saved this result. The file is now up to date.')
    await chargeVisit(db, done.visit)
    return done
  })
}

export async function dispense(user: User, id: number, given: boolean, note: string, packs = 1): Promise<Handled> {
  const { rows: [p] } = await pool.query('SELECT v.file_id FROM prescriptions p JOIN visits v ON v.id = p.visit_id WHERE p.id = $1', [id])
  if (!p) throw new HttpError(404, 'That prescription no longer exists.')
  need(await access(pool, user, p.file_id), 'pharmacy')
  if (!given && !note) throw new HttpError(400, 'Say why it wasn’t given.')
  return tx(async (db) => {
    const { rows: [done] } = await db.query(
    `UPDATE prescriptions SET status = $2, handled_by = $3, handled_at = now(), handled_note = $4, packs = $5 WHERE id = $1 AND status = 'ordered' RETURNING visit_id AS visit, medicine, ${HANDLED}`, [id, given ? 'given' : 'not_given', user.id, note, packs])
    if (!done) throw new HttpError(409, 'This medicine has already been handled. The file is now up to date.')
    if (given) await takeStock(db, user, done.medicine, packs, { prescription: id }, (await db.query('SELECT shelf_branch($1) AS b', [done.visit])).rows[0].b)
    await chargeVisit(db, done.visit)
    return done
  })
}

/** Every queue whose screen may show this visit, and the account to refresh. */
export async function touched(where: { visit: number } | { file: number }): Promise<{ queueIds: number[]; owner: number | null }> {
  const { rows } = await pool.query(
    `SELECT v.patient_id AS owner, array(SELECT t.queue_id FROM tickets t WHERE t.visit_id = v.id UNION SELECT unnest(v.route)) AS queues FROM visits v WHERE ${'visit' in where ? 'v.id' : 'v.file_id'} = $1 AND (v.day = current_date OR EXISTS (SELECT 1 FROM stays s WHERE s.visit_id = v.id AND s.status IN ('waiting', 'in')))`, ['visit' in where ? where.visit : where.file])
  return { queueIds: [0, ...new Set(rows.flatMap((r) => r.queues as number[]))], owner: rows.find((r) => r.owner)?.owner ?? null }
}

const TOKEN = `q.prefix || '-' || lpad(t.number::text, greatest(3, length(t.number::text)), '0')`
/** Everyone waiting for a doctor, those without readings first. */
export async function nurseList() {
  const { rows: patients } = await pool.query(
    `SELECT v.file_id AS "fileId", v.patient_name AS name, ${TOKEN} AS token, t.priority, q.name || branch_tail(d.branch_id) AS queue, d.color, t.joined_at AS "joinedAt", (SELECT max(at) FROM vitals r WHERE r.visit_id = v.id) AS "measuredAt"
     FROM tickets t JOIN visits v ON v.id = t.visit_id JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id
     WHERE t.day = current_date AND t.status IN ('waiting', 'called') AND t.checked_in_at IS NOT NULL AND d.kind = 'clinic' AND NOT d.emergency AND q.archived_at IS NULL AND v.file_id IS NOT NULL
     ORDER BY 8 IS NOT NULL, t.priority DESC, t.joined_at`)
  const { rows: queues } = await pool.query(`SELECT q.id FROM queues q JOIN departments d ON d.id = q.department_id WHERE d.kind = 'clinic' AND q.archived_at IS NULL ORDER BY q.id`)
  return { patients, queueIds: queues.map((q) => q.id) }
}

/** What is waiting beyond the line itself: work on its way to a lab or pharmacy, or results back for a doctor. */
export async function queueWork(queueId: number) {
  const { rows: [q] } = await pool.query('SELECT d.kind FROM queues q JOIN departments d ON d.id = q.department_id WHERE q.id = $1', [queueId])
  if (!q) throw new HttpError(404, 'That queue doesn’t exist.')
  if (q.kind === 'clinic') {
    const { rows } = await pool.query(
      `SELECT v.file_id AS "fileId", v.patient_name AS name, count(*) AS total, count(*) FILTER (WHERE o.status = 'done') AS done, bool_or(o.results @> '[{"outside": true}]') IS TRUE AS outside
       FROM lab_orders o JOIN tickets t ON t.id = o.ticket_id JOIN visits v ON v.id = o.visit_id WHERE t.queue_id = $1 AND t.day = current_date AND t.status = 'done' AND o.status <> 'cancelled'
       GROUP BY v.id ORDER BY max(o.done_at) DESC NULLS LAST LIMIT 12`, [queueId])
    return { kind: q.kind, results: rows, coming: [] }
  }
  const items = q.kind === 'imaging' ? `SELECT visit_id, scan AS item FROM scan_orders WHERE status = 'ordered'` : q.kind === 'lab' ? `SELECT visit_id, test AS item FROM lab_orders WHERE status = 'ordered'` : `SELECT visit_id, medicine || ', ' || dose AS item FROM prescriptions WHERE status = 'ordered'`
  const { rows } = await pool.query(
    `SELECT v.file_id AS "fileId", v.patient_name AS name, array_agg(i.item) AS items FROM visits v JOIN (${items}) i ON i.visit_id = v.id
     WHERE v.day = current_date AND $1 = ANY(v.route) AND EXISTS (SELECT 1 FROM tickets t WHERE t.visit_id = v.id AND t.status IN ('waiting', 'called', 'serving', 'skipped')) GROUP BY v.id ORDER BY v.id LIMIT 12`, [queueId])
  return { kind: q.kind, results: [], coming: rows.map((r) => ({ ...r, items: q.kind === 'pharmacy' ? r.items : r.items.map((t: string) => (TESTS[t] ?? SCANS[t])?.name ?? t) })) }
}

/** For administrators: who opened which file. Numbers only, because running a hospital doesn't need names. */
export async function recentViews() {
  const { rows } = await pool.query(`SELECT w.id, w.at, u.name AS who, ${NUMBER} AS number FROM file_views w JOIN users u ON u.id = w.user_id JOIN patient_files f ON f.id = w.file_id ORDER BY w.id DESC LIMIT 50`)
  return rows
}
