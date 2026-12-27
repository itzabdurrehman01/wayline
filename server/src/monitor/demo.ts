// Demo only. Puts a simulated monitor on most ward patients, and moves time while someone is watching.
import type { User } from '../auth.ts'
import { config } from '../config.ts'
import { pool } from '../db.ts'
import { broadcast, watching } from '../realtime.ts'
import { forget, MONITORS, take, tidyMonitors } from './monitors.ts'
import { SimulatedPatient } from './simulate.ts'

const EVERY = 5, BEFORE = 20 * 60
const bodies = new Map<number, { patient: SimulatedPatient; at: number }>()
let ticks = 0

export async function monitorStep(actor: User) {
  // Everyone needs their first twenty minutes only once, so new monitors arrive one at a time.
  await pool.query(
    `INSERT INTO monitors (stay_id, oxygen, scale2, by_id) SELECT s.id, s.reason ~* 'oxygen|lung', s.reason ~* 'lung', coalesce((SELECT id FROM users WHERE email = 'nurse@demo.test'), $1) FROM stays s
     WHERE s.status = 'in' AND NOT EXISTS (SELECT 1 FROM monitors m WHERE m.stay_id = s.id) ON CONFLICT DO NOTHING`, [actor.id])
  // Alerts nobody opened in fifteen minutes are answered, so a visitor finds a tidy list with something new in it.
  await pool.query(`UPDATE monitor_alerts SET seen_by = $1, seen_at = now(), done = 'Checked at the bedside' WHERE seen_at IS NULL AND coalesce(worse_at, raised_at) < now() - interval '15 minutes'`, [actor.id])
  const { rows } = await pool.query(`SELECT m.id, m.oxygen, m.scale2 FROM monitors m JOIN stays s ON s.id = m.stay_id AND s.status = 'in' WHERE m.stopped_at IS NULL ORDER BY m.id`)
  const now = Math.floor(Date.now() / 1000)
  for (const [i, m] of rows.entries()) {
    let body = bodies.get(m.id)
    if (!body || now - body.at > 60) { // new here, or nobody was watching for a while
      forget(m.id)
      bodies.set(m.id, body = { patient: new SimulatedPatient(m), at: now - BEFORE })
      if (i % 4 === 1) body.patient.fallIll(now - 9 * 60) // so there's always someone who needs a look
    }
    while (body.at + EVERY <= now) { body.at += EVERY; await take(m.id, body.patient.read(body.at, EVERY)) }
  }
  for (const known of bodies.keys()) if (!rows.some((m) => m.id === known)) { bodies.delete(known); forget(known) }
  if (rows.length) await broadcast({ queueIds: [MONITORS] })
  if (++ticks % 720 === 1) await tidyMonitors()
}
export function startMonitors(actor: User) {
  if (!config.demo) return
  let busy = false
  return setInterval(async () => {
    if (busy || !watching()) return
    busy = true
    try { await monitorStep(actor) } catch (e) { console.error('Monitors:', (e as Error).message) } finally { busy = false }
  }, EVERY * 1000)
}
