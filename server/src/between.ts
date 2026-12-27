// What patients do between visits: tick off doses, write down readings from home, wait for an earlier
// appointment, and show their record to a doctor somewhere else.
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { FREE } from './appointments.ts'
import type { User } from './auth.ts'
import { config } from './config.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'
import { hospitalInfo } from './hospital.ts'
import { summarise } from './referrals.ts'

// ---- Doses ----
export const SLOTS = { morning: 8, afternoon: 14, evening: 19, night: 22 } as const
export type Slot = keyof typeof SLOTS
/**
 * The times of day a prescription means. Null when it can't be known for certain ("Before meals", "Once a week",
 * "if needed"): those are shown as the doctor wrote them, because a wrong reminder is worse than none.
 */
export function slotsOf(howOften: string): Slot[] | null {
  const s = howOften.toLowerCase()
  if (/need|necessary|prn|sos|pain|week|month|other day|alternate|hour(?!s)|every (?!(6|8|12) hours|day|night|morning|evening)/.test(s)) return null
  if (/\b(four|4) times|every 6 hours/.test(s)) return ['morning', 'afternoon', 'evening', 'night']
  if (/\b(three|3) times|thrice|every 8 hours/.test(s)) return ['morning', 'afternoon', 'night']
  if (/\btwice|\b(two|2) times|every 12 hours|morning and (evening|night)/.test(s)) return ['morning', 'evening']
  if (/\d+ times|times/.test(s)) return null
  if (/night|bedtime/.test(s)) return ['night']
  if (/evening/.test(s)) return ['evening']
  if (/afternoon|noon/.test(s)) return ['afternoon']
  if (/\bonce|every day|daily|morning/.test(s)) return ['morning']
  return null
}

type Course = { id: number; medicine: string; dose: string; howOften: string; note: string; days: number | null; ago: number; hour: number }
/** The newest prescription of each medicine that was collected and isn't finished. `ago` is days since it was collected. */
const courses = async (fileId: number): Promise<Course[]> => (await pool.query(
  `SELECT * FROM (SELECT DISTINCT ON (lower(p.medicine)) p.id, p.medicine, p.dose, p.how_often AS "howOften", p.note, p.days, current_date - p.handled_at::date AS ago, date_part('hour', p.handled_at)::int AS hour
     FROM prescriptions p JOIN visits v ON v.id = p.visit_id WHERE v.file_id = $1 AND p.status = 'given' AND p.handled_at IS NOT NULL ORDER BY lower(p.medicine), p.handled_at DESC, p.id DESC) x
   WHERE ago <= coalesce(days, 30) ORDER BY id`, [fileId])).rows.filter((c: Course) => !c.days || c.ago < c.days || planned(c).length)
/** Doses planned `back` days ago. Those missed on the first day, because it was collected later, come on the day after the last. */
const planned = (c: Course, back = 0): Slot[] => {
  const slots = c.days ? slotsOf(c.howOften) : null, nth = c.ago - back
  if (!slots || nth < 0 || nth > c.days!) return []
  return nth === 0 ? slots.filter((s) => SLOTS[s] >= c.hour) : nth === c.days ? slots.filter((s) => SLOTS[s] < c.hour) : slots
}

export async function myDoses(fileId: number) {
  const list = await courses(fileId)
  const { rows: ticks } = await pool.query(
    `SELECT prescription_id AS id, current_date - day AS back, slot FROM dose_ticks WHERE prescription_id = ANY($1) AND day > current_date - 7`, [list.map((c) => c.id)])
  const taken = new Set(ticks.map((t) => `${t.id} ${t.back} ${t.slot}`))
  const { rows: [now] } = await pool.query(`SELECT dose_alerts AS alerts, date_part('hour', now())::int AS hour, ARRAY(SELECT (current_date - n)::text FROM generate_series(6, 0, -1) n) AS days FROM patient_files WHERE id = $1`, [fileId])
  return {
    alerts: now.alerts as boolean, hour: now.hour as number,
    items: list.map((c) => ({ id: c.id, medicine: c.medicine, dose: c.dose, howOften: c.howOften, note: c.note, left: c.days ? c.days - c.ago : null,
      slots: c.days && slotsOf(c.howOften) ? planned(c).map((slot) => ({ slot, hour: SLOTS[slot], taken: taken.has(`${c.id} 0 ${slot}`) })) : null })),
    week: (now.days as string[]).map((day, i) => {
      const all = list.flatMap((c) => planned(c, 6 - i).map((slot) => taken.has(`${c.id} ${6 - i} ${slot}`)))
      return { day, of: all.length, taken: all.filter(Boolean).length }
    }),
  }
}
export const tickBody = z.object({ prescriptionId: z.number().int().positive(), slot: z.enum(['morning', 'afternoon', 'evening', 'night']), taken: z.boolean() })
export async function tick(fileId: number, b: z.infer<typeof tickBody>) {
  const c = (await courses(fileId)).find((x) => x.id === b.prescriptionId)
  if (!c || !planned(c).includes(b.slot)) throw new HttpError(404, 'That dose isn’t on today’s list.')
  await pool.query(b.taken ? 'INSERT INTO dose_ticks (prescription_id, day, slot) VALUES ($1, current_date, $2) ON CONFLICT DO NOTHING' : 'DELETE FROM dose_ticks WHERE prescription_id = $1 AND day = current_date AND slot = $2', [b.prescriptionId, b.slot])
}
export const setDoseAlerts = (fileId: number, on: boolean) => pool.query('UPDATE patient_files SET dose_alerts = $2 WHERE id = $1', [fileId, on])

/** Whoever asked to be reminded and hasn't ticked every dose of this part of the day. Each is told once. */
export async function takeDoseReminders(): Promise<{ owner: number; person: string | null; slot: Slot }[]> {
  const { rows: [{ hour }] } = await pool.query(`SELECT date_part('hour', now())::int AS hour`)
  const slot = (Object.keys(SLOTS) as Slot[]).find((s) => SLOTS[s] === hour)
  if (!slot) return []
  const { rows: files } = await pool.query(
    `SELECT f.id, f.owner_id AS owner, m.name AS person FROM patient_files f JOIN users u ON u.id = f.owner_id AND u.active LEFT JOIN members m ON m.id = f.member_id
     WHERE f.dose_alerts AND m.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM dose_reminders r WHERE r.file_id = f.id AND r.day = current_date AND r.slot = $1)`, [slot])
  const out = []
  for (const f of files) {
    if (!(await myDoses(f.id)).items.some((i) => i.slots?.some((s) => s.slot === slot && !s.taken))) continue
    if ((await pool.query('INSERT INTO dose_reminders (file_id, day, slot) VALUES ($1, current_date, $2) ON CONFLICT DO NOTHING', [f.id, slot])).rowCount) out.push({ owner: f.owner, person: f.person, slot })
  }
  return out
}

// ---- Readings from home ----
const number = (low: number, high: number, what: string) => z.number().min(low, `Check the ${what}.`).max(high, `Check the ${what}.`).nullable().default(null)
export const homeBody = z.object({
  systolic: number(50, 280, 'blood pressure').refine((n) => n === null || Number.isInteger(n), 'Check the blood pressure.'), diastolic: number(20, 180, 'blood pressure').refine((n) => n === null || Number.isInteger(n), 'Check the blood pressure.'),
  pulse: number(20, 250, 'pulse').refine((n) => n === null || Number.isInteger(n), 'Check the pulse.'), sugar: number(20, 800, 'blood sugar').refine((n) => n === null || Number.isInteger(n), 'Check the blood sugar.'),
  fasting: z.boolean().nullable().default(null), weight: number(0.5, 400, 'weight'),
}).refine((r) => [r.systolic, r.diastolic, r.pulse, r.sugar, r.weight].some((x) => x !== null), 'Enter at least one reading.')
  .refine((r) => (r.systolic === null) === (r.diastolic === null) && (r.systolic === null || r.systolic > r.diastolic!), 'Enter both blood pressure numbers, the higher one first.')
type Reading = z.infer<typeof homeBody>
export type Warning = 'pressureHigh' | 'pressurePregnant' | 'pressureLow' | 'sugarLow' | 'sugarHigh'
/** Only numbers that shouldn't wait for the next visit. A clinician must check these limits before real use. */
export function warningsFor(r: Pick<Reading, 'systolic' | 'diastolic' | 'sugar'>, who: { age: number | null; pregnant: boolean }): Warning[] {
  const out: Warning[] = [], child = who.age !== null && who.age < 18 // a child's usual pressure depends on age
  if (r.systolic !== null && !child) {
    if (r.systolic >= 180 || r.diastolic! >= 120) out.push('pressureHigh')
    else if (who.pregnant && (r.systolic >= 140 || r.diastolic! >= 90)) out.push('pressurePregnant')
    else if (r.systolic < 90) out.push('pressureLow')
  }
  if (r.sugar !== null) { if (r.sugar < 70) out.push('sugarLow'); else if (r.sugar >= 300) out.push('sugarHigh') }
  return out
}
export const HOME = `SELECT h.id, h.at, h.at::date AS day, h.systolic, h.diastolic, h.pulse, h.sugar, h.fasting, h.weight::float AS weight FROM home_readings h WHERE h.file_id = $1 AND h.removed_at IS NULL ORDER BY h.at DESC, h.id DESC LIMIT 60`
export const homeReadings = async (fileId: number) => (await pool.query(HOME, [fileId])).rows
export async function addHome(user: User, fileId: number, r: Reading): Promise<Warning[]> {
  const { rows: [{ today }] } = await pool.query('SELECT count(*) AS today FROM home_readings WHERE file_id = $1 AND at > now() - interval \'1 day\'', [fileId])
  if (today >= 30) throw new HttpError(409, 'You’ve added 30 readings in one day. Add more tomorrow.')
  await pool.query('INSERT INTO home_readings (file_id, by_id, systolic, diastolic, pulse, sugar, fasting, weight) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [fileId, user.id, r.systolic, r.diastolic, r.pulse, r.sugar, r.sugar === null ? null : r.fasting, r.weight])
  const { rows: [who] } = await pool.query(`SELECT date_part('year', age(born))::int AS age, EXISTS (SELECT 1 FROM pregnancies p WHERE p.file_id = f.id AND p.status = 'current') AS pregnant FROM patient_files f WHERE f.id = $1`, [fileId])
  return warningsFor(r, who)
}
export async function removeHome(fileId: number, id: number) {
  if (!(await pool.query('UPDATE home_readings SET removed_at = now() WHERE id = $1 AND file_id = $2 AND removed_at IS NULL', [id, fileId])).rowCount) throw new HttpError(404, 'That reading is already gone.')
}

// ---- An earlier appointment ----
export const wantEarlier = async (bookingId: number, on: boolean) => { await pool.query(`UPDATE appointments SET wants_earlier = $2 WHERE id = $1 AND status = 'booked'`, [bookingId, on]) }
/** The first free time before each booking that is waiting for one. */
export async function earlierTimes(ids: number[]): Promise<Map<number, { day: string; time: string }>> {
  const { rows } = await pool.query(
    `SELECT a.id, x.day, x.time FROM appointments a JOIN queues q ON q.id = a.queue_id AND q.archived_at IS NULL, LATERAL (SELECT f.day, f.time FROM (${FREE}) f WHERE (f.day, f.time::time) < (a.day, a.at) ORDER BY f.day, f.time LIMIT 1) x
     WHERE a.id = ANY($1) AND a.wants_earlier AND a.status = 'booked'`, [ids])
  return new Map(rows.map((r) => [r.id, { day: r.day, time: r.time }]))
}
/** Someone gave up a time. Everyone waiting for an earlier one hears of it, and the first to take it has it. */
export async function whoWantsEarlier(queueId: number, day: string, time: string): Promise<{ owner: number; person: string | null; queue: string; day: string; time: string }[]> {
  const { rows } = await pool.query(
    `SELECT a.patient_id AS owner, m.name AS person, q.name AS queue, $2::text AS day, $3::text AS time FROM appointments a JOIN queues q ON q.id = a.queue_id LEFT JOIN members m ON m.id = a.member_id
     WHERE a.queue_id = $1 AND a.wants_earlier AND a.status = 'booked' AND a.patient_id IS NOT NULL AND (a.day, a.at) > ($2::date, $3::time)
       AND EXISTS (SELECT 1 FROM (${FREE}) f WHERE f.day = $2::date AND f.time = $3) ORDER BY a.day, a.at LIMIT 20`, [queueId, day, time])
  return rows
}

// ---- Showing the record to someone else ----
export const shareBody = z.object({ shownTo: z.string().trim().min(2, 'Write who it’s for.').max(80), hours: z.union([z.literal(1), z.literal(24), z.literal(168)]) })
const hash = (code: string) => createHash('sha256').update(code).digest('hex')
const MOST_LINKS = 5
export const myShares = async (fileId: number) => (await pool.query(
  `SELECT id, shown_to AS "shownTo", at, open_until AS "openUntil", opens, opened_at AS "openedAt", stopped_at IS NULL AND open_until > now() AS open FROM shared_records WHERE file_id = $1 ORDER BY id DESC LIMIT 20`, [fileId])).rows
export async function share(user: User, fileId: number, b: z.infer<typeof shareBody>): Promise<{ link: string }> {
  const code = randomBytes(24).toString('base64url')
  const { rowCount } = await pool.query(
    `INSERT INTO shared_records (file_id, by_id, shown_to, code_hash, open_until) SELECT $1, $2, $3, $4, now() + make_interval(hours => $5) WHERE (SELECT count(*) FROM shared_records WHERE file_id = $1 AND stopped_at IS NULL AND open_until > now()) < ${MOST_LINKS}`,
    [fileId, user.id, b.shownTo, hash(code), b.hours])
  if (!rowCount) throw new HttpError(409, `You can have ${MOST_LINKS} links open at a time. Stop one first.`)
  return { link: `${config.publicUrl}/shared/${code}` }
}
export async function stopShare(fileId: number, id: number) {
  if (!(await pool.query('UPDATE shared_records SET stopped_at = coalesce(stopped_at, now()) WHERE id = $1 AND file_id = $2', [id, fileId])).rowCount) throw new HttpError(404, 'That link no longer exists.')
}
/** The record as it is now. A wrong, old and stopped link get the same answer. A closed account or a person taken off it ends every link. */
export async function openShared(code: string) {
  const { rows: [s] } = await pool.query(
    `UPDATE shared_records s SET opens = opens + 1, opened_at = now() FROM patient_files f LEFT JOIN members m ON m.id = f.member_id
     WHERE s.code_hash = $1 AND s.stopped_at IS NULL AND s.open_until > now() AND f.id = s.file_id AND f.owner_id = s.by_id AND m.archived_at IS NULL
     RETURNING s.file_id AS file, s.by_id AS owner, s.open_until AS "openUntil", s.shown_to AS "shownTo", s.opens = 1 AS first`, [hash(code)])
  if (!s) throw new HttpError(404, 'This link has ended or was stopped. Ask the patient for a new one.')
  const { patient: { phone, ...patient }, ...rest } = await summarise(s.file)
  return { owner: s.owner as number, first: s.first as boolean, shownTo: s.shownTo as string, record: { openUntil: s.openUntil, from: await hospitalInfo(), patient, ...rest, home: (await homeReadings(s.file)).slice(0, 14) } }
}
