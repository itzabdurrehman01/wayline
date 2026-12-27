// Ambulance calls, taken by phone at the hospital. Someone who arrives joins the
// emergency queue by themselves, and a nurse still decides how urgent they are.
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { User } from './auth.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'
import { hospitalInfo } from './hospital.ts'
import { addWalkIn, type Change } from './queue.ts'
import { fullNumber } from './texts.ts'
import { id } from './validate.ts'

export const callBody = z.object({ place: z.string().trim().min(3, 'Enter where they are.').max(160), problem: z.string().trim().min(3, 'Say what happened.').max(300), phone: z.string().trim().max(30).default(''), patient: z.string().trim().max(80).default(''), urgent: z.boolean().default(false) })
export const stepBody = z.discriminatedUnion('to', [
  z.object({ to: z.literal('sent'), ambulanceId: id }), z.object({ to: z.literal('there') }),
  z.object({ to: z.literal('coming'), minutes: z.number().int().min(1, 'Enter the minutes until they arrive.').max(240), condition: z.string().trim().max(300).default('') }),
  z.object({ to: z.literal('arrived') }), z.object({ to: z.literal('cancelled') }),
])
export const ambulanceBody = z.object({ name: z.string().trim().min(2, 'Enter a name.').max(40) })
const BEFORE: Record<z.infer<typeof stepBody>['to'], string[]> = { sent: ['asked'], there: ['sent'], coming: ['there', 'coming'], arrived: ['there', 'coming'], cancelled: ['asked', 'sent', 'there'] }

const CALL = `SELECT c.id, c.place, c.problem, c.phone, c.patient, c.urgent, c.status, c.at, c.due_at AS "dueAt", c.condition, c.by_id IS NULL AS online, c.latitude::float8 AS latitude, c.longitude::float8 AS longitude, a.name AS ambulance, c.ambulance_id AS "ambulanceId", (SELECT max(at) FROM ambulance_steps s WHERE s.call_id = c.id) AS "since" FROM ambulance_calls c LEFT JOIN ambulances a ON a.id = c.ambulance_id`
export async function readCalls() {
  const { rows: calls } = await pool.query(`${CALL} WHERE c.status NOT IN ('arrived', 'cancelled') ORDER BY c.status <> 'asked', c.urgent DESC, c.id`)
  const { rows: ended } = await pool.query(`${CALL} WHERE c.status IN ('arrived', 'cancelled') AND c.at > now() - interval '24 hours' ORDER BY c.id DESC LIMIT 15`)
  const { rows: ambulances } = await pool.query(`SELECT a.id, a.name, EXISTS (SELECT 1 FROM ambulance_calls c WHERE c.ambulance_id = a.id AND c.status IN ('sent', 'there', 'coming')) AS out FROM ambulances a WHERE a.archived_at IS NULL ORDER BY a.id`)
  return { calls, ended, ambulances }
}
/** For the emergency department: who is being brought in. */
export const onTheWay = async () => (await pool.query(`SELECT x.id, x.patient, x.problem, x.condition, x.urgent, x.status, x."dueAt", x.ambulance FROM (${CALL}) x WHERE x.status IN ('there', 'coming') ORDER BY x."dueAt" NULLS LAST, x.id`)).rows

export const takeCall = (user: User, c: z.infer<typeof callBody>) => tx(async (db) => {
  const { rows: [made] } = await db.query('INSERT INTO ambulance_calls (place, problem, phone, patient, urgent, by_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [c.place, c.problem, c.phone, c.patient, c.urgent, user.id])
  await db.query(`INSERT INTO ambulance_steps (call_id, status, by_id) VALUES ($1, 'asked', $2)`, [made.id, user.id])
})

// ---- From the website, without a login ----
const LIST_FULL = 12 // requests nobody has answered yet. More than that is mischief or a disaster, and both need the phone.
export const publicCallBody = callBody.extend({
  phone: z.string().trim().min(7, 'Enter a phone number the crew can call.').max(30),
  at: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).nullable().default(null),
})
const hash = (code: string) => createHash('sha256').update(code).digest('hex')
/** Gives back the secret that follows this request. Only its hash is kept. */
export async function askOnline(c: z.infer<typeof publicCallBody>): Promise<{ code: string }> {
  const { ambulancePage, emergency } = await hospitalInfo(), phoneInstead = emergency ? `Call ${emergency} now.` : 'Call the emergency number now.'
  if (!ambulancePage) throw new HttpError(409, `This hospital doesn’t take ambulance requests online. ${phoneInstead}`)
  const phone = fullNumber(c.phone) ?? c.phone
  if (phone.replace(/\D/g, '').length < 7) throw new HttpError(400, 'Enter a phone number the crew can call.')
  const code = randomBytes(18).toString('base64url')
  await tx(async (db) => {
    await db.query('LOCK TABLE ambulance_calls IN SHARE ROW EXCLUSIVE MODE') // two taps must not make two requests
    await db.query(`UPDATE ambulance_calls SET latitude = NULL, longitude = NULL WHERE latitude IS NOT NULL AND at < now() - interval '7 days'`) // nobody needs an old location
    if ((await db.query(`SELECT 1 FROM ambulance_calls WHERE phone = $1 AND by_id IS NULL AND status NOT IN ('arrived', 'cancelled')`, [phone])).rowCount) throw new HttpError(409, `We already have a request from this number. ${phoneInstead}`)
    if ((await db.query(`SELECT count(*)::int AS n FROM ambulance_calls WHERE by_id IS NULL AND status = 'asked'`)).rows[0].n >= LIST_FULL) throw new HttpError(503, `Too many requests are waiting. ${phoneInstead}`)
    const { rows: [made] } = await db.query('INSERT INTO ambulance_calls (place, problem, phone, patient, urgent, code_hash, latitude, longitude) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id', [c.place, c.problem, phone, c.patient, c.urgent, hash(code), c.at?.latitude ?? null, c.at?.longitude ?? null])
    await db.query(`INSERT INTO ambulance_steps (call_id, status) VALUES ($1, 'asked')`, [made.id])
  })
  return { code }
}
/** What the caller may see: how far it is, never what they wrote, in case the link is passed on. */
export async function followCall(code: string) {
  const { rows: [c] } = await pool.query(
    `SELECT c.id, c.status, c.at, c.due_at AS "dueAt", a.name AS ambulance FROM ambulance_calls c LEFT JOIN ambulances a ON a.id = c.ambulance_id WHERE c.code_hash = $1 AND c.at > now() - interval '24 hours'`, [hash(code)])
  if (!c) throw new HttpError(404, 'This request can’t be found. Requests can be followed for 24 hours.')
  const { id: callId, ...shown } = c
  return { ...shown, steps: (await pool.query('SELECT status, max(at) AS at FROM ambulance_steps WHERE call_id = $1 GROUP BY status ORDER BY 2', [callId])).rows }
}
/** The caller can take it back until an ambulance leaves. After that the crew decides. */
export const takeBack = (code: string) => tx(async (db) => {
  const { rows: [c] } = await db.query('SELECT id, status FROM ambulance_calls WHERE code_hash = $1 FOR UPDATE', [hash(code)])
  if (!c) throw new HttpError(404, 'This request can’t be found.')
  if (c.status !== 'asked') throw new HttpError(409, 'The ambulance has already left. Call the hospital to change this.')
  await db.query(`UPDATE ambulance_calls SET status = 'cancelled' WHERE id = $1`, [c.id])
  await db.query(`INSERT INTO ambulance_steps (call_id, status) VALUES ($1, 'cancelled')`, [c.id])
})
export async function moveCall(user: User, callId: number, s: z.infer<typeof stepBody>): Promise<Change | null> {
  const call = await tx(async (db) => {
    const { rows: [c] } = await db.query('SELECT * FROM ambulance_calls WHERE id = $1 FOR UPDATE', [callId])
    if (!c) throw new HttpError(404, 'That call doesn’t exist.')
    if (!BEFORE[s.to].includes(c.status)) throw new HttpError(409, 'This call has just changed. The list is now up to date.')
    if (s.to === 'sent') {
      // Locked, so two people can't send the same ambulance to two places.
      const { rows: [a] } = await db.query('SELECT name FROM ambulances WHERE id = $1 AND archived_at IS NULL FOR UPDATE', [s.ambulanceId])
      if (!a) throw new HttpError(404, 'That ambulance is no longer on the list.')
      if ((await db.query(`SELECT 1 FROM ambulance_calls WHERE ambulance_id = $1 AND status IN ('sent', 'there', 'coming')`, [s.ambulanceId])).rowCount) throw new HttpError(409, `${a.name} is already out.`)
      await db.query('UPDATE ambulance_calls SET ambulance_id = $2 WHERE id = $1', [callId, s.ambulanceId])
    }
    if (s.to === 'coming') await db.query('UPDATE ambulance_calls SET due_at = now() + make_interval(mins => $2), condition = $3 WHERE id = $1', [callId, s.minutes, s.condition])
    await db.query('UPDATE ambulance_calls SET status = $2 WHERE id = $1', [callId, s.to])
    await db.query('INSERT INTO ambulance_steps (call_id, status, by_id) VALUES ($1, $2, $3)', [callId, s.to, user.id])
    return c
  })
  if (s.to !== 'arrived') return null
  const { rows: [q] } = await pool.query('SELECT q.id FROM queues q JOIN departments d ON d.id = q.department_id WHERE d.emergency AND q.archived_at IS NULL ORDER BY q.id LIMIT 1')
  if (!q) return null
  try {
    const change = await addWalkIn(user, q.id, { name: call.patient.length > 1 ? call.patient : 'Name not known' })
    await pool.query('UPDATE ambulance_calls SET ticket_id = $2 WHERE id = $1', [callId, change.ticketId])
    return change
  } catch (e) {
    // Without a place in the queue they'd be forgotten, so the call stays open.
    await pool.query('UPDATE ambulance_calls SET status = $2 WHERE id = $1', [callId, call.status])
    throw e
  }
}
export const saveAmbulance = (a: z.infer<typeof ambulanceBody>) => pool.query('INSERT INTO ambulances (name) VALUES ($1)', [a.name])
export async function removeAmbulance(ambulanceId: number) {
  if ((await pool.query(`SELECT 1 FROM ambulance_calls WHERE ambulance_id = $1 AND status IN ('sent', 'there', 'coming')`, [ambulanceId])).rowCount) throw new HttpError(409, 'This ambulance is out on a call.')
  await pool.query('UPDATE ambulances SET archived_at = now() WHERE id = $1', [ambulanceId])
}
