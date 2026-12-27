import type { Server as HttpServer } from 'node:http'
import { Server } from 'socket.io'
import { queuesDue, takeReminders } from './appointments.ts'
import { userFromToken } from './auth.ts'
import { config } from './config.ts'
import { pool } from './db.ts'
import { takeNearlyUp, type Change } from './queue.ts'

let io: Server | undefined

// Sockets only say "queue 3 changed". Screens then fetch what they're allowed
// to see, so nothing private is broadcast and a reconnect always catches up.
export function startRealtime(server: HttpServer) {
  io = new Server(server, { cors: { origin: config.webOrigins } })
  io.on('connection', async (socket) => {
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

export async function notify(userId: number, title: string, body: string) {
  io?.to(`user:${userId}`).emit('notify', { title, body })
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

export async function broadcast({ queueIds }: Change) {
  for (const id of queueIds) io?.to(`queue:${id}`).emit('queue:changed', { queueId: id })
  const { rows } = await pool.query(
    `SELECT DISTINCT patient_id FROM tickets WHERE queue_id = ANY($1) AND day = current_date AND patient_id IS NOT NULL
     AND (status IN ('waiting', 'called', 'serving', 'skipped') OR finished_at > now() - interval '1 minute')`, [queueIds])
  for (const r of rows) io?.to(`user:${r.patient_id}`).emit('visit:changed')
  for (const id of queueIds) for (const t of await takeNearlyUp(id)) {
    background(notify(t.patient_id, t.person ? `Almost ${t.person}’s turn` : 'Almost your turn', `Token ${t.prefix}-${String(t.number).padStart(3, '0')} is nearly up. Please be near the room.`))
  }
}

// A slow phone network must not hold up the staff member's click.
export const background = (work: Promise<unknown>) => { work.catch((err) => console.error('Background task failed:', err.message)) }

/** Tells every screen about a change, and the patient if they're being called. */
export async function announce(change: Change, action?: string) {
  await broadcast(change)
  if ((action === 'called' || action === 'recall') && change.ticketId) {
    const { rows: [t] } = await pool.query(
      `SELECT t.patient_id, q.prefix, t.number, c.name AS room, (SELECT name FROM members m WHERE m.id = t.member_id) AS person FROM tickets t JOIN queues q ON q.id = t.queue_id
       JOIN counters c ON c.id = t.counter_id WHERE t.id = $1`, [change.ticketId])
    if (t?.patient_id) background(notify(t.patient_id, t.person ? `It’s ${t.person}’s turn` : 'It’s your turn', `Token ${t.prefix}-${String(t.number).padStart(3, '0')}, please go to ${t.room}.`))
  }
}

/** Moves booked patients up when their time comes, and sends reminders. */
export function startClock() {
  let last = Date.now()
  return setInterval(async () => {
    // The demo's database may sleep while nobody is looking.
    if (config.demo && !watching()) return
    const seconds = (Date.now() - last) / 1000 + 2
    last = Date.now()
    try {
      const due = await queuesDue(seconds)
      if (due.length) await broadcast({ queueIds: due })
      for (const r of await takeReminders()) background(notify(r.patient_id, `${r.person ? `${r.person}’s` : 'Your'} appointment is at ${r.time}`, `${r.queue} is expecting you. If you’re running late, tell us in the app.`))
    } catch (e) { console.error('Clock:', (e as Error).message) }
  }, 30_000)
}
