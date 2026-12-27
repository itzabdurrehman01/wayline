// Mothers and children: the vaccination card, pregnancy visits and births.
import { z } from 'zod'
import type { User } from './auth.ts'
import { config } from './config.ts'
import { pool, tx, type Db } from './db.ts'
import { HttpError } from './errors.ts'
import { fileFor, NUMBER } from './files.ts'
import { assertClinic } from './records.ts'
import { CHILD_DAYS, daysBetween, DOSES, schedule, VISITS } from './vaccines.ts'

const words = (max: number) => z.string().trim().max(max, `Keep it under ${max} characters.`).default('')
const whole = (low: number, high: number, what: string) => z.number().int().min(low, `Check the ${what}.`).max(high, `Check the ${what}.`).nullable().default(null)
export const doseBody = z.object({ doses: z.array(z.string().refine((d) => d in DOSES, 'That vaccine isn’t on the schedule.')).min(1, 'Choose at least one vaccine.').max(8), givenOn: z.iso.date('Enter the date.'), batch: words(40), place: words(80) })
export const pregnancyBody = z.object({ lastPeriod: z.iso.date('Enter the first day of the last period.'), dueOn: z.iso.date().nullable().default(null), pastBirths: z.number().int().min(0).max(20).default(0), watch: words(300) })
export const checkBody = z.object({
  systolic: whole(50, 280, 'blood pressure'), diastolic: whole(30, 180, 'blood pressure'), weight: z.number().min(25, 'Check the weight.').max(300, 'Check the weight.').nullable().default(null),
  height: z.number().min(5, 'Check the height.').max(60, 'Check the height.').nullable().default(null), heartbeat: whole(40, 240, 'baby’s heartbeat'), protein: z.enum(['none', 'trace', 'present']).nullable().default(null), note: words(1000),
}).refine((c) => (c.systolic === null) === (c.diastolic === null), 'Enter both blood pressure numbers.').refine((c) => Object.values(c).some((v) => v !== null && v !== ''), 'Enter at least one reading.')
export const birthBody = z.object({
  bornAt: z.iso.datetime('Enter when the baby was born.'), way: z.enum(['normal', 'assisted', 'caesarean']), note: words(500),
  babies: z.array(z.object({ living: z.boolean(), sex: z.enum(['female', 'male', 'other']).nullable().default(null), weight: whole(300, 8000, 'birth weight') })).min(1).max(4),
})
export const endBody = z.object({ note: z.string().trim().min(3, 'Write what happened.').max(500) })

const today = async (db: Db = pool): Promise<string> => (await db.query('SELECT current_date::text AS day')).rows[0].day

// ---- Vaccinations ----
const GIVEN = `SELECT v.id, v.dose, v.given_on AS "givenOn", v.batch, v.place, v.by_family AS "byFamily", (SELECT name FROM users WHERE id = v.by_id) AS by FROM vaccinations v WHERE v.file_id = $1 AND v.removed_at IS NULL ORDER BY v.given_on, v.id`
export async function readCard(fileId: number) {
  const [{ rows: [file] }, { rows: given }, now] = await Promise.all([pool.query('SELECT born FROM patient_files WHERE id = $1', [fileId]), pool.query(GIVEN, [fileId]), today()])
  const child = !!file?.born && daysBetween(file.born, now) <= CHILD_DAYS
  if (!child && !given.length) return null
  const list = schedule(file.born ?? now, Object.fromEntries(given.map((g) => [g.dose, g.givenOn])), now)
  return { born: file.born as string | null, visits: VISITS.map((v) => ({ key: v.key, name: v.name, doses: list.filter((s) => s.visit === v.key).map((s) => ({ ...s, given: given.find((g) => g.dose === s.dose) ?? null })) })) }
}
async function addDoses(user: User, fileId: number, b: z.infer<typeof doseBody>, byFamily: boolean) {
  await tx(async (db) => {
    const { rows: [f] } = await db.query('SELECT born FROM patient_files WHERE id = $1 FOR UPDATE', [fileId])
    if (!f?.born) throw new HttpError(409, 'Add the date of birth first.')
    if (b.givenOn > await today(db)) throw new HttpError(400, 'The date can’t be in the future.')
    if (b.givenOn < f.born) throw new HttpError(400, 'The date is before the child was born.')
    const { rows } = await db.query('SELECT dose, given_on FROM vaccinations WHERE file_id = $1 AND removed_at IS NULL', [fileId])
    const given: Record<string, string> = Object.fromEntries(rows.map((r) => [r.dose, r.given_on]))
    for (const dose of b.doses) {
      const { name, after } = DOSES[dose]
      if (given[dose]) throw new HttpError(409, `${name} is already on the card.`)
      if (after && !given[after] && !byFamily) throw new HttpError(409, `${DOSES[after].name} comes before ${name}. Add it first, with its own date.`)
      if (after && given[after] && daysBetween(given[after], b.givenOn) < 28 && !byFamily) throw new HttpError(409, `${name} must be at least 4 weeks after ${DOSES[after].name}.`)
      await db.query('INSERT INTO vaccinations (file_id, dose, given_on, batch, place, by_family, by_id) VALUES ($1, $2, $3, $4, $5, $6, $7)', [fileId, dose, b.givenOn, b.batch, b.place, byFamily, user.id])
      given[dose] = b.givenOn
    }
  })
}
export async function giveDoses(user: User, fileId: number, b: z.infer<typeof doseBody>) { await assertClinic(user, fileId); await addDoses(user, fileId, b, false) }
/** A family can copy an old paper card. Those lines say so, and staff can put them right. */
export const tellDoses = (user: User, fileId: number, b: z.infer<typeof doseBody>) => addDoses(user, fileId, b, true)
export async function removeDose(user: User, fileId: number, id: number) {
  if (user.role !== 'patient') await assertClinic(user, fileId)
  const { rowCount } = await pool.query('UPDATE vaccinations SET removed_at = now(), removed_by = $3 WHERE id = $1 AND file_id = $2 AND removed_at IS NULL AND ($4 OR (by_family AND by_id = $3))', [id, fileId, user.id, user.role !== 'patient'])
  if (!rowCount) throw new HttpError(409, 'Only the hospital can remove this. Tell the nurse if it’s wrong.')
}

// Demo visitors each bring a family. Yesterday's would crowd out everyone else.
const HERE = config.demo ? `AND NOT EXISTS (SELECT 1 FROM users g WHERE g.id = f.owner_id AND g.email LIKE 'guest-%@demo.invalid' AND g.created_at < now() - interval '2 hours')` : ''
type Child = { id: number; number: string; name: string; born: string; phone: string | null; owner: number | null; member: boolean; given: Record<string, string> }
const CHILDREN = `SELECT f.id, ${NUMBER} AS number, f.name, f.born, f.phone, f.owner_id AS owner, f.member_id IS NOT NULL AS member, (SELECT coalesce(json_object_agg(v.dose, v.given_on), '{}') FROM vaccinations v WHERE v.file_id = f.id AND v.removed_at IS NULL) AS given FROM patient_files f WHERE f.erased_at IS NULL AND f.born > current_date - 730 ${HERE}`
/** Children under two with a vaccine due, the longest overdue first. Enough to call a family, and no more. */
export async function childrenDue() {
  const [{ rows }, now] = await Promise.all([pool.query(CHILDREN), today()])
  const all = (rows as Child[]).map(({ given, owner, member, ...f }) => {
    const wanted = schedule(f.born, given, now).filter((s) => s.state === 'due' || s.state === 'overdue' || s.state === 'soon')
    return { ...f, wanted: wanted.map((s) => ({ name: s.name, dueOn: s.dueOn, state: s.state })), since: wanted.map((s) => s.dueOn).sort()[0] ?? '' }
  })
  return { children: rows.length, upToDate: all.filter((c) => !c.wanted.some((w) => w.state !== 'soon')).length, due: all.filter((c) => c.wanted.length).sort((a, b) => a.since.localeCompare(b.since)).slice(0, 100) }
}
/** Families to remind: once for each visit, a few days before. */
export async function takeVaccineReminders(): Promise<{ owner: number; person: string; day: string }[]> {
  const [{ rows }, now] = await Promise.all([pool.query(`${CHILDREN} AND f.owner_id IS NOT NULL`), today()])
  const out: { owner: number; person: string; day: string }[] = []
  for (const f of rows as (Child & { owner: number })[]) {
    const next = schedule(f.born, f.given, now).find((s) => s.state !== 'given' && s.state !== 'missed' && s.state !== 'later' && daysBetween(now, s.dueOn) <= 3)
    if (next && (await pool.query('INSERT INTO vaccine_reminders (file_id, visit) VALUES ($1, $2) ON CONFLICT DO NOTHING', [f.id, next.visit])).rowCount) out.push({ owner: f.owner, person: f.name, day: next.dueOn < now ? now : next.dueOn })
  }
  return out
}

// ---- Pregnancy ----
// The eight visits the World Health Organization recommends, in weeks.
export const CONTACTS = [12, 20, 26, 30, 34, 36, 38, 40]
type Check = { systolic: number | null; diastolic: number | null; heartbeat: number | null; protein: string | null }
/** Reasons a doctor should look at this visit soon. They prompt a doctor; they aren't a diagnosis. */
export const concerns = (c: Check): string[] => [
  c.systolic !== null && (c.systolic >= 140 || c.diastolic! >= 90) && 'High blood pressure', c.protein === 'present' && 'Protein in the urine',
  c.heartbeat !== null && (c.heartbeat < 110 || c.heartbeat > 160) && 'Baby’s heartbeat outside 110 to 160',
].filter((x) => typeof x === 'string')
const WEEKS = `(280 - (p.due_on - current_date))`
const PREGNANCY = `p.id, p.last_period AS "lastPeriod", p.due_on AS "dueOn", ${WEEKS} AS days, p.past_births AS "pastBirths", p.watch, p.status, p.ended_at AS "endedAt"`
const nextContact = (days: number, last: number | null) => CONTACTS.find((w) => w * 7 >= days - 6 && (last === null || w * 7 > last + 6)) ?? null

async function pregnanciesOf(fileId: number, staff: boolean) {
  const { rows } = await pool.query(`SELECT ${PREGNANCY}, p.end_note AS "endNote", (SELECT name FROM users WHERE id = p.opened_by) AS by FROM pregnancies p WHERE p.file_id = $1 ORDER BY p.id DESC`, [fileId])
  return Promise.all(rows.map(async (p) => {
    const { rows: checks } = await pool.query(
      `SELECT c.id, c.at, (280 - (p.due_on - c.at::date)) AS days, c.systolic, c.diastolic, c.weight, c.height, c.heartbeat, c.protein, c.note, (SELECT name FROM users WHERE id = c.by_id) AS by FROM pregnancy_visits c JOIN pregnancies p ON p.id = c.pregnancy_id WHERE c.pregnancy_id = $1 ORDER BY c.at DESC, c.id DESC`, [p.id])
    const { rows: births } = await pool.query(`SELECT b.id, b.born_at AS "bornAt", b.way, b.living, b.sex, b.weight_g AS weight, b.baby_file_id AS "fileId", b.note FROM births b WHERE b.pregnancy_id = $1 ORDER BY b.id`, [p.id])
    // The working notes stay with staff, like a doctor's notes on any visit.
    const clean = <T extends { note: string }>(x: T) => staff ? x : { ...x, note: undefined }
    return { ...p, watch: staff ? p.watch : undefined, endNote: staff ? p.endNote : undefined, checks: checks.map((c) => ({ ...clean(c), concerns: concerns(c) })), births: births.map(clean), nextWeek: p.status === 'current' ? nextContact(p.days, checks[0]?.days ?? null) : null }
  }))
}
export async function readFamily(user: User, fileId: number) {
  await assertClinic(user, fileId)
  const { rows: [f] } = await pool.query(`SELECT sex, date_part('year', age(born))::int AS age, (SELECT p.file_id FROM births b JOIN pregnancies p ON p.id = b.pregnancy_id WHERE b.baby_file_id = f.id) AS mother FROM patient_files f WHERE f.id = $1`, [fileId])
  const [card, pregnancies] = await Promise.all([readCard(fileId), pregnanciesOf(fileId, true)])
  return { card, pregnancies, mother: f.mother as number | null, canBePregnant: f.sex === 'female' && (f.age === null || (f.age >= 10 && f.age <= 60)) }
}
export const myFamily = async (fileId: number) => ({ card: await readCard(fileId), pregnancies: await pregnanciesOf(fileId, false) })

export async function startPregnancy(user: User, fileId: number, b: z.infer<typeof pregnancyBody>) {
  await assertClinic(user, fileId)
  const { rows: [f] } = await pool.query(`SELECT sex, $2::date > current_date AS future, $2::date < current_date - 300 AS old, abs(coalesce($3::date, $2::date + 280) - ($2::date + 280)) AS off FROM patient_files WHERE id = $1`, [fileId, b.lastPeriod, b.dueOn])
  if (f.sex !== 'female') throw new HttpError(409, 'Record the patient’s sex as female first.')
  if (f.future || f.old) throw new HttpError(400, 'Check the first day of the last period.')
  if (f.off > 35) throw new HttpError(400, 'The due date is too far from the last period. Check both dates.')
  const { rowCount } = await pool.query('INSERT INTO pregnancies (file_id, last_period, due_on, past_births, watch, opened_by) VALUES ($1, $2, coalesce($3, $2::date + 280), $4, $5, $6) ON CONFLICT DO NOTHING', [fileId, b.lastPeriod, b.dueOn, b.pastBirths, b.watch, user.id])
  if (!rowCount) throw new HttpError(409, 'A pregnancy is already being followed.')
}
async function current(db: Db, user: User, id: number) {
  const { rows: [p] } = await db.query(`SELECT p.*, f.name, f.owner_id AS owner, f.phone FROM pregnancies p JOIN patient_files f ON f.id = p.file_id WHERE p.id = $1 FOR UPDATE OF p`, [id])
  if (!p) throw new HttpError(404, 'That pregnancy record doesn’t exist.')
  await assertClinic(user, p.file_id)
  if (p.status !== 'current') throw new HttpError(409, 'This pregnancy record is closed.')
  return p
}
export const addCheck = (user: User, id: number, c: z.infer<typeof checkBody>) => tx(async (db) => {
  const p = await current(db, user, id)
  await db.query('INSERT INTO pregnancy_visits (pregnancy_id, by_id, systolic, diastolic, weight, height, heartbeat, protein, note) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [id, user.id, c.systolic, c.diastolic, c.weight, c.height, c.heartbeat, c.protein, c.note])
  return { fileId: p.file_id as number, concerns: concerns(c) }
})
/** Records who was born. Each living baby gets a file of their own, on the mother's account if she has one. */
export const recordBirth = (user: User, id: number, b: z.infer<typeof birthBody>) => tx(async (db) => {
  const p = await current(db, user, id)
  const { rows: [when] } = await db.query('SELECT $1::timestamptz > now() + interval \'5 minutes\' OR $1::timestamptz < now() - interval \'14 days\' AS wrong, $1::timestamptz::date::text AS day', [b.bornAt])
  if (when.wrong) throw new HttpError(400, 'Check when the baby was born.')
  for (const [i, baby] of b.babies.entries()) {
    let fileId: number | null = null
    if (baby.living) {
      const name = `Baby${b.babies.length > 1 ? ` ${i + 1}` : ''} of ${p.name}`.slice(0, 80)
      const member = p.owner ? (await db.query('INSERT INTO members (owner_id, name) VALUES ($1, $2) RETURNING id', [p.owner, name])).rows[0].id : null
      fileId = await fileFor(db, { ownerId: p.owner, memberId: member, name, phone: p.phone })
      await db.query('UPDATE patient_files SET born = $2, sex = $3 WHERE id = $1', [fileId, when.day, baby.sex])
    }
    await db.query('INSERT INTO births (pregnancy_id, born_at, way, living, sex, weight_g, baby_file_id, note, by_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [id, b.bornAt, b.way, baby.living, baby.sex, baby.weight, fileId, b.note, user.id])
  }
  await db.query(`UPDATE pregnancies SET status = 'born', ended_at = now() WHERE id = $1`, [id])
  return { fileId: p.file_id as number }
})
export const endPregnancy = (user: User, id: number, note: string) => tx(async (db) => {
  const p = await current(db, user, id)
  await db.query(`UPDATE pregnancies SET status = 'ended', ended_at = now(), end_note = $2 WHERE id = $1`, [id, note])
  return { fileId: p.file_id as number }
})

/** The maternity desk: who is expecting, who missed a visit, and who was born this month. */
export async function maternity() {
  const { rows } = await pool.query(
    `SELECT ${PREGNANCY}, f.id AS "fileId", ${NUMBER} AS number, f.name, f.phone, date_part('year', age(f.born))::int AS age, c.at AS "seenAt", (280 - (p.due_on - c.at::date)) AS "seenDays", c.systolic, c.diastolic, c.heartbeat, c.protein
     FROM pregnancies p JOIN patient_files f ON f.id = p.file_id LEFT JOIN LATERAL (SELECT * FROM pregnancy_visits c WHERE c.pregnancy_id = p.id ORDER BY c.at DESC, c.id DESC LIMIT 1) c ON true WHERE p.status = 'current' ${HERE} ORDER BY p.due_on LIMIT 200`)
  const { rows: births } = await pool.query(
    `SELECT b.id, b.born_at AS "bornAt", b.way, b.sex, b.weight_g AS weight, f.name AS mother, k.name AS baby, k.id AS "fileId" FROM births b JOIN pregnancies p ON p.id = b.pregnancy_id JOIN patient_files f ON f.id = p.file_id JOIN patient_files k ON k.id = b.baby_file_id WHERE b.living AND b.born_at > now() - interval '30 days' ${HERE} ORDER BY b.born_at DESC LIMIT 50`)
  return {
    births, expecting: rows.map(({ systolic, diastolic, heartbeat, protein, ...p }) => {
      // A visit is missed when its week has passed and nobody has seen her since the one before it.
      const missed = CONTACTS.filter((w) => w * 7 + 7 < p.days && w * 7 - 7 > (p.seenDays ?? 0)).at(-1) ?? null
      return { ...p, watch: undefined, concerns: concerns({ systolic, diastolic, heartbeat, protein }), missed, nextWeek: nextContact(p.days, p.seenDays) }
    }),
  }
}
