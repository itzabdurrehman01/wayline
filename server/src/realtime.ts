import type { Server as HttpServer } from 'node:http'
import { Server } from 'socket.io'
import { queuesDue, takeReminders } from './appointments.ts'
import { takeDoseReminders } from './between.ts'
import { userFromToken } from './auth.ts'
import { alertBrowsers } from './browser-alerts.ts'
import { settleOpen } from './checkout.ts'
import { config } from './config.ts'
import { pool } from './db.ts'
import { pulse, report } from './problems.ts'
import { takeNearlyUp, type Change } from './queue.ts'
import { takeVaccineReminders } from './family.ts'
import { tellBooking, tellTicket, tellUser } from './tell.ts'
import { touched } from './records.ts'
import { introduce } from './video.ts'

let io: Server | undefined

// Sockets only say "queue 3 changed". Screens then fetch what they're allowed
// to see, so nothing private is broadcast and a reconnect always catches up.
export function startRealtime(server: HttpServer) {
  io = new Server(server, { cors: { origin: config.webOrigins } })
  pulse.open = () => io?.engine.clientsCount ?? 0
  io.on('connection', async (socket) => {
    introduce(io!, socket)
    socket.on('watch', (queueIds: unknown) => {
      if (!Array.isArray(queueIds)) return
      for (const id of queueIds.slice(0, 50)) if (Number.isInteger(id)) socket.join(`queue:${id}`)
    })
    const token = socket.handshake.auth?.token
    const user = typeof token === 'string' ? await userFromToken(token).catch(() => null) : null
    if (user) socket.join(`user:${user.id}`)
    socket.emit('ready')
  })
  return io
}

/** Tells one patient's app to fetch its visit and appointments again. */
export const refreshPatient = (userId: number | null) => { if (userId) io?.to(`user:${userId}`).emit('visit:changed') }

/** Whether anyone has a page open. */
export const watching = () => (io?.engine.clientsCount ?? 0) > 0

/** Drops a user's live connections after a password change or removal. */
export const disconnectUser = (userId: number) => { io?.in(`user:${userId}`).disconnectSockets(true) }

export async function notify(userId: number, title: string, body: string, about = '') {
  io?.to(`user:${userId}`).emit('notify', { title, body, about })
  void alertBrowsers(userId, { title, body, about }).catch((e) => report('background', e, 'Browser alerts'))
  const { rows } = await pool.query('SELECT token FROM push_tokens WHERE user_id = $1', [userId])
  if (!rows.length) return
  const res = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(rows.map((r) => ({ to: r.token, title, body, sound: 'default', priority: 'high', channelId: 'queue' }))),
    signal: AbortSignal.timeout(10_000),
  })
  const { data = [] } = await res.json() as { data?: { details?: { error?: string } }[] }
  const gone = rows.filter((_, i) => data[i]?.details?.error === 'DeviceNotRegistered').map((r) => r.token)
  if (gone.length) await pool.query('DELETE FROM push_tokens WHERE token = ANY($1)', [gone])
}

// When a hundred people join at once, their phones need one refresh, not a hundred. The first
// change goes out at once. Any others in the next moment go out together at its end.
const CALM = 500
const calming = new Map<number, boolean>() // queue, to whether something changed meanwhile
export async function broadcast({ queueIds }: Change) {
  await refresh(queueIds)
  for (const id of queueIds) await tellNearlyUp(id)
}
// Being nearly up is news, so it never waits for the calm. In a rush, changes made during one check share the next.
const checking = new Map<number, boolean>() // queue, to whether something changed meanwhile
async function tellNearlyUp(id: number) {
  if (checking.has(id)) { checking.set(id, true); return }
  try {
    do {
      checking.set(id, false)
      for (const ticketId of await takeNearlyUp(id)) background(tellTicket(ticketId, 'near'))
    } while (checking.get(id))
  } finally { checking.delete(id) }
}
async function refresh(queueIds: number[]) {
  const now = [...new Set(queueIds)].filter((id) => {
    if (calming.has(id)) { calming.set(id, true); return false }
    calming.set(id, false)
    setTimeout(() => {
      const again = calming.get(id)
      calming.delete(id)
      if (again) background(refresh([id]))
    }, CALM).unref()
    return true
  })
  if (now.length) await tell(now)
}
async function tell(queueIds: number[]) {
  for (const id of queueIds) io?.to(`queue:${id}`).emit('queue:changed', { queueId: id })
  const { rows } = await pool.query(
    `SELECT DISTINCT patient_id FROM tickets WHERE queue_id = ANY($1) AND day = current_date AND patient_id IS NOT NULL
     AND (status IN ('waiting', 'called', 'serving', 'skipped') OR finished_at > now() - interval '1 minute')`, [queueIds])
  for (const r of rows) io?.to(`user:${r.patient_id}`).emit('visit:changed')
}

// A slow phone network must not hold up the staff member's click.
export const background = (work: Promise<unknown>) => { work.catch((err) => report('background', err)) }

/** Tells every screen about a change, and the patient if they're being called. */
export async function announce(change: Change, action?: string) {
  await broadcast(change)
  if ((action === 'called' || action === 'recall') && change.ticketId) background(tellTicket(change.ticketId, 'called'))
}

/** Moves booked patients up when their time comes, and sends reminders. */
export function startClock() {
  let last = Date.now(), looked = 0, settled = 0
  const daytime = async () => (await pool.query(`SELECT date_part('hour', now()) BETWEEN 9 AND 18 AS yes`)).rows[0].yes as boolean
  return setInterval(async () => {
    // The demo's database may sleep while nobody is looking.
    if (config.demo && !watching()) return
    const seconds = (Date.now() - last) / 1000 + 2
    last = Date.now()
    try {
      const due = await queuesDue(seconds)
      if (due.length) await broadcast({ queueIds: due })
      for (const bookingId of await takeReminders()) background(tellBooking(bookingId, 'reminder'))
      for (const { owner, ...facts } of await takeDoseReminders()) background(tellUser(owner, 'doses', facts))
      // Families hear about vaccinations in the daytime, not at two in the morning.
      if (!config.demo && Date.now() - looked > 60 * 60_000 && await daytime()) {
        looked = Date.now()
        for (const { owner, ...facts } of await takeVaccineReminders()) background(tellUser(owner, 'vaccine', facts))
      }
      if (Date.now() - settled > 60_000) { settled = Date.now(); for (const visit of await settleOpen()) { const { queueIds, owner } = await touched({ visit }); await broadcast({ queueIds }); refreshPatient(owner) } }
      pulse.clock = new Date()
    } catch (e) { report('background', e, 'Clock') }
  }, 30_000)
}
