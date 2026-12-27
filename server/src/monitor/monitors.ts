// Bedside monitors: who has one, what it says now, and the alerts it raised.
import { timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { User } from '../auth.ts'
import { config } from '../config.ts'
import { pool } from '../db.ts'
import { HttpError } from '../errors.ts'
import { NUMBER } from '../files.ts'
import { broadcast } from '../realtime.ts'
import { id } from '../validate.ts'
import { assertWardStaff } from '../wards.ts'
import { loadModel, VITALS, Watcher, type Judged, type Reading, type Vital } from './engine.ts'

/** The live channel for monitors. No queue has this number. */
export const MONITORS = -2
export const model = loadModel()
const KEEP = 360 // half an hour of readings, five seconds apart

const vital = (low: number, high: number) => z.number().min(low).max(high).nullable().default(null)
export const readingsBody = z.object({ readings: z.array(z.object({
  monitor: id, at: z.iso.datetime({ offset: true }).optional(), confused: z.boolean().default(false),
  hr: vital(0, 300), spo2: vital(0, 100), rr: vital(0, 80), sbp: vital(0, 300), dbp: vital(0, 250), temp: vital(25, 45),
})).min(1).max(100) })
export const monitorBody = z.object({ oxygen: z.boolean().default(false), scale2: z.boolean().default(false) })
export const seenBody = z.object({ done: z.string().trim().max(200).default('') })

type Following = { oxygen: boolean; scale2: boolean; watcher: Watcher; recent: Reading[]; last: Judged | null; alarms: number; minute: Reading[] }
const following = new Map<number, Following>()

async function follow(monitorId: number): Promise<Following> {
  const known = following.get(monitorId)
  if (known) return known
  const { rows: [m] } = await pool.query(`SELECT m.oxygen, m.scale2 FROM monitors m JOIN stays s ON s.id = m.stay_id WHERE m.id = $1 AND m.stopped_at IS NULL AND s.status = 'in'`, [monitorId])
  if (!m) throw new HttpError(404, 'That monitor isn’t on a patient.')
  // After a restart nobody knows how an old alert went on, so it ends here and is raised again if it's still true.
  await pool.query('UPDATE monitor_alerts SET ended_at = now() WHERE monitor_id = $1 AND ended_at IS NULL', [monitorId])
  const f = { ...m, watcher: new Watcher(model), recent: [], last: null, alarms: 0, minute: [] }
  following.set(monitorId, f)
  return f
}
export const forget = (monitorId: number) => { following.delete(monitorId) }

const seconds = (at: number) => new Date(at * 1000)
const mean = (list: Reading[], v: Vital) => { const known = list.map((r) => r[v]).filter((x) => x !== null); return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null }

/** Takes one reading. Returns whether an alert changed. */
export async function take(monitorId: number, r: Omit<Reading, 'oxygen' | 'scale2'>): Promise<boolean> {
  const f = await follow(monitorId), reading = { ...r, oxygen: f.oxygen, scale2: f.scale2 }
  const judged = f.watcher.read(reading)
  if (!judged) return false // late, or sent twice
  f.last = judged
  f.alarms += judged.plainAlarms
  f.recent.push(reading)
  if (f.recent.length > KEEP) f.recent.shift()
  const minute = Math.floor(r.at / 60)
  if (f.minute.length && Math.floor(f.minute[0].at / 60) !== minute) {
    const full = f.minute, alarms = f.alarms
    f.minute = []; f.alarms = 0
    await pool.query(
      `WITH m AS (INSERT INTO monitor_minutes VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT DO NOTHING) UPDATE monitors SET plain_alarms = plain_alarms + $11 WHERE id = $1`,
      [monitorId, seconds(Math.floor(full[0].at / 60) * 60), ...VITALS.map((v) => mean(full, v)), judged.score.total, judged.risk, alarms])
  }
  f.minute.push(reading)
  for (const c of judged.changes) {
    if (c.status === 'raised') await pool.query(
      `INSERT INTO monitor_alerts (monitor_id, category, severity, reasons, score, risk, began_at, raised_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING`,
      [monitorId, c.category, c.severity, c.reasons, c.score, c.risk, seconds(c.onset), seconds(c.at)])
    // Someone may have looked when it was milder, so it asks again.
    else if (c.status === 'escalated') await pool.query(
      `UPDATE monitor_alerts SET severity = $3, reasons = $4, score = $5, risk = $6, worse_at = $7, seen_by = NULL, seen_at = NULL WHERE monitor_id = $1 AND category = $2 AND ended_at IS NULL`,
      [monitorId, c.category, c.severity, c.reasons, c.score, c.risk, seconds(c.at)])
    else await pool.query('UPDATE monitor_alerts SET ended_at = $3 WHERE monitor_id = $1 AND category = $2 AND ended_at IS NULL', [monitorId, c.category, seconds(c.at)])
  }
  return judged.changes.length > 0
}
export const tellMonitors = () => broadcast({ queueIds: [MONITORS] })

/** Only the hospital's monitor gateway knows this key. */
export function assertGateway(key: string | undefined) {
  const ours = Buffer.from(config.monitorKey), theirs = Buffer.from(key ?? '')
  if (!config.monitorKey) throw new HttpError(404, 'Monitors aren’t connected at this hospital.')
  if (ours.length !== theirs.length || !timingSafeEqual(ours, theirs)) throw new HttpError(401, 'That key isn’t right.')
}
export async function takeAll(readings: z.infer<typeof readingsBody>['readings']) {
  const missing: number[] = []
  for (const { monitor, at, ...r } of readings) {
    const when = at ? Date.parse(at) : Date.now()
    // A clock far ahead would make every later reading look old.
    if (when > Date.now() + 60_000) throw new HttpError(400, 'A reading is dated in the future. Check the monitor’s clock.')
    try { await take(monitor, { ...r, at: when / 1000 }) } catch (e) { if (e instanceof HttpError) missing.push(monitor); else throw e }
  }
  await tellMonitors()
  return { taken: readings.length - missing.length, missing: [...new Set(missing)] }
}

// ---- For the staff ----
export async function start(user: User, stayId: number, m: z.infer<typeof monitorBody>) {
  await assertWardStaff(user)
  const { rows: [s] } = await pool.query('SELECT status FROM stays WHERE id = $1', [stayId])
  if (s?.status !== 'in') throw new HttpError(409, 'Give the patient a bed first.')
  const { rows: [made] } = await pool.query('INSERT INTO monitors (stay_id, oxygen, scale2, by_id) VALUES ($1, $2, $3, $4) RETURNING id', [stayId, m.oxygen, m.scale2, user.id])
  return made.id as number
}
export async function stop(user: User, stayId: number) {
  await assertWardStaff(user)
  const { rows: [m] } = await pool.query('UPDATE monitors SET stopped_at = now() WHERE stay_id = $1 AND stopped_at IS NULL RETURNING id', [stayId])
  if (!m) throw new HttpError(409, 'There’s no monitor on this patient.')
  forget(m.id)
  await pool.query('UPDATE monitor_alerts SET ended_at = now() WHERE monitor_id = $1 AND ended_at IS NULL', [m.id])
}
const ALERT = `a.id, a.category, a.severity, a.reasons, a.score, a.risk, a.began_at AS "beganAt", a.raised_at AS "raisedAt", a.worse_at AS "worseAt", a.ended_at AS "endedAt",
  a.seen_at AS "seenAt", a.done, (SELECT name FROM users WHERE id = a.seen_by) AS "seenBy"`
const PATIENT = `m.id, m.stay_id AS "stayId", m.oxygen, m.scale2, m.started_at AS "startedAt", m.plain_alarms AS "plainAlarms", f.name, ${NUMBER} AS number, s.reason, w.id AS "wardId", w.name AS ward, b.name AS bed, s.doctor_id AS "doctorId"`
const FROM = `monitors m JOIN stays s ON s.id = m.stay_id AND s.status = 'in' JOIN patient_files f ON f.id = s.file_id JOIN bed_uses u ON u.stay_id = s.id AND u.to_at IS NULL JOIN beds b ON b.id = u.bed_id JOIN wards w ON w.id = b.ward_id`
const now = (monitorId: number) => {
  const f = following.get(monitorId), r = f?.recent.at(-1)
  return { now: r ? { ...Object.fromEntries(VITALS.map((v) => [v, r[v]])), at: seconds(r.at).toISOString(), confused: r.confused } : null, score: f?.last?.score.total ?? null, parts: f?.last?.score.parts ?? {}, risk: f?.last?.risk ?? null, loose: f?.last?.loose ?? [] }
}

export async function board(user: User) {
  await assertWardStaff(user)
  const [{ rows }, { rows: alerts }, { rows: [day] }] = await Promise.all([
    pool.query(`SELECT ${PATIENT} FROM ${FROM} WHERE m.stopped_at IS NULL ORDER BY w.id, b.id`),
    pool.query(`SELECT ${ALERT}, a.monitor_id AS "monitorId" FROM monitor_alerts a JOIN monitors m ON m.id = a.monitor_id AND m.stopped_at IS NULL WHERE a.ended_at IS NULL ORDER BY a.seen_at IS NOT NULL, a.severity DESC, a.raised_at`),
    pool.query(`SELECT count(*)::int AS alerts, count(*) FILTER (WHERE seen_at IS NOT NULL)::int AS seen, round(extract(epoch FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY seen_at - coalesce(worse_at, raised_at))) / 60)::int AS "minutesToSeen" FROM monitor_alerts WHERE raised_at > now() - interval '24 hours'`),
  ])
  return {
    day, modelOn: !!model,
    patients: rows.map(({ doctorId, ...p }) => {
      const recent = following.get(p.id)?.recent ?? [], step = Math.max(1, Math.floor(recent.length / 60))
      return { ...p, mine: doctorId === user.id, ...now(p.id), trace: recent.filter((_, i) => (recent.length - 1 - i) % step === 0).map((r) => [r.hr, r.spo2]), alerts: alerts.filter((a) => a.monitorId === p.id) }
    }),
  }
}
export async function read(user: User, monitorId: number) {
  await assertWardStaff(user)
  const { rows: [p] } = await pool.query(`SELECT ${PATIENT}, m.stopped_at AS "stoppedAt" FROM ${FROM} WHERE m.id = $1`, [monitorId])
  if (!p) throw new HttpError(404, 'That monitor isn’t on a patient.')
  const { doctorId, ...rest } = p, f = following.get(monitorId)
  const [{ rows: minutes }, { rows: alerts }] = await Promise.all([
    pool.query(`SELECT at, hr, spo2, rr, sbp, dbp, temp, score, risk FROM monitor_minutes WHERE monitor_id = $1 AND at > now() - interval '12 hours' ORDER BY at`, [monitorId]),
    pool.query(`SELECT ${ALERT} FROM monitor_alerts a WHERE a.monitor_id = $1 ORDER BY a.raised_at DESC LIMIT 40`, [monitorId]),
  ])
  return { ...rest, mine: doctorId === user.id, ...now(monitorId), usual: f?.last?.usual ?? {}, recent: (f?.recent ?? []).map((r) => [r.at, ...VITALS.map((v) => r[v])]), minutes, alerts }
}
export async function onStay(user: User, stayId: number) {
  await assertWardStaff(user)
  const { rows: [m] } = await pool.query('SELECT id, oxygen, scale2, started_at AS "startedAt" FROM monitors WHERE stay_id = $1 AND stopped_at IS NULL', [stayId])
  if (!m) return null
  const { rows: alerts } = await pool.query(`SELECT ${ALERT} FROM monitor_alerts a WHERE a.monitor_id = $1 AND a.ended_at IS NULL ORDER BY a.severity DESC`, [m.id])
  return { ...m, ...now(m.id), alerts }
}
/** The first person to look is recorded. A second press changes nothing. */
export async function seen(user: User, alertId: number, done: string) {
  await assertWardStaff(user)
  const { rowCount } = await pool.query('UPDATE monitor_alerts SET seen_by = $2, seen_at = now(), done = $3 WHERE id = $1 AND seen_at IS NULL', [alertId, user.id, done])
  if (rowCount) return
  const { rows: [a] } = await pool.query('SELECT u.name FROM monitor_alerts a LEFT JOIN users u ON u.id = a.seen_by WHERE a.id = $1', [alertId])
  if (!a) throw new HttpError(404, 'That alert doesn’t exist.')
  throw new HttpError(409, `${a.name} has already seen this.`)
}
export const tidyMonitors = () => pool.query(`DELETE FROM monitor_minutes WHERE at < now() - interval '3 days'`)
