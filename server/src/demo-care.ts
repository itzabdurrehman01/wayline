// Demo only. Gives the invented patients believable records, written the way
// the autopilot's doctors, nurse, lab and pharmacy would write them.
import type { User } from './auth.ts'
import { pool, tx } from './db.ts'
import { addWalkIn, type Change } from './queue.ts'
import { HttpError } from './errors.ts'
import { sampleScan } from './demo-scans.ts'
import { takeStock } from './stock.ts'
import { readResults, TESTS } from './tests.ts'

export const SAMPLE_NAMES = [
  'Muhammad Aslam', 'Rabia Khatoon', 'Ghulam Mustafa', 'Mariam Yousaf', 'Naveed Akram', 'Zarmina Wazir', 'Parveen Bibi', 'Bilal Aziz', 'Kiran Fatima', 'Idrees Khattak',
  'Lubna Shaheen', 'Owais Qadri', 'Zara Iqbal', 'Mudassar Butt', 'Anum Zahra', 'Hina Baloch', 'Fahad Abbasi', 'Amina Durrani', 'Junaid Mirza', 'Laiba Rahim',
  'Asma Kakar', 'Parvez Masih', 'Mehreen Gul', 'Asif Lashari', 'Salma Noor', 'Rizwan Dar', 'Ghazala Memon', 'Imran Shah', 'Laraib Mengal', 'Waseem Tareen', 'Naila Soomro', 'Sameer Hunzai', 'Sunita Kumari', 'Danish Rajput',
  'Kamran Bugti', 'Iqra Chaudhry', 'Shahid Bangash', 'Ayesha Nawaz', 'Mansoor Gilani', 'Nadia Karim', 'Tahir Janjua', 'Rukhsar Awan', 'Ehsan Panhwar', 'Farah Siddiq',
]
type Medicine = [name: string, dose: string, howOften: string, days: number, note: string]
type Case = { queues: string; complaint: string; notes: string; diagnosis: string; advice: string; tests: string[]; medicines: Medicine[] }
const CASES: Case[] = [
  { queues: 'ABE', complaint: 'Sore throat and fever for three days', notes: 'Throat red. Chest clear. Drinking well.', diagnosis: 'Throat infection', advice: 'Rest and drink plenty. Come back if the fever lasts more than two days.', tests: ['blood-count'], medicines: [['Paracetamol 500 mg', '1 tablet', 'Every 6 hours if needed', 5, 'After food']] },
  { queues: 'AB', complaint: 'Cough and blocked nose for a week', notes: 'Chest clear on both sides.', diagnosis: 'Common cold', advice: 'This gets better by itself in about ten days.', tests: ['blood-count'], medicines: [['Saline nasal spray', '2 sprays', 'Three times a day', 7, '']] },
  { queues: 'A', complaint: 'Tired for two months', notes: 'Pale. No weight loss.', diagnosis: 'Low iron, to confirm', advice: 'Come back in a month to check your blood again.', tests: ['blood-count', 'thyroid'], medicines: [['Ferrous sulfate 200 mg', '1 tablet', 'Once a day', 30, 'Can darken stools']] },
  { queues: 'E', complaint: 'Deep cut on the hand', notes: 'Cleaned and closed with four stitches. Fingers move normally.', diagnosis: 'Cut to the hand', advice: 'Keep it dry for two days. The stitches come out in ten.', tests: ['blood-count'], medicines: [['Paracetamol 500 mg', '1 tablet', 'Every 6 hours if needed', 3, 'After food']] },
  { queues: 'AC', complaint: 'Thirsty, and up at night to pass urine', notes: 'No infection signs.', diagnosis: 'High blood sugar, to confirm', advice: 'Avoid sugary drinks until we’ve seen your results.', tests: ['sugar', 'hba1c', 'urine'], medicines: [['Metformin 500 mg', '1 tablet', 'Twice a day', 30, 'With meals']] },
  { queues: 'C', complaint: 'High blood pressure found at a check-up', notes: 'Heart sounds normal. No swelling.', diagnosis: 'High blood pressure', advice: 'Less salt, and check your pressure at home each morning.', tests: ['kidney', 'cholesterol'], medicines: [['Amlodipine 5 mg', '1 tablet', 'Once a day', 30, 'Same time each day']] },
]
const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)]
const between = (low: number, high: number) => Math.round(low + Math.random() * (high - low))

/** Adds someone from the invented names who isn't here yet. They keep one file across their visits. */
export async function addSample(actor: User, queueId: number): Promise<Change> {
  const { rows } = await pool.query(
    `SELECT n.name, (SELECT id FROM patient_files f WHERE f.owner_id IS NULL AND f.name = n.name ORDER BY id LIMIT 1) AS file FROM unnest($1::text[]) n(name)
     WHERE NOT EXISTS (SELECT 1 FROM visits v JOIN tickets t ON t.visit_id = v.id WHERE v.day = current_date AND v.patient_name = n.name AND t.status IN ('waiting', 'called', 'serving', 'skipped'))
       AND NOT EXISTS (SELECT 1 FROM stays s JOIN patient_files f ON f.id = s.file_id WHERE f.name = n.name AND s.status IN ('waiting', 'in'))
     ORDER BY random() LIMIT 1`, [SAMPLE_NAMES])
  // (People staying on a ward are left out above.)
  if (!rows[0]) throw new HttpError(409, 'Every sample patient is already here.')
  const change = await addWalkIn(actor, queueId, { name: rows[0].name, fileId: rows[0].file ?? undefined })
  const { rows: [v] } = await pool.query('SELECT v.id, v.file_id, f.born FROM tickets t JOIN visits v ON v.id = t.visit_id JOIN patient_files f ON f.id = v.file_id WHERE t.id = $1', [change.ticketId])
  if (!v.born) {
    await pool.query(`UPDATE patient_files SET born = current_date - $2::int, sex = $3, blood_group = $4 WHERE id = $1`, [v.file_id, between(19 * 365, 78 * 365), pick(['female', 'male']), pick(['A+', 'B+', 'O+', 'O-', 'AB+'])])
    if (Math.random() < 0.35) await pool.query(`INSERT INTO health_notes (file_id, kind, name, detail, added_by) VALUES ($1, 'allergy', $2, $3, $4)`, [v.file_id, ...pick([['Penicillin', 'Rash'], ['Ibuprofen', 'Swelling'], ['Peanuts', 'Trouble breathing']]), actor.id])
    if (Math.random() < 0.35) await pool.query(`INSERT INTO health_notes (file_id, kind, name, added_by) VALUES ($1, 'condition', $2, $3)`, [v.file_id, pick(['Asthma', 'High blood pressure', 'Type 2 diabetes']), actor.id])
  }
  if (Math.random() < 0.6) await sampleVitals(actor, v.id)
  return change
}

export async function sampleVitals(actor: User, visitId: number) {
  const systolic = between(108, 148)
  await pool.query('INSERT INTO vitals (visit_id, by_id, temperature, systolic, diastolic, pulse, oxygen, weight) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    [visitId, actor.id, between(364, 382) / 10, systolic, systolic - between(35, 55), between(62, 98), between(95, 99), between(52, 94)])
}

/** What a sample doctor writes just before finishing. Returns the advice. */
export async function sampleConsultation(actor: User, ticketId: number, prefix: string, lab: boolean, pharmacy: boolean, scan = false): Promise<string> {
  const c = pick(CASES.filter((x) => x.queues.includes(prefix)))
  const { rows: [t] } = await pool.query('SELECT visit_id FROM tickets WHERE id = $1', [ticketId])
  await pool.query('INSERT INTO consultations (ticket_id, visit_id, by_id, complaint, notes, diagnosis) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING', [ticketId, t.visit_id, actor.id, c.complaint, c.notes, c.diagnosis])
  if (lab) await pool.query('INSERT INTO lab_orders (visit_id, ticket_id, by_id, test) SELECT $1, $2, $3, unnest($4::text[]) ON CONFLICT DO NOTHING', [t.visit_id, ticketId, actor.id, c.tests])
  if (pharmacy) for (const m of c.medicines) await pool.query('INSERT INTO prescriptions (visit_id, ticket_id, by_id, medicine, dose, how_often, days, note) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [t.visit_id, ticketId, actor.id, ...m])
  if (scan) await sampleScan(actor, t.visit_id, ticketId)
  return c.advice
}

/** Enters believable results for a visit's open tests. About one value in five is outside the usual range. */
export async function sampleResults(actor: User, ticketId: number) {
  const { rows } = await pool.query(`SELECT o.id, o.test FROM lab_orders o JOIN tickets t ON t.visit_id = o.visit_id WHERE t.id = $1 AND o.status = 'ordered'`, [ticketId])
  for (const o of rows) {
    const values = Object.fromEntries((TESTS[o.test]?.lines ?? []).map((l) => {
      const odd = Math.random() < 0.2
      if ('options' in l) return [l.name, odd ? l.options.at(-1)! : l.usual]
      const n = odd ? l.high * (1.05 + Math.random() * 0.3) : l.low + Math.random() * (l.high - l.low)
      return [l.name, n.toFixed(l.high < 20 ? 1 : 0)]
    }))
    await pool.query(`UPDATE lab_orders SET status = 'done', results = $2, done_by = $3, done_at = now() WHERE id = $1 AND status = 'ordered'`, [o.id, JSON.stringify(readResults(o.test, values)), actor.id])
  }
}
export async function sampleDispense(actor: User, ticketId: number) {
  const { rows } = await pool.query(`SELECT p.id, p.medicine FROM prescriptions p JOIN tickets t ON p.visit_id = t.visit_id WHERE t.id = $1 AND p.status = 'ordered'`, [ticketId])
  for (const p of rows) {
    const handle = (status: string, note: string) => tx(async (db) => {
      const { rowCount } = await db.query(`UPDATE prescriptions SET status = $2, handled_by = $3, handled_at = now(), handled_note = $4 WHERE id = $1 AND status = 'ordered'`, [p.id, status, actor.id, note])
      if (rowCount && status === 'given') await takeStock(db, actor, p.medicine, 1, { prescription: p.id }, (await db.query('SELECT shelf_branch(visit_id) AS b FROM prescriptions WHERE id = $1', [p.id])).rows[0].b)
    })
    await handle('given', '').catch((e) => { if (!(e instanceof HttpError)) throw e; return handle('not_given', 'Out of stock today') })
  }
}
