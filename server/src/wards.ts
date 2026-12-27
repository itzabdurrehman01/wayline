// Beds, stays, medicine rounds, tasks, notes and going home.
// Every change locks the stay first, then any bed, so two people can't pull one patient two ways.
import { z } from 'zod'
import type pg from 'pg'
import type { User } from './auth.ts'
import { chargeVisit } from './billing.ts'
import { pool, tx, type Db } from './db.ts'
import { HttpError } from './errors.ts'
import { NUMBER } from './files.ts'
import { consulting } from './records.ts'
import { listBranches } from './branches.ts'
import { takeStock } from './stock.ts'
import { allergyClash } from './tests.ts'
import { id, name, time } from './validate.ts'

/** The live channel for wards and theatres. No queue has this number. */
export const WARDS = 0
export const LATE_MINUTES = 60
const words = (min: number, max: number, empty: string) => z.string().trim().min(min, empty).max(max, `Keep it under ${max} characters.`)
const maybe = (max: number) => z.string().trim().max(max, `Keep it under ${max} characters.`).default('')

export const admitBody = z.object({ wardId: id, reason: words(3, 300, 'Write why they need a bed.') })
export const medicineBody = z.object({
  medicine: words(2, 120, 'Enter the medicine.'), dose: words(1, 60, 'Enter the dose.'), times: z.array(time).max(12).default([]),
  gapHours: z.number().int().min(1).max(72).nullable().default(null), note: maybe(200), allergyReason: maybe(200),
}).refine((m) => (m.times.length === 0) === (m.gapHours !== null), 'Choose the times of day, or the least number of hours between doses.')
export const doseBody = z.object({ dueAt: z.iso.datetime().nullable(), given: z.boolean(), note: maybe(200), sure: z.boolean().default(false) })
  .refine((d) => d.given || d.note, 'Say why it wasn’t given.')
export const taskBody = z.object({ what: words(3, 200, 'Write what needs doing.'), inMinutes: z.number().int().min(0).max(10_080), repeatHours: z.number().int().min(1).max(72).nullable().default(null) })
export const stayNoteBody = z.object({ text: words(2, 1500, 'Write a note.'), handover: z.boolean().default(false) })
export const leaveBody = z.object({ diagnosis: words(2, 300, 'Enter the diagnosis.'), treatment: words(3, 3000, 'Write what was done.'), medicines: maybe(2000), advice: maybe(2000), usualDoctor: maybe(160) })
export const wardBody = z.object({
  name, location: words(1, 80, 'Enter a location.'), visitFrom: time, visitTo: time, visitors: z.number().int().min(0).max(10), branchId: id.nullish(), // left out: the first branch, or where it is now
 
  beds: z.array(z.object({ id: id.optional(), name: words(1, 30, 'Enter a name for each bed.') })).min(1, 'Add at least one bed.').max(80),
}).refine((w) => w.visitTo > w.visitFrom, 'Visiting must end after it starts.')
export const thingBody = z.object({ kind: z.enum(['theatre', 'equipment']), name })

const isDoctor = async (user: User) => user.role === 'staff' && !!(await pool.query(
  `SELECT 1 FROM staff_queues s JOIN queues q ON q.id = s.queue_id JOIN departments d ON d.id = q.department_id WHERE s.user_id = $1 AND d.kind = 'clinic' AND q.archived_at IS NULL`, [user.id])).rowCount
/** Ward pages are for nurses and doctors, not the laboratory or pharmacy. */
export async function assertWardStaff(user: User) {
  if (user.role !== 'nurse' && !await isDoctor(user)) throw new HttpError(403, 'Only doctors and nurses can open the wards.')
}
const doctorsOnly = async (user: User) => { if (!await isDoctor(user)) throw new HttpError(403, 'Only a doctor can do this.') }
const nursesOnly = (user: User) => { if (user.role !== 'nurse') throw new HttpError(403, 'Only a nurse can do this.') }

type Stay = { id: number; file_id: number; visit_id: number; doctor_id: number; status: string; name: string; owner: number | null }
async function lockStay(db: Db, stayId: number, ...allowed: string[]): Promise<Stay> {
  const { rows: [s] } = await db.query(
    `SELECT s.*, f.name, f.owner_id AS owner FROM stays s JOIN patient_files f ON f.id = s.file_id WHERE s.id = $1 FOR UPDATE OF s`, [stayId])
  if (!s) throw new HttpError(404, 'That stay doesn’t exist.')
  if (!allowed.includes(s.status)) throw new HttpError(409, s.status === 'left' ? `${s.name} has already gone home.` : s.status === 'in' ? `${s.name} already has a bed.` : s.status === 'waiting' ? `${s.name} doesn’t have a bed yet.` : 'This request was cancelled.')
  return s
}
const theirDoctor = (user: User, s: Stay) => { if (s.doctor_id !== user.id) throw new HttpError(403, 'Only the doctor responsible for this patient can do this. You can take over their care first.') }

/** The stay, locked, when its own doctor orders something for it. */
export async function wardOrder(db: Db, user: User, stayId: number): Promise<Stay> {
  const s = await lockStay(db, stayId, 'waiting', 'in')
  theirDoctor(user, s)
  return s
}
export const orderWardTests = (user: User, stayId: number, tests: string[]) => tx(async (db) => {
  const s = await wardOrder(db, user, stayId)
  await db.query('INSERT INTO lab_orders (visit_id, stay_id, by_id, test) SELECT $1, $2, $3, unnest($4::text[]) ON CONFLICT DO NOTHING', [s.visit_id, stayId, user.id, tests])
})

// ---- Beds ----
const PLACE = `LEFT JOIN bed_uses u ON u.stay_id = s.id AND u.to_at IS NULL LEFT JOIN beds b ON b.id = u.bed_id LEFT JOIN wards w ON w.id = b.ward_id`
// Every dose that should have been recorded by now or soon will be, and hasn't.
const DUE = `
  SELECT m.id AS medicine_id, m.stay_id, x.due_at FROM ward_medicines m
  CROSS JOIN LATERAL generate_series(m.started_at::date, (now() + interval '2 hours')::date, interval '1 day') d CROSS JOIN LATERAL unnest(m.times) t
  CROSS JOIN LATERAL (SELECT (d::date + t)::timestamptz AS due_at) x
  WHERE m.stopped_at IS NULL AND x.due_at BETWEEN m.started_at AND now() + interval '2 hours'
    AND NOT EXISTS (SELECT 1 FROM ward_doses o WHERE o.medicine_id = m.id AND o.due_at = x.due_at)`
const LATE = `((SELECT count(*) FROM (${DUE}) x WHERE x.stay_id = s.id AND x.due_at < now() - interval '${LATE_MINUTES} minutes')
  + (SELECT count(*) FROM ward_tasks k WHERE k.stay_id = s.id AND k.done_at IS NULL AND k.removed_at IS NULL AND k.due_at < now() - interval '${LATE_MINUTES} minutes'))::int`

/** Administrators see which beds are taken, but not by whom. */
export async function bedMap(user: User) {
  const { rows: wards } = await pool.query(
    `SELECT id, name || branch_tail(branch_id) AS name, location, to_char(visit_from, 'HH24:MI') AS "visitFrom", to_char(visit_to, 'HH24:MI') AS "visitTo", visitors FROM wards WHERE archived_at IS NULL ORDER BY id`)
  const { rows: beds } = await pool.query(
    `SELECT b.id, b.ward_id, b.name, b.state, b.changed_at AS "changedAt", s.id AS stay, s.file_id AS "fileId", f.name AS patient, s.admitted_at AS "admittedAt", s.doctor_id AS "doctorId", (SELECT name FROM users WHERE id = s.doctor_id) AS doctor, ${LATE} AS late
     FROM beds b LEFT JOIN bed_uses u ON u.bed_id = b.id AND u.to_at IS NULL LEFT JOIN stays s ON s.id = u.stay_id LEFT JOIN patient_files f ON f.id = s.file_id WHERE b.archived_at IS NULL ORDER BY b.id`)
  const { rows: waiting } = await pool.query(
    `SELECT s.id, s.file_id AS "fileId", f.name, ${NUMBER} AS number, s.reason, w.name || branch_tail(w.branch_id) AS ward, s.ward_id AS "wardId", s.asked_at AS "askedAt", s.doctor_id AS "doctorId", (SELECT name FROM users WHERE id = s.doctor_id) AS doctor
     FROM stays s JOIN patient_files f ON f.id = s.file_id JOIN wards w ON w.id = s.ward_id WHERE s.status = 'waiting' ORDER BY s.asked_at`)
  const open = user.role !== 'admin'
  return {
    wards: wards.map((w) => ({ ...w, beds: beds.filter((b) => b.ward_id === w.id).map(({ ward_id, stay, fileId, patient, admittedAt, doctor, doctorId, late, ...b }) =>
      ({ ...b, taken: stay !== null, stay: stay !== null && open ? { id: stay, fileId, name: patient, admittedAt, doctor, mine: doctorId === user.id, late } : null })) })),
    waiting: open ? waiting.map(({ doctorId, ...s }) => ({ ...s, mine: doctorId === user.id })) : [], waitingCount: waiting.length,
  }
}

/** The doctor seeing a patient asks for a bed. A nurse then chooses which. */
export const askForBed = (user: User, ticketId: number, a: z.infer<typeof admitBody>): Promise<number> => tx(async (db) => {
  const t = await consulting(db, user, ticketId)
  if (!(await db.query('SELECT 1 FROM wards WHERE id = $1 AND archived_at IS NULL', [a.wardId])).rowCount) throw new HttpError(404, 'That ward doesn’t exist.')
  await db.query('INSERT INTO stays (file_id, visit_id, ward_id, doctor_id, reason) VALUES ($1, $2, $3, $4, $5)', [t.file, t.visit, a.wardId, user.id, a.reason])
  return t.visit
})
export const cancelRequest = (user: User, stayId: number) => tx(async (db) => {
  theirDoctor(user, await lockStay(db, stayId, 'waiting'))
  if ((await db.query(`SELECT 1 FROM operations WHERE stay_id = $1 AND status = 'booked'`, [stayId])).rowCount) throw new HttpError(409, 'Cancel their operation first.')
  await db.query(`UPDATE stays SET status = 'cancelled' WHERE id = $1`, [stayId])
})

/** Gives a waiting patient a bed, or moves someone to another one. */
export async function placeInBed(user: User, stayId: number, bedId: number) {
  nursesOnly(user)
  return tx(async (db) => {
    const s = await lockStay(db, stayId, 'waiting', 'in')
    const { rows: [bed] } = await db.query(
      `SELECT b.name, b.state, EXISTS (SELECT 1 FROM bed_uses u WHERE u.bed_id = b.id AND u.to_at IS NULL) AS taken FROM beds b WHERE b.id = $1 AND b.archived_at IS NULL FOR UPDATE`, [bedId])
    if (!bed) throw new HttpError(404, 'That bed doesn’t exist.')
    // Read again now that the bed is locked: someone may have been given it while we waited.
    const { rowCount: taken } = await db.query('SELECT 1 FROM bed_uses WHERE bed_id = $1 AND to_at IS NULL', [bedId])
    if (taken) throw new HttpError(409, `Someone is already in ${bed.name}.`)
    if (bed.state !== 'ready') throw new HttpError(409, bed.state === 'cleaning' ? `${bed.name} is still being cleaned.` : `${bed.name} is closed.`)
    await leaveBed(db, stayId)
    await db.query('INSERT INTO bed_uses (stay_id, bed_id, by_id) VALUES ($1, $2, $3)', [stayId, bedId, user.id])
    await db.query(`UPDATE stays SET status = 'in', admitted_at = coalesce(admitted_at, now()) WHERE id = $1`, [stayId])
    return s
  })
}
const leaveBed = (db: Db, stayId: number) => db.query(
  `WITH old AS (UPDATE bed_uses SET to_at = now() WHERE stay_id = $1 AND to_at IS NULL RETURNING bed_id) UPDATE beds SET state = 'cleaning', changed_at = now() WHERE id IN (SELECT bed_id FROM old)`, [stayId])

export const setBed = (bedId: number, state: 'ready' | 'cleaning' | 'closed') => tx(async (db) => {
  const { rowCount } = await db.query('SELECT 1 FROM beds WHERE id = $1 AND archived_at IS NULL FOR UPDATE', [bedId])
  if (!rowCount) throw new HttpError(404, 'That bed doesn’t exist.')
  if ((await db.query('SELECT 1 FROM bed_uses WHERE bed_id = $1 AND to_at IS NULL', [bedId])).rowCount) throw new HttpError(409, 'Someone is in this bed.')
  await db.query('UPDATE beds SET state = $2, changed_at = now() WHERE id = $1', [bedId, state])
})

export async function takeOver(user: User, stayId: number) {
  await doctorsOnly(user)
  await tx(async (db) => {
    await lockStay(db, stayId, 'waiting', 'in')
    await db.query('UPDATE stays SET doctor_id = $2 WHERE id = $1', [stayId, user.id])
    await db.query('INSERT INTO stay_notes (stay_id, text, by_id) VALUES ($1, $2, $3)', [stayId, 'Took over responsibility for this patient.', user.id])
  })
}

// ---- One patient's stay ----
/** Nurses, the responsible doctor and a surgeon with an operation booked. */
async function assertOnStay(user: User, stayId: number) {
  if (user.role === 'nurse') return
  const { rowCount } = await pool.query(
    `SELECT 1 FROM stays s WHERE s.id = $1 AND (s.doctor_id = $2 OR EXISTS (SELECT 1 FROM operations o WHERE o.stay_id = s.id AND o.surgeon_id = $2 AND o.status = 'booked'))`, [stayId, user.id])
  if (!rowCount) throw new HttpError(403, 'You can open this once you take over the patient’s care.')
}

const by = (column: string) => `(SELECT name FROM users WHERE id = ${column})`
export async function readStay(user: User, stayId: number) {
  await assertOnStay(user, stayId)
  const all = async (sql: string) => (await pool.query(sql, [stayId])).rows
  const [[stay], medicines, doses, due, tasks, notes, operations, [summary]] = await Promise.all([
    all(`SELECT s.id, s.file_id AS "fileId", f.name, ${NUMBER} AS number, s.status, s.reason, s.asked_at AS "askedAt", s.admitted_at AS "admittedAt", s.left_at AS "leftAt", s.doctor_id AS "doctorId", ${by('s.doctor_id')} AS doctor, w.name AS ward, w.id AS "wardId", b.name AS bed,
           ARRAY(SELECT n.name FROM health_notes n WHERE n.file_id = s.file_id AND n.kind = 'allergy' AND n.removed_at IS NULL ORDER BY n.id) AS allergies
         FROM stays s JOIN patient_files f ON f.id = s.file_id ${PLACE} WHERE s.id = $1`),
    all(`SELECT m.id, m.medicine, m.dose, (SELECT coalesce(array_agg(to_char(t, 'HH24:MI') ORDER BY t), '{}') FROM unnest(m.times) t) AS times, m.gap_hours AS "gapHours", m.note, m.allergy_reason AS "allergyReason", m.stopped_at AS "stoppedAt", ${by('m.by_id')} AS by,
           (SELECT max(at) FROM ward_doses o WHERE o.medicine_id = m.id AND o.given) AS "lastGiven",
           (SELECT json_build_object('status', x.status, 'packs', x.packs, 'note', x.note, 'at', coalesce(x.handled_at, x.asked_at)) FROM ward_supplies x WHERE x.medicine_id = m.id AND x.status <> 'cancelled' ORDER BY x.id DESC LIMIT 1) AS supply FROM ward_medicines m WHERE m.stay_id = $1 ORDER BY m.stopped_at IS NOT NULL, m.id`),
    all(`SELECT o.id, m.medicine, m.dose, o.due_at AS "dueAt", o.given, o.note, o.at, ${by('o.by_id')} AS by FROM ward_doses o JOIN ward_medicines m ON m.id = o.medicine_id WHERE m.stay_id = $1 ORDER BY o.at DESC, o.id DESC LIMIT 40`),
    all(`SELECT x.medicine_id AS "medicineId", x.due_at AS "dueAt" FROM (${DUE}) x WHERE x.stay_id = $1 ORDER BY x.due_at`),
    all(`SELECT id, what, due_at AS "dueAt", repeat_hours AS "repeatHours", done_at AS "doneAt", ${by('done_by')} AS "doneBy" FROM ward_tasks WHERE stay_id = $1 AND removed_at IS NULL AND (done_at IS NULL OR done_at > now() - interval '24 hours') ORDER BY done_at NULLS FIRST, due_at`),
    all(`SELECT n.id, n.text, n.handover, n.at, ${by('n.by_id')} AS by, (SELECT role FROM users WHERE id = n.by_id) AS role FROM stay_notes n WHERE n.stay_id = $1 ORDER BY n.id DESC LIMIT 50`),
    all(`SELECT o.id, o.what, o.starts_at AS "startsAt", o.ends_at AS "endsAt", o.status, h.name AS theatre, ${by('o.surgeon_id')} AS surgeon FROM operations o JOIN theatre_things h ON h.id = o.theatre_id WHERE o.stay_id = $1 AND o.status <> 'cancelled' ORDER BY o.starts_at`),
    all(`SELECT diagnosis, treatment, medicines, advice, usual_doctor AS "usualDoctor", at, ${by('by_id')} AS by FROM discharge_summaries WHERE stay_id = $1`),
  ])
  if (!stay) throw new HttpError(404, 'That stay doesn’t exist.')
  const { doctorId, ...rest } = stay
  return { ...rest, mine: doctorId === user.id, medicines, doses, due, tasks, notes, operations, summary: summary ?? null, lateMinutes: LATE_MINUTES }
}

/** Warns instead of saving when the patient is allergic, until the doctor gives a reason. */
export const orderMedicine = (user: User, stayId: number, m: z.infer<typeof medicineBody>): Promise<string | null> => tx(async (db) => {
  const s = await lockStay(db, stayId, 'waiting', 'in')
  theirDoctor(user, s)
  const { rows } = await db.query(`SELECT name FROM health_notes WHERE file_id = $1 AND kind = 'allergy' AND removed_at IS NULL`, [s.file_id])
  const clash = allergyClash(m.medicine, rows.map((r) => r.name))
  if (clash && !m.allergyReason) return `${s.name} is allergic to ${clash}.`
  await db.query('INSERT INTO ward_medicines (stay_id, medicine, dose, times, gap_hours, note, allergy_reason, by_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    [stayId, m.medicine, m.dose, [...new Set(m.times)].sort(), m.gapHours, m.note, clash ? m.allergyReason : null, user.id])
  // The pharmacy hears about it at once, so the packs arrive before the first dose.
  await db.query(`INSERT INTO ward_supplies (medicine_id, asked_by) SELECT max(id), $2 FROM ward_medicines WHERE stay_id = $1`, [stayId, user.id])
  return null
})
// A dose that was never recorded must not disappear when its medicine stops.
const recordMissed = (db: Db, user: User, where: 'medicine_id' | 'stay_id', ref: number) => db.query(
  `INSERT INTO ward_doses (medicine_id, due_at, given, note, by_id) SELECT x.medicine_id, x.due_at, false, 'Not recorded before the medicine was stopped', $2 FROM (${DUE}) x WHERE x.${where} = $1 AND x.due_at <= now() ON CONFLICT DO NOTHING`, [ref, user.id])

async function lockMedicine(db: Db, medicineId: number) {
  const { rows: [m] } = await db.query('SELECT stay_id FROM ward_medicines WHERE id = $1', [medicineId])
  if (!m) throw new HttpError(404, 'That medicine doesn’t exist.')
  const stay = await lockStay(db, m.stay_id, 'waiting', 'in')
  const { rows: [now] } = await db.query('SELECT *, (SELECT max(at) FROM ward_doses o WHERE o.medicine_id = m.id AND o.given) AS last_given FROM ward_medicines m WHERE id = $1', [medicineId])
  if (now.stopped_at) throw new HttpError(409, `${now.medicine} has been stopped.`)
  return { stay, m: now }
}
export const stopMedicine = (user: User, medicineId: number): Promise<number> => tx(async (db) => {
  const { stay } = await lockMedicine(db, medicineId)
  theirDoctor(user, stay)
  await recordMissed(db, user, 'medicine_id', medicineId)
  await db.query('UPDATE ward_medicines SET stopped_at = now(), stopped_by = $2 WHERE id = $1', [medicineId, user.id])
  await db.query(`UPDATE ward_supplies SET status = 'cancelled' WHERE medicine_id = $1 AND status = 'asked'`, [medicineId])
  return stay.id
})

// ---- Packs from the pharmacy ----
export const supplyBody = z.object({ packs: z.number().int().min(1, 'Enter at least 1 pack.').max(50).nullable(), note: maybe(200) }).refine((s) => s.packs !== null || s.note.length > 2, 'Say why it can’t be sent.')
export async function askForMore(user: User, medicineId: number): Promise<number> {
  const { rows: [m] } = await pool.query('SELECT stay_id FROM ward_medicines WHERE id = $1', [medicineId])
  if (!m) throw new HttpError(404, 'That medicine doesn’t exist.')
  await assertOnStay(user, m.stay_id)
  return tx(async (db) => {
    const { stay } = await lockMedicine(db, medicineId)
    const { rowCount } = await db.query('INSERT INTO ward_supplies (medicine_id, asked_by) VALUES ($1, $2) ON CONFLICT DO NOTHING', [medicineId, user.id])
    if (!rowCount) throw new HttpError(409, 'The pharmacy has already been asked.')
    return stay.id
  })
}
/** The pharmacy sends packs, which leave the shelf and join the bill, or says why it can't. */
export const sendToWard = (user: User, supplyId: number, b: z.infer<typeof supplyBody>) => tx(async (db) => {
  const { rows: [found] } = await db.query('SELECT m.stay_id, m.medicine, w.branch_id AS branch FROM ward_supplies x JOIN ward_medicines m ON m.id = x.medicine_id JOIN stays s ON s.id = m.stay_id JOIN wards w ON w.id = s.ward_id WHERE x.id = $1', [supplyId])
  if (!found) throw new HttpError(404, 'That request no longer exists.')
  const s = await lockStay(db, found.stay_id, 'waiting', 'in')
  const { rowCount } = await db.query(`UPDATE ward_supplies SET status = $2, packs = $3, note = $4, handled_by = $5, handled_at = now() WHERE id = $1 AND status = 'asked'`, [supplyId, b.packs ? 'sent' : 'refused', b.packs, b.note, user.id])
  if (!rowCount) throw new HttpError(409, 'Someone has already handled this.')
  if (b.packs) await takeStock(db as pg.PoolClient, user, found.medicine, b.packs, { supply: supplyId }, found.branch)
  await chargeVisit(db, s.visit_id)
})

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
/** Half the shortest time between two planned doses. Closer than that is probably a mistake. */
export function tooSoon(times: string[]): number {
  const at = times.map(minutesOf).sort((a, b) => a - b)
  return Math.min(...at.map((t, i) => (i ? t - at[i - 1] : t + 1440 - at.at(-1)!) || 1440)) / 2
}
const ago = (minutes: number) => minutes < 60 ? `${Math.max(1, Math.round(minutes))} min ago` : `${Math.floor(minutes / 60)} h ${Math.round(minutes % 60)} min ago`

/** Records a dose as given or not. Returns a warning when it is suspiciously close to the last one. */
export async function recordDose(user: User, medicineId: number, d: z.infer<typeof doseBody>): Promise<{ stay: number; warning: string | null }> {
  nursesOnly(user)
  return tx(async (db) => {
    const { stay, m } = await lockMedicine(db, medicineId)
    if (stay.status !== 'in') throw new HttpError(409, `${stay.name} doesn’t have a bed yet.`)
    if (d.dueAt === null ? m.times.length : !m.times.length) throw new HttpError(400, 'Choose which dose this is.')
    if (d.dueAt) {
      if ((await db.query('SELECT 1 FROM ward_doses WHERE medicine_id = $1 AND due_at = $2', [medicineId, d.dueAt])).rowCount) throw new HttpError(409, 'Someone has already recorded this dose.')
      if (!(await db.query(`SELECT 1 FROM (${DUE}) x WHERE x.medicine_id = $1 AND x.due_at = $2`, [medicineId, d.dueAt])).rowCount) throw new HttpError(409, 'This dose isn’t due yet.')
    } else if (!d.given) throw new HttpError(400, 'A medicine given when needed has nothing to skip.')
    if (d.given && m.last_given) {
      const minutes = (Date.now() - m.last_given.getTime()) / 60_000
      if (m.gap_hours && minutes < m.gap_hours * 60) throw new HttpError(409, `Last given ${ago(minutes)}. Leave at least ${m.gap_hours} hours between doses.`)
      if (!m.gap_hours && minutes < tooSoon(m.times) && !d.sure) return { stay: stay.id, warning: `${m.medicine} was last given ${ago(minutes)}, which is closer than usual.` }
    }
    await db.query('INSERT INTO ward_doses (medicine_id, due_at, given, note, by_id) VALUES ($1, $2, $3, $4, $5)', [medicineId, d.dueAt, d.given, d.note, user.id])
    return { stay: stay.id, warning: null }
  })
}

export async function addTask(user: User, stayId: number, t: z.infer<typeof taskBody>) {
  await assertOnStay(user, stayId)
  await tx(async (db) => {
    await lockStay(db, stayId, 'waiting', 'in')
    await db.query('INSERT INTO ward_tasks (stay_id, what, due_at, repeat_hours, by_id) VALUES ($1, $2, now() + make_interval(mins => $3), $4, $5)', [stayId, t.what, t.inMinutes, t.repeatHours, user.id])
  })
}
/** Finishing a repeating task plans the next one from now. */
export async function finishTask(user: User, taskId: number, remove: boolean): Promise<number> {
  const { rows: [task] } = await pool.query('SELECT stay_id FROM ward_tasks WHERE id = $1', [taskId])
  if (!task) throw new HttpError(404, 'That task doesn’t exist.')
  await assertOnStay(user, task.stay_id)
  if (!remove) nursesOnly(user)
  return tx(async (db) => {
    await lockStay(db, task.stay_id, 'waiting', 'in')
    const { rows: [done] } = await db.query(
      `UPDATE ward_tasks SET done_at = CASE WHEN $3 THEN NULL ELSE now() END, done_by = CASE WHEN $3 THEN NULL ELSE $2::int END, removed_at = CASE WHEN $3 THEN now() END WHERE id = $1 AND done_at IS NULL AND removed_at IS NULL RETURNING *`, [taskId, user.id, remove])
    if (!done) throw new HttpError(409, 'Someone has already finished this task.')
    if (!remove && done.repeat_hours) await db.query('INSERT INTO ward_tasks (stay_id, what, due_at, repeat_hours, by_id) VALUES ($1, $2, now() + make_interval(hours => $3), $3, $4)', [task.stay_id, done.what, done.repeat_hours, done.by_id])
    return task.stay_id
  })
}
export async function addStayNote(user: User, stayId: number, n: z.infer<typeof stayNoteBody>) {
  await assertOnStay(user, stayId)
  await tx(async (db) => {
    await lockStay(db, stayId, 'waiting', 'in')
    await db.query('INSERT INTO stay_notes (stay_id, text, handover, by_id) VALUES ($1, $2, $3, $4)', [stayId, n.text, n.handover, user.id])
  })
}

/** Goes home: frees the bed for cleaning, stops everything still running, and adds the nights to the bill. */
export const leaveHospital = (user: User, stayId: number, b: z.infer<typeof leaveBody>): Promise<Stay> => tx(async (db) => {
  const s = await lockStay(db, stayId, 'in')
  theirDoctor(user, s)
  if ((await db.query(`SELECT 1 FROM operations WHERE stay_id = $1 AND status = 'booked'`, [stayId])).rowCount) throw new HttpError(409, 'They still have an operation booked. Mark it as done or cancel it first.')
  await recordMissed(db, user, 'stay_id', stayId)
  await db.query('UPDATE ward_medicines SET stopped_at = now(), stopped_by = $2 WHERE stay_id = $1 AND stopped_at IS NULL', [stayId, user.id])
  await db.query(`UPDATE ward_supplies SET status = 'cancelled' WHERE status = 'asked' AND medicine_id IN (SELECT id FROM ward_medicines WHERE stay_id = $1)`, [stayId])
  await db.query(`UPDATE lab_orders SET status = 'cancelled' WHERE stay_id = $1 AND status = 'ordered'`, [stayId])
  await db.query(`UPDATE scan_orders SET status = 'cancelled' WHERE stay_id = $1 AND status = 'ordered'`, [stayId])
  await db.query('UPDATE ward_tasks SET removed_at = now() WHERE stay_id = $1 AND done_at IS NULL AND removed_at IS NULL', [stayId])
  await db.query('UPDATE visitor_passes SET until = least(until, now()) WHERE stay_id = $1 AND back_at IS NULL', [stayId])
  await leaveBed(db, stayId)
  await db.query(`UPDATE stays SET status = 'left', left_at = now() WHERE id = $1`, [stayId])
  await db.query('INSERT INTO discharge_summaries (stay_id, diagnosis, treatment, medicines, advice, usual_doctor, by_id) VALUES ($1, $2, $3, $4, $5, $6, $7)', [stayId, b.diagnosis, b.treatment, b.medicines, b.advice, b.usualDoctor, user.id])
  await chargeVisit(db, s.visit_id)
  return s
})

// ---- One ward's work ----
/** What is due in the next two hours, and what each patient's next nurse should know. */
export async function wardWork(wardId: number) {
  const { rows: [ward] } = await pool.query('SELECT id, name, location FROM wards WHERE id = $1 AND archived_at IS NULL', [wardId])
  if (!ward) throw new HttpError(404, 'That ward doesn’t exist.')
  const HERE = `FROM stays s JOIN patient_files f ON f.id = s.file_id JOIN bed_uses u ON u.stay_id = s.id AND u.to_at IS NULL JOIN beds b ON b.id = u.bed_id AND b.ward_id = $1`
  const ALLERGIES = `ARRAY(SELECT n.name FROM health_notes n WHERE n.file_id = s.file_id AND n.kind = 'allergy' AND n.removed_at IS NULL ORDER BY n.id)`
  const { rows: doses } = await pool.query(
    `SELECT 'dose' AS kind, m.id, s.id AS stay, f.name, ${NUMBER} AS number, b.name AS bed, m.medicine || ', ' || m.dose AS what, m.note, x.due_at AS "dueAt", ${ALLERGIES} AS allergies ${HERE} JOIN (${DUE}) x ON x.stay_id = s.id JOIN ward_medicines m ON m.id = x.medicine_id`, [wardId])
  const { rows: tasks } = await pool.query(
    `SELECT 'task' AS kind, k.id, s.id AS stay, f.name, ${NUMBER} AS number, b.name AS bed, k.what, '' AS note, k.due_at AS "dueAt", ${ALLERGIES} AS allergies ${HERE} JOIN ward_tasks k ON k.stay_id = s.id AND k.done_at IS NULL AND k.removed_at IS NULL AND k.due_at < now() + interval '2 hours'`, [wardId])
  const { rows: patients } = await pool.query(
    `SELECT s.id AS stay, f.name, ${NUMBER} AS number, date_part('year', age(f.born))::int AS age, b.name AS bed, s.reason, s.admitted_at AS "admittedAt", ${by('s.doctor_id')} AS doctor, ${LATE} AS late, ${ALLERGIES} AS allergies,
            (SELECT json_build_object('text', n.text, 'at', n.at, 'by', ${by('n.by_id')}) FROM stay_notes n WHERE n.stay_id = s.id AND n.handover ORDER BY n.id DESC LIMIT 1) AS note,
            (SELECT json_build_object('temperature', r.temperature, 'systolic', r.systolic, 'diastolic', r.diastolic, 'pulse', r.pulse, 'oxygen', r.oxygen, 'at', r.at) FROM vitals r WHERE r.visit_id = s.visit_id ORDER BY r.id DESC LIMIT 1) AS vitals
     ${HERE} ORDER BY b.id`, [wardId])
  return { ...ward, due: [...doses, ...tasks].sort((a, b) => a.dueAt - b.dueAt), patients, lateMinutes: LATE_MINUTES }
}

/** For the patient's own app: where they are and when family may come. */
export async function myStay(userId: number, memberId: number | null) {
  const { rows: [s] } = await pool.query(
    `SELECT s.status, coalesce(w.name, a.name) AS ward, coalesce(w.location, a.location) AS location, b.name AS bed, to_char(coalesce(w.visit_from, a.visit_from), 'HH24:MI') AS "visitFrom", to_char(coalesce(w.visit_to, a.visit_to), 'HH24:MI') AS "visitTo", coalesce(w.visitors, a.visitors) AS visitors
     FROM stays s JOIN patient_files f ON f.id = s.file_id JOIN wards a ON a.id = s.ward_id ${PLACE}
     WHERE f.owner_id = $1 AND f.member_id IS NOT DISTINCT FROM $2 AND s.status IN ('waiting', 'in')`, [userId, memberId])
  return s ?? null
}

// ---- Setting up ----
export async function wardSetup() {
  const { rows: wards } = await pool.query(
    `SELECT w.id, w.name, w.branch_id AS "branchId", w.location, to_char(w.visit_from, 'HH24:MI') AS "visitFrom", to_char(w.visit_to, 'HH24:MI') AS "visitTo", w.visitors,
            (SELECT coalesce(json_agg(json_build_object('id', b.id, 'name', b.name) ORDER BY b.id), '[]') FROM beds b WHERE b.ward_id = w.id AND b.archived_at IS NULL) AS beds FROM wards w WHERE w.archived_at IS NULL ORDER BY w.id`)
  const { rows: things } = await pool.query('SELECT id, kind, name FROM theatre_things WHERE archived_at IS NULL ORDER BY kind, id')
  return { wards, things, branches: await listBranches() }
}
const removeBeds = async (db: pg.PoolClient, bedIds: number[]) => {
  await db.query('SELECT 1 FROM beds WHERE id = ANY($1) ORDER BY id FOR UPDATE', [bedIds])
  const { rows: [busy] } = await db.query('SELECT b.name FROM beds b JOIN bed_uses u ON u.bed_id = b.id AND u.to_at IS NULL WHERE b.id = ANY($1)', [bedIds])
  if (busy) throw new HttpError(409, `Someone is in ${busy.name}, so it can’t be removed.`)
  await db.query('UPDATE beds SET archived_at = now() WHERE id = ANY($1)', [bedIds])
}
export const saveWard = (wardId: number | null, b: z.infer<typeof wardBody>) => tx(async (db) => {
  const values = [b.name, b.location, b.visitFrom, b.visitTo, b.visitors, b.branchId ?? null]
  if (b.branchId && !(await db.query('SELECT 1 FROM branches WHERE id = $1 AND archived_at IS NULL', [b.branchId])).rowCount) throw new HttpError(404, 'That branch no longer exists.')
  const { rows: [w] } = wardId === null
    ? await db.query('INSERT INTO wards (name, location, visit_from, visit_to, visitors, branch_id) VALUES ($1, $2, $3, $4, $5, coalesce($6, first_branch())) RETURNING id', values)
    : await db.query('UPDATE wards SET name = $1, location = $2, visit_from = $3, visit_to = $4, visitors = $5, branch_id = coalesce($6, branch_id) WHERE id = $7 AND archived_at IS NULL RETURNING id', [...values, wardId])
  if (!w) throw new HttpError(404, 'That ward no longer exists.')
  const { rows: now } = await db.query('SELECT id FROM beds WHERE ward_id = $1 AND archived_at IS NULL', [w.id])
  const kept = b.beds.flatMap((x) => x.id ?? [])
  if (kept.some((k) => !now.some((n) => n.id === k))) throw new HttpError(409, 'The beds changed while you were editing. Close this and try again.')
  await removeBeds(db, now.map((n) => n.id).filter((n) => !kept.includes(n)))
  // Two beds may swap names, so clear the old names first.
  await db.query(`UPDATE beds SET name = 'moving ' || id WHERE id = ANY($1)`, [kept])
  for (const x of b.beds) await (x.id ? db.query('UPDATE beds SET name = $2 WHERE id = $1', [x.id, x.name]) : db.query('INSERT INTO beds (ward_id, name) VALUES ($1, $2)', [w.id, x.name]))
})
export const removeWard = (wardId: number) => tx(async (db) => {
  const { rowCount } = await db.query('SELECT 1 FROM wards WHERE id = $1 AND archived_at IS NULL FOR UPDATE', [wardId])
  if (!rowCount) throw new HttpError(404, 'That ward no longer exists.')
  if ((await db.query(`SELECT 1 FROM stays WHERE ward_id = $1 AND status = 'waiting'`, [wardId])).rowCount) throw new HttpError(409, 'Someone is waiting for a bed on this ward.')
  await removeBeds(db, (await db.query('SELECT id FROM beds WHERE ward_id = $1 AND archived_at IS NULL', [wardId])).rows.map((r) => r.id))
  await db.query('UPDATE wards SET archived_at = now() WHERE id = $1', [wardId])
})
export const addThing = (t: z.infer<typeof thingBody>) => pool.query('INSERT INTO theatre_things (kind, name) VALUES ($1, $2)', [t.kind, t.name])
export async function removeThing(thingId: number) {
  if ((await pool.query(`SELECT 1 FROM theatre_claims c JOIN operations o ON o.id = c.operation_id WHERE c.kind IN (1, 2) AND c.ref = $1 AND o.status = 'booked'`, [thingId])).rowCount) throw new HttpError(409, 'An operation still needs this.')
  await pool.query('UPDATE theatre_things SET archived_at = now() WHERE id = $1', [thingId])
}
