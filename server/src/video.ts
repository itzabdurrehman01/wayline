// Visits by video. Sound and picture go straight between the two browsers, encrypted, and never pass through or
// stay on this server. It only introduces the two, after checking that each belongs in this visit.
import { createHmac } from 'node:crypto'
import type { Server, Socket } from 'socket.io'
import { assertQueueAccess, userFromToken, type User } from './auth.ts'
import { config } from './config.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'

type Side = 'patient' | 'doctor'
/** Only the patient whose turn it is, and the staff of that queue, while the visit lasts. */
export async function sideOf(user: User, ticketId: number): Promise<Side> {
  const { rows: [t] } = await pool.query(`SELECT queue_id, patient_id FROM tickets WHERE id = $1 AND by_video AND day = current_date AND status IN ('called', 'serving')`, [ticketId])
  if (t && user.role === 'patient' && t.patient_id === user.id) return 'patient'
  if (!t || user.role !== 'staff') throw new HttpError(404, 'This video visit isn’t open.')
  await assertQueueAccess(user, t.queue_id)
  return 'doctor'
}

/** How two browsers find each other. A relay is needed on some mobile networks, and its password works for a few hours only. */
export function ways(user: User) {
  const { stun, turn } = config.video
  const until = `${Math.floor(Date.now() / 1000) + 4 * 3600}:${user.id}`
  return [...(stun ? [{ urls: stun }] : []), ...(turn ? [{ urls: turn.urls, username: until, credential: createHmac('sha1', turn.secret).update(until).digest('base64') }] : [])]
}

const MOST = 64_000 // characters in one introduction
export function introduce(io: Server, socket: Socket) {
  const room = (id: number) => `video:${id}`
  let here: { ticketId: number; side: Side } | null = null
  const others = () => io.in(room(here!.ticketId)).fetchSockets()
  const leave = () => { if (here) { socket.to(room(here.ticketId)).emit('video:left'); void socket.leave(room(here.ticketId)); here = null } }
  socket.on('video:join', async (ticketId: unknown, answer: unknown) => {
    if (typeof answer !== 'function') return
    try {
      const token = socket.handshake.auth?.token, user = typeof token === 'string' ? await userFromToken(token) : null
      if (!user || !Number.isInteger(ticketId)) throw new HttpError(401, 'Log in again to join.')
      const side = await sideOf(user, ticketId as number)
      leave()
      here = { ticketId: ticketId as number, side }
      // One window for each side: the newest wins, so a phone can take over from a computer.
      for (const s of await others()) if (s.data.side === side && s.id !== socket.id) { s.emit('video:elsewhere'); s.leave(room(here.ticketId)) }
      socket.data.side = side
      await socket.join(room(here.ticketId))
      socket.to(room(here.ticketId)).emit('video:here')
      answer({ side, ways: ways(user), relayOnly: config.video.relayOnly && !!config.video.turn, other: (await others()).some((s) => s.id !== socket.id) })
    } catch (e) { answer({ error: e instanceof HttpError ? e.message : 'The video visit couldn’t open. Try again.' }) }
  })
  socket.on('video:signal', (data: unknown) => {
    if (!here || !socket.rooms.has(room(here.ticketId)) || JSON.stringify(data ?? null).length > MOST) return
    socket.to(room(here.ticketId)).emit('video:signal', data)
  })
  socket.on('video:leave', leave)
  socket.on('disconnect', () => { if (here) io.to(room(here.ticketId)).emit('video:left') })
}
