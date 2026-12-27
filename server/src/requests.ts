// What patients ask for between visits: an answer from the hospital, or a medicine they've had before.
import { z } from 'zod'
import type { User } from './auth.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'
import { NUMBER } from './files.ts'
import type { Person } from './people.ts'
import { assertAccepting, assertHours, insertTicket, lockQueue, log, type Change } from './queue.ts'
import { openFile } from './records.ts'
import { allergyClash } from './tests.ts'

const by = (column: string) => `(SELECT name FROM users u WHERE u.id = ${column})`

// ---- Questions ----
export const questionBody = z.object({ topic: z.enum(['visit', 'bill', 'results', 'complaint', 'thanks', 'other']), text: z.string().trim().min(5, 'Write your question.').max(600, 'Keep it under 600 characters.') })
export const answerBody = z.object({ answer: z.string().trim().min(2, 'Write an answer.').max(800, 'Keep it under 800 characters.') })
const MOST_OPEN = 5

export const myQuestions = async (user: User) => (await pool.query(
  `SELECT q.id, q.topic, q.text, q.at, q.answer, q.answered_at AS "answeredAt", m.name AS person FROM questions q LEFT JOIN members m ON m.id = q.member_id WHERE q.user_id = $1 ORDER BY q.id DESC LIMIT 40`, [user.id])).rows
export const askQuestion = (user: User, person: Person, q: z.infer<typeof questionBody>) => tx(async (db) => {
  await db.query('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [user.id]) // so two quick requests can't pass the limit together
  const { rows: [{ open }] } = await db.query('SELECT count(*) AS open FROM questions WHERE user_id = $1 AND answered_at IS NULL', [user.id])
  if (open >= MOST_OPEN) throw new HttpError(409, `You have ${MOST_OPEN} questions waiting for an answer. Take one back to ask another.`)
  await db.query('INSERT INTO questions (user_id, member_id, topic, text) VALUES ($1, $2, $3, $4)', [user.id, person.memberId, q.topic, q.text])
})
export async function takeBack(user: User, questionId: number) {
  if (!(await pool.query('DELETE FROM questions WHERE id = $1 AND user_id = $2 AND answered_at IS NULL', [questionId, user.id])).rowCount) throw new HttpError(409, 'This has already been answered.')
}
/** For reception: who asked and how to reach them, never their health record. */
export async function questionDesk() {
  const read = async (where: string) => (await pool.query(
    `SELECT q.id, q.topic, q.text, q.at, q.answer, q.answered_at AS "answeredAt", ${by('q.answered_by')} AS "answeredBy", u.name, u.phone, m.name AS person
     FROM questions q JOIN users u ON u.id = q.user_id LEFT JOIN members m ON m.id = q.member_id WHERE ${where}`)).rows
  const [open, answered] = await Promise.all([read(`q.answered_at IS NULL ORDER BY q.topic <> 'complaint', q.id LIMIT 100`), read(`q.answered_at > now() - interval '7 days' ORDER BY q.answered_at DESC LIMIT 30`)])
  return { open, answered }
}
export async function answerQuestion(user: User, questionId: number, answer: string): Promise<number> {
  const { rows: [q] } = await pool.query('UPDATE questions SET answer = $3, answered_by = $2, answered_at = now() WHERE id = $1 AND answered_at IS NULL RETURNING user_id', [questionId, user.id, answer])
  if (!q) throw new HttpError(409, 'Someone has already answered this, or the patient took it back.')
  return q.user_id
}

// ---- Medicines again ----
export const repeatBody = z.object({ prescriptionId: z.number().int().positive(), note: z.string().trim().max(200).default('') })
export const decideBody = z.object({ yes: z.boolean(), reply: z.string().trim().max(300).default('') }).refine((d) => d.yes || d.reply.length > 2, 'Say why, so the patient knows what to do next.')
/** Days an approval can be used, and how far back a medicine can be asked for again. */
const GOOD_FOR = 30, WITHIN = 365

export const myRepeats = async (user: User, person: Person) => (await pool.query(
  `SELECT r.id, r.prescription_id AS "prescriptionId", p.medicine, p.dose, p.how_often AS "howOften", r.note, r.at, CASE WHEN r.status = 'approved' AND r.decided_at < now() - interval '${GOOD_FOR} days' THEN 'expired' ELSE r.status END AS status,
          r.decided_at AS "decidedAt", ${by('r.decided_by')} AS "decidedBy", r.reply, q.name AS queue
   FROM repeat_requests r JOIN prescriptions p ON p.id = r.prescription_id JOIN visits v ON v.id = p.visit_id JOIN queues q ON q.id = r.queue_id
   WHERE r.user_id = $1 AND v.member_id IS NOT DISTINCT FROM $2 AND r.status <> 'cancelled' ORDER BY r.id DESC LIMIT 20`, [user.id, person.memberId])).rows

export const askRepeat = (user: User, r: z.infer<typeof repeatBody>): Promise<number> => tx(async (db) => {
  // A medicine that was itself a repeat goes back to the clinic that first prescribed it.
  const { rows: [p] } = await db.query(
    `SELECT p.status, v.day > current_date - ${WITHIN} AS recent, coalesce((SELECT x.queue_id FROM repeat_requests x WHERE x.made_id = p.id), t.queue_id) AS queue
     FROM prescriptions p JOIN visits v ON v.id = p.visit_id JOIN tickets t ON t.id = p.ticket_id WHERE p.id = $1 AND v.patient_id = $2 FOR UPDATE OF p`, [r.prescriptionId, user.id])
  if (!p) throw new HttpError(404, 'That medicine isn’t in your record.')
  if (p.status !== 'given') throw new HttpError(409, 'You can ask again once the pharmacy has given you this medicine.')
  if (!p.recent) throw new HttpError(409, 'It’s been more than a year, so please see the doctor first.')
  await db.query(`UPDATE repeat_requests SET status = 'cancelled' WHERE prescription_id = $1 AND status = 'approved' AND decided_at < now() - interval '${GOOD_FOR} days'`, [r.prescriptionId])
  await db.query('INSERT INTO repeat_requests (prescription_id, queue_id, user_id, note) VALUES ($1, $2, $3, $4)', [r.prescriptionId, p.queue, user.id, r.note])
  return p.queue
})
export async function cancelRepeat(user: User, requestId: number): Promise<number> {
  const { rows: [r] } = await pool.query(`UPDATE repeat_requests SET status = 'cancelled' WHERE id = $1 AND user_id = $2 AND status IN ('asked', 'approved') RETURNING queue_id`, [requestId, user.id])
  if (!r) throw new HttpError(409, 'This request has already ended.')
  return r.queue_id
}

const ALLERGIES = `ARRAY(SELECT n.name FROM health_notes n WHERE n.file_id = v.file_id AND n.kind = 'allergy' AND n.removed_at IS NULL ORDER BY n.id)`
/** What the clinics this doctor works in have been asked for. */
export async function repeatDesk(user: User) {
  const read = async (where: string) => (await pool.query(
    `SELECT r.id, v.file_id AS "fileId", f.name, ${NUMBER} AS number, date_part('year', age(f.born))::int AS age, p.medicine, p.dose, p.how_often AS "howOften", p.days, p.note AS direction, r.note, r.at, r.status, r.reply, r.decided_at AS "decidedAt", ${by('r.decided_by')} AS "decidedBy",
            q.name AS queue, v.day AS "lastGiven", (SELECT max(w.day) FROM visits w JOIN consultations c ON c.visit_id = w.id WHERE w.file_id = f.id) AS "lastSeen", ${ALLERGIES} AS allergies,
            (SELECT count(*) FROM prescriptions x JOIN visits w ON w.id = x.visit_id WHERE w.file_id = f.id AND lower(x.medicine) = lower(p.medicine) AND x.status = 'given' AND w.day > current_date - 365) AS "timesThisYear"
     FROM repeat_requests r JOIN prescriptions p ON p.id = r.prescription_id JOIN visits v ON v.id = p.visit_id JOIN patient_files f ON f.id = v.file_id JOIN queues q ON q.id = r.queue_id
       JOIN departments d ON d.id = q.department_id AND d.kind = 'clinic' JOIN staff_queues s ON s.queue_id = r.queue_id AND s.user_id = $1 WHERE ${where}`, [user.id])).rows
  const [open, decided] = await Promise.all([read(`r.status = 'asked' ORDER BY r.id LIMIT 60`), read(`r.decided_at > now() - interval '7 days' ORDER BY r.decided_at DESC LIMIT 20`)])
  for (const fileId of new Set(open.map((r) => r.fileId as number))) await openFile(user, fileId)
  return { open, decided }
}
export const decideRepeat = (user: User, requestId: number, d: z.infer<typeof decideBody>): Promise<{ owner: number; person: string | null; queue: number }> => tx(async (db) => {
  const { rows: [r] } = await db.query(
    `SELECT r.status, r.user_id AS owner, r.queue_id AS queue, p.medicine, f.name, m.name AS person, ${ALLERGIES} AS allergies FROM repeat_requests r JOIN prescriptions p ON p.id = r.prescription_id JOIN visits v ON v.id = p.visit_id
       JOIN patient_files f ON f.id = v.file_id LEFT JOIN members m ON m.id = v.member_id JOIN staff_queues s ON s.queue_id = r.queue_id AND s.user_id = $2 WHERE r.id = $1 FOR UPDATE OF r`, [requestId, user.id])
  if (!r) throw new HttpError(404, 'That request isn’t for your clinic.')
  if (r.status !== 'asked') throw new HttpError(409, 'This request has already been decided or taken back.')
  const clash = d.yes && allergyClash(r.medicine, r.allergies)
  if (clash) throw new HttpError(409, `${r.name} is allergic to ${clash}. Refuse this and ask them to come in.`)
  await db.query('UPDATE repeat_requests SET status = $2, decided_by = $3, decided_at = now(), reply = $4 WHERE id = $1', [requestId, d.yes ? 'approved' : 'refused', user.id, d.reply])
  return { owner: r.owner, person: r.person, queue: r.queue }
})

/** Takes a token at the pharmacy, with the approved medicine already on the pharmacist's list. */
export const collectRepeat = (user: User, requestId: number): Promise<Change & { memberId: number | null }> => tx(async (db) => {
  const { rows: [r] } = await db.query(
    `SELECT r.status, r.decided_at < now() - interval '${GOOD_FOR} days' AS over, r.decided_by AS doctor, p.medicine, p.dose, p.how_often, p.days, p.note, v.member_id, v.file_id, v.patient_name AS name, d.branch_id
     FROM repeat_requests r JOIN prescriptions p ON p.id = r.prescription_id JOIN visits v ON v.id = p.visit_id JOIN queues q ON q.id = r.queue_id JOIN departments d ON d.id = q.department_id
     WHERE r.id = $1 AND r.user_id = $2 FOR UPDATE OF r`, [requestId, user.id])
  if (!r) throw new HttpError(404, 'That request isn’t yours.')
  if (r.status !== 'approved') throw new HttpError(409, 'This medicine isn’t approved, or you’ve already collected it.')
  if (r.over) throw new HttpError(409, `An approval works for ${GOOD_FOR} days. Ask for the medicine again.`)
  const { rows: [p] } = await db.query(
    `SELECT q.id FROM queues q JOIN departments d ON d.id = q.department_id WHERE d.kind = 'pharmacy' AND q.archived_at IS NULL AND d.archived_at IS NULL ORDER BY d.branch_id <> $1, q.status <> 'open', q.id LIMIT 1`, [r.branch_id])
  if (!p) throw new HttpError(409, 'The pharmacy isn’t open. Call the hospital.')
  const queue = await lockQueue(db, p.id)
  await assertAccepting(db, queue, true)
  await assertHours(db, queue)
  const { rows: [visit] } = await db.query('INSERT INTO visits (patient_id, patient_name, phone, member_id, file_id) VALUES ($1, $2, $3, $4, $5) RETURNING id', [user.id, r.name, user.phone, r.member_id, r.file_id])
  const ticketId = await insertTicket(db, { visitId: visit.id, patientId: user.id, memberId: r.member_id, queueId: p.id, checkedIn: false })
  const { rows: [made] } = await db.query('INSERT INTO prescriptions (visit_id, ticket_id, by_id, medicine, dose, how_often, days, note) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id', [visit.id, ticketId, r.doctor, r.medicine, r.dose, r.how_often, r.days, r.note])
  await db.query(`UPDATE repeat_requests SET status = 'collected', made_id = $2 WHERE id = $1`, [requestId, made.id])
  await log(db, user.id, p.id, ticketId, 'joined', 'repeat medicine')
  return { queueIds: [p.id], ticketId, memberId: r.member_id }
})

// ---- One past visit, and what things cost ----
export async function readVisit(user: User, visitId: number) {
  const { rows: [v] } = await pool.query(
    `SELECT v.id, v.day, v.patient_name AS name, ${NUMBER} AS number, (SELECT b.id FROM bills b WHERE b.visit_id = v.id) AS bill FROM visits v LEFT JOIN patient_files f ON f.id = v.file_id WHERE v.id = $1 AND v.patient_id = $2`, [visitId, user.id])
  if (!v) throw new HttpError(404, 'That visit isn’t in your record.')
  const all = async (sql: string) => (await pool.query(sql, [visitId])).rows
  const [steps, medicines, tests, findings] = await Promise.all([
    all(`SELECT t.id, d.name AS department, d.location, d.color, q.name AS queue, t.status, t.advice, t.joined_at AS "joinedAt", t.called_at AS "calledAt", t.finished_at AS "finishedAt" FROM tickets t JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id WHERE t.visit_id = $1 ORDER BY t.id`),
    all(`SELECT id, medicine, dose, how_often AS "howOften", days, note, status FROM prescriptions WHERE visit_id = $1 AND status <> 'cancelled' ORDER BY id`),
    all(`SELECT id, test, status FROM lab_orders WHERE visit_id = $1 AND status <> 'cancelled' ORDER BY id`),
    all(`SELECT diagnosis FROM consultations WHERE visit_id = $1 AND diagnosis <> '' ORDER BY ticket_id`)])
  return { ...v, steps, medicines, tests, findings: findings.map((f) => f.diagnosis as string) }
}
export const publicPrices = async () => (await pool.query(`SELECT id, kind, name, price FROM services WHERE archived_at IS NULL ORDER BY array_position(ARRAY['consultation', 'test', 'bed', 'other', 'medicine'], kind), name`)).rows
