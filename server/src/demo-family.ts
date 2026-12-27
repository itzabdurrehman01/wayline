// Demo only. Invented mothers and children, so the vaccination and maternity pages have something to show.
import type { User } from './auth.ts'
import { pool, tx, type Db } from './db.ts'
import { HttpError } from './errors.ts'
import { addWalkIn } from './queue.ts'
import { DOSES, VISITS } from './vaccines.ts'

// name, sex, age in days, and how many of the schedule's visits they've had
const CHILDREN = [['Hania Waseem', 'female', 47, 1], ['Rayyan Asghar', 'male', 283, 4], ['Zohan Qureshi', 'male', 131, 2], ['Mahnoor Tariq', 'female', 475, 5], ['Ibrahim Saleem', 'male', 74, 2], ['Eshal Rauf', 'female', 210, 4]] as const
// name, age in years, days pregnant, past births, what to watch, then the last blood pressure and protein
const MOTHERS = [
  ['Saima Rafiq', 27, 193, 1, '', 118, 74, 'none'], ['Nida Farhan', 34, 247, 3, 'Caesarean last time', 146, 94, 'present'],
  ['Bushra Kanwal', 22, 94, 0, '', 110, 70, 'none'], ['Rimsha Adeel', 30, 268, 1, 'Low iron', 122, 78, 'trace'],
] as const

async function addCard(db: Db, file: number, nurse: number, visits: number) {
  for (const v of VISITS.slice(0, visits)) await db.query(
    `INSERT INTO vaccinations (file_id, dose, given_on, batch, by_id) SELECT f.id, d, f.born + $2::int, 'EPI-' || (100 + $2::int), $4 FROM patient_files f, unnest($3::text[]) d WHERE f.id = $1`,
    [file, v.days + (v.days ? 2 : 0), Object.keys(DOSES).filter((d) => DOSES[d].visit === v.key), nurse])
}
async function addPregnancy(db: Db, file: number, nurse: number, days: number, births: number, watch: string, last: readonly [number, number, string]) {
  const { rows: [p] } = await db.query(
    `INSERT INTO pregnancies (file_id, last_period, due_on, past_births, watch, opened_by, opened_at) VALUES ($1, current_date - $2::int, current_date - $2::int + 280, $3, $4, $5, now() - make_interval(days => $2 - 75)) RETURNING id`, [file, days, births, watch, nurse])
  const at = [80, 140, 182, 210, 238].filter((d) => d < days - 3)
  for (const [i, d] of at.entries()) {
    const newest = i === at.length - 1
    await db.query('INSERT INTO pregnancy_visits (pregnancy_id, by_id, at, systolic, diastolic, weight, height, heartbeat, protein) VALUES ($1, $2, now() - make_interval(days => $3), $4, $5, $6, $7, $8, $9)',
      [p.id, nurse, days - d, newest ? last[0] : 112 + i * 2, newest ? last[1] : 70 + i, 58 + i * 2.4, d > 135 ? Math.round(d / 7) : null, d > 90 ? 148 - i * 3 : null, newest ? last[2] : 'none'])
  }
}
const nurseId = async () => (await pool.query(`SELECT id FROM users WHERE email = 'nurse@demo.test'`)).rows[0]?.id as number | undefined

/** A guest's own family: someone expecting, and a baby whose nine-month vaccines are due. */
export async function guestFamily(user: { id: number }) {
  const nurse = await nurseId()
  if (nurse) await tx(async (db) => {
    const add = async (name: string, sex: string, days: number) => {
      const { rows: [m] } = await db.query('INSERT INTO members (owner_id, name) VALUES ($1, $2) RETURNING id', [user.id, name])
      return (await db.query('INSERT INTO patient_files (owner_id, member_id, name, born, sex) VALUES ($1, $2, $3, current_date - $4::int, $5) RETURNING id', [user.id, m.id, name, days, sex])).rows[0].id as number
    }
    await addPregnancy(db, await add('Sana (sample)', 'female', 10_300), nurse, 186, 1, '', [116, 72, 'none'])
    await addCard(db, await add('Ayan (sample)', 'male', 276), nurse, 4)
  })
}

/** Makes the sample families once, then keeps one mother and one child waiting to be seen today. */
export async function fillFamilies(actor: User) {
  const nurse = await nurseId()
  if (!nurse) return
  await tx(async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('sample families'))`)
    for (const [name, sex, days, visits] of CHILDREN) {
      if ((await db.query('SELECT 1 FROM patient_files WHERE owner_id IS NULL AND name = $1', [name])).rowCount) continue
      await addCard(db, (await db.query('INSERT INTO patient_files (name, born, sex) VALUES ($1, current_date - $2::int, $3) RETURNING id', [name, days, sex])).rows[0].id, nurse, visits)
    }
    for (const [name, years, days, births, watch, ...last] of MOTHERS) {
      if ((await db.query('SELECT 1 FROM patient_files WHERE owner_id IS NULL AND name = $1', [name])).rowCount) continue
      await addPregnancy(db, (await db.query(`INSERT INTO patient_files (name, born, sex, blood_group) VALUES ($1, current_date - $2::int, 'female', 'B+') RETURNING id`, [name, years * 365 + 100])).rows[0].id, nurse, days, births, watch, last)
    }
  })
  for (const [prefix, names] of [['B', CHILDREN.map((c) => c[0])], ['A', MOTHERS.map((m) => m[0])]] as const) {
    const { rows: [q] } = await pool.query(
      `SELECT q.id, (SELECT f.id FROM patient_files f WHERE f.owner_id IS NULL AND f.name = ANY($2) ORDER BY random() LIMIT 1) AS file FROM queues q WHERE q.prefix = $1 AND q.archived_at IS NULL AND q.status = 'open'
       AND NOT EXISTS (SELECT 1 FROM visits v JOIN tickets t ON t.visit_id = v.id JOIN patient_files f ON f.id = v.file_id WHERE v.day = current_date AND t.status IN ('waiting', 'called', 'serving') AND f.owner_id IS NULL AND f.name = ANY($2))`, [prefix, names])
    if (!q?.file) continue
    const { rows: [f] } = await pool.query('SELECT name FROM patient_files WHERE id = $1', [q.file])
    await addWalkIn(actor, q.id, { name: f.name, fileId: q.file }).catch((e) => { if (!(e instanceof HttpError)) throw e })
  }
}
