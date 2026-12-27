// Sample hospital only. Plays the staff of every queue, so the hospital is alive
// on arrival and a patient who is sent on really is called by the lab.
// It works only while someone has the site open, and leaves a queue alone for
// three minutes after real staff touch it.
import { arrive } from './appointments.ts'
import type { User } from './auth.ts'
import { pool } from './db.ts'
import { addSample, sampleConsultation, sampleDispense, sampleResults } from './demo-care.ts'
import { tidy } from './demo.ts'
import { answerGuests } from './demo-guest.ts'
import { fillHouse, houseStep } from './demo-house.ts'
import { fillWards, triageStep, wardStep } from './demo-wards.ts'
import { pay } from './billing.ts'
import { HOUSE } from './duty.ts'
import { sampleReports, wardOrdersStep } from './demo-scans.ts'
import { HttpError } from './errors.ts'
import { act, callNext } from './queue.ts'
import { announce, broadcast, refreshPatient, watching } from './realtime.ts'

const PLAYED = ['A', 'B', 'C', 'E', 'L', 'P', 'X', 'RA', 'RP'], CLINICS = ['A', 'B', 'C', 'E', 'RA']
const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)]

export async function autopilotUser(): Promise<User> {
  // Not active, so nobody can ever log in as it.
  await pool.query(
    `INSERT INTO users (name, email, password_hash, role, active) VALUES ('Autopilot', 'autopilot@demo.invalid', 'none', 'staff', false) ON CONFLICT (email) DO NOTHING`)
  const { rows: [user] } = await pool.query(`SELECT id, name, email, phone, role FROM users WHERE email = 'autopilot@demo.invalid'`)
  return { ...user, portal: 'doctor', can: [], mustSetUp: false }
}

/** One round: at most two moves, so visitors can follow what happens. */
export async function step(actor: User) {
  const { rows: rooms } = await pool.query(
    `SELECT q.id AS "queueId", q.prefix, c.id AS "roomId", t.id AS "ticketId", t.status, t.by_video AS video,
            extract(epoch FROM now() - coalesce(t.started_at, t.called_at))::int AS seconds,
            (SELECT count(*)::int FROM tickets w WHERE w.queue_id = q.id AND w.day = current_date AND w.status = 'waiting' AND w.checked_in_at IS NOT NULL) AS waiting
     FROM queues q JOIN counters c ON c.queue_id = q.id AND c.archived_at IS NULL
     LEFT JOIN tickets t ON t.counter_id = c.id AND t.day = current_date AND t.status IN ('called', 'serving')
     WHERE q.prefix = ANY($1) AND q.archived_at IS NULL AND q.status = 'open'
       AND NOT EXISTS (SELECT 1 FROM audit_log a JOIN users u ON u.id = a.actor_id WHERE a.queue_id = q.id AND a.at > now() - interval '3 minutes'
                       AND a.actor_id <> $2 AND u.role <> 'patient' AND a.action NOT IN ('referred', 'walk_in'))`, [PLAYED, actor.id])
  const queueId = (prefix: string) => rooms.find((r) => r.prefix === prefix)?.queueId as number | undefined
  const moves: (() => Promise<void>)[] = []
  for (const r of rooms) {
    // A visitor trying a video visit gets five minutes, enough to open the doctor's side in another window.
    if (r.video && r.seconds < 300) continue
    if (r.status === 'called' && r.seconds > 5) moves.push(async () => announce(await act(actor, r.ticketId, 'start')))
    else if (r.status === 'serving' && r.seconds > (CLINICS.includes(r.prefix) ? 22 : 14) + (r.ticketId % 9)) moves.push(async () => {
      // RA and RP are at the second branch, which sends its blood tests to the main hospital on other days.
      const lab = r.prefix === 'RA' ? undefined : queueId('L'), pharmacy = queueId(r.prefix === 'RA' ? 'RP' : 'P'), scan = r.prefix === 'RA' ? undefined : queueId('X')
      const route = !CLINICS.includes(r.prefix) ? undefined : pick([[lab, pharmacy], [lab, pharmacy], [pharmacy], [lab], [scan, pharmacy]]).filter((id) => id !== undefined)
      let advice: string | undefined
      if (route) advice = await sampleConsultation(actor, r.ticketId, r.prefix === 'RA' ? 'A' : r.prefix, lab !== undefined && route.includes(lab), pharmacy !== undefined && route.includes(pharmacy), scan !== undefined && route.includes(scan))
      else if (r.prefix === 'L') await sampleResults(actor, r.ticketId)
      else if (r.prefix === 'X') await sampleReports(actor, r.ticketId)
      else if (r.prefix === 'P' || r.prefix === 'RP') await sampleDispense(actor, r.ticketId)
      await announce(await act(actor, r.ticketId, 'complete', route, advice))
    })
    // Emergency bays empty slowly, so there are always people to assess.
    else if (!r.status && r.waiting && (r.prefix !== 'E' || r.waiting > 3)) moves.push(async () => announce(await callNext(actor, r.queueId, r.roomId), 'called'))
  }
  if (Math.random() < 0.25) moves.push(async () => { if (await wardOrdersStep(actor) || await wardStep(actor)) await broadcast({ queueIds: [0, HOUSE] }) })
  if (Math.random() < 0.5) moves.push(async () => announce(await triageStep(actor)))
  const house = async () => {
    const { changed, arrived } = await houseStep(actor)
    if (arrived) await announce(arrived)
    if (changed) await broadcast({ queueIds: [HOUSE] })
  }
  // A visitor who asked for an ambulance is watching the page, so theirs never waits for a turn.
  if ((await pool.query(`SELECT 1 FROM ambulance_calls WHERE by_id IS NULL AND status NOT IN ('arrived', 'cancelled') LIMIT 1`)).rowCount) await house().catch((e) => { if (!(e instanceof HttpError) && e.code !== '23505') throw e })
  else if (Math.random() < 0.3) moves.push(house)
  if (Math.random() < 0.15) moves.push(async () => {
    const owners = await answerGuests()
    owners.forEach(refreshPatient)
    if (owners.length) await broadcast({ queueIds: [HOUSE] })
  })
  for (const prefix of ['B', 'C', 'E', 'RA']) {
    const queue = rooms.find((r) => r.prefix === prefix)
    if (queue && queue.waiting < 5 && Math.random() < (queue.waiting < 2 ? 0.9 : 0.25)) moves.push(async () => announce(await addSample(actor, queue.queueId)))
  }
  // The first doctor always has a few people waiting.
  const { rows: [mine] } = await pool.query(
    `SELECT q.id FROM queues q WHERE q.prefix = 'A' AND q.archived_at IS NULL AND q.status = 'open'
     AND (SELECT count(*) FROM tickets t WHERE t.queue_id = q.id AND t.day = current_date AND t.status = 'waiting') < 3`)
  if (mine) moves.push(async () => announce(await addSample(actor, mine.id)))
  // Most invented patients pay by card soon after their visit. The rest wait for a real cashier.
  const { rows: [bill] } = await pool.query(
    `SELECT b.id, m.due FROM bills b JOIN bill_totals m ON m.bill_id = b.id JOIN visits v ON v.id = b.visit_id
     WHERE v.patient_id IS NULL AND m.due > 0 AND m.unpriced = 0 AND b.payer_id IS NULL AND (v.day < current_date OR b.id % 4 <> 0)
       AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.visit_id = v.id AND t.day = current_date AND (t.status IN ('waiting', 'called', 'serving', 'skipped') OR t.finished_at > now() - interval '3 minutes')) LIMIT 1`)
  if (bill) moves.push(async () => { await pay(actor, bill.id, { amount: bill.due, method: 'card', key: `autopilot-${bill.id}-${bill.due}` }) })
  // Nobody can walk in to a sample hospital, so whoever joins from home is checked in as if they had.
  const { rows: joined } = await pool.query(
    `SELECT t.id FROM tickets t WHERE t.queue_id = ANY($1) AND t.patient_id IS NOT NULL AND t.day = current_date AND t.status = 'waiting' AND t.checked_in_at IS NULL
     AND t.joined_at < now() - interval '45 seconds' LIMIT 2`, [rooms.map((r) => r.queueId)])
  for (const t of joined) moves.push(async () => announce(await act(actor, t.id, 'check-in')))
  // Sample patients who booked turn up around their time, except at the first
  // doctor, where one would push in front of a real patient.
  const { rows: here } = await pool.query(
    `SELECT a.id FROM appointments a JOIN queues q ON q.id = a.queue_id WHERE q.prefix <> 'A' AND a.status = 'booked' AND a.patient_id IS NULL AND NOT a.by_video AND a.day = current_date AND a.at BETWEEN localtime - interval '14 minutes' AND localtime LIMIT 2`)
  for (const a of here) moves.push(async () => announce(await arrive(actor, a.id)))
  for (const move of moves.sort(() => Math.random() - 0.5).slice(0, 2)) {
    // A visitor may get there first, or the queue may be full. Try again next round.
    await move().catch((e) => { if (!(e instanceof HttpError) && e.code !== '23505') throw e })
  }
}

export async function startAutopilot() {
  const actor = await autopilotUser()
  // Doctors here see a day's patients in minutes, so the usual limits would close them.
  await pool.query(`UPDATE queues SET daily_limit = 9000 WHERE archived_at IS NULL`)
  await fillWards(actor).catch((e) => console.error('Sample wards not filled:', e.message))
  await fillHouse(actor).catch((e) => console.error('Sample stock and rota not filled:', e.message))
  let busy = false, tidied = 0
  return setInterval(async () => {
    if (busy || !watching()) return
    busy = true
    try {
      if (Date.now() - tidied > 10 * 60_000) { tidied = Date.now(); await tidy(actor) }
      await step(actor)
    } catch (e) { console.error('Autopilot:', (e as Error).message) } finally { busy = false }
  }, 3000)
}
