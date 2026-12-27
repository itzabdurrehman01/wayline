// Finds who a message is for, writes it in their language, and sends it to
// their app and, if they asked, by text.
import { emailBooking } from './calendar.ts'
import { config } from './config.ts'
import { pool } from './db.ts'
import { TEXTED, wordsFor, type Facts, type Kind, type Language } from './messages.ts'
import { notify } from './realtime.ts'
import { sendText } from './texts.ts'
import { urduNames } from './wording.ts'

type Reader = { patientId: number | null; phone: string | null; texts: boolean; language: Language }

async function localise(to: Reader, facts: Facts) {
  const f = { ...facts, app: !!to.patientId }
  if (to.language === 'ur') {
    const names = await urduNames()
    for (const k of ['queue', 'room'] as const) if (f[k]) f[k] = names[f[k]!] ?? f[k]
  }
  return f
}

async function deliver(to: Reader, kind: Kind, facts: Facts, text = true) {
  const f = await localise(to, facts)
  const [title, body] = wordsFor(kind, to.language, f)
  const byText = text && to.texts && to.phone && TEXTED.has(kind)
  await Promise.all([
    to.patientId && notify(to.patientId, title, body, kind),
    // Curly quotes would more than halve how much fits in one English text.
    byText && sendText(to.phone!, kind, (to.language === 'ur' ? `${title}۔ ${body}` : `${title}. ${body}`).replaceAll('’', "'")),
  ])
}

export async function tellTicket(ticketId: number, kind: Kind, extra: Facts = {}) {
  const { rows: [t] } = await pool.query(
    `SELECT t.patient_id AS "patientId", CASE WHEN v.texts THEN coalesce(v.phone, u.phone) ELSE u.phone END AS phone, v.texts OR coalesce(u.texts, false) AS texts, coalesce(u.language, v.language) AS language,
            m.name AS person, q.prefix || '-' || lpad(t.number::text, greatest(3, length(t.number::text)), '0') AS token, q.name AS queue, c.name AS room, v.code, t.by_video AS video, t.joined_at > now() - interval '1 minute' AS new
     FROM tickets t JOIN visits v ON v.id = t.visit_id JOIN queues q ON q.id = t.queue_id
     LEFT JOIN counters c ON c.id = t.counter_id LEFT JOIN members m ON m.id = t.member_id LEFT JOIN users u ON u.id = t.patient_id WHERE t.id = $1`, [ticketId])
  // Whoever has just joined a short line hears it once, not twice in a second.
  if (t) await deliver(t, kind, { person: t.person, token: t.token, queue: t.queue, room: t.room, video: t.video, link: `${config.publicUrl}/track/${t.code}`, ...extra }, !(kind === 'near' && t.new))
}

/** `self` is when they did it themselves in the app: they've seen it, so it's only emailed, with a calendar file. */
export async function tellBooking(bookingId: number, kind: Kind, self = false) {
  const { rows: [a] } = await pool.query(
    `SELECT a.patient_id AS "patientId", CASE WHEN a.texts THEN coalesce(a.phone, u.phone) ELSE u.phone END AS phone, a.texts OR coalesce(u.texts, false) AS texts, coalesce(u.language, a.language) AS language,
            m.name AS person, q.name AS queue, a.day, to_char(a.at, 'HH24:MI') AS time, a.by_video AS video, u.email
     FROM appointments a JOIN queues q ON q.id = a.queue_id LEFT JOIN members m ON m.id = a.member_id LEFT JOIN users u ON u.id = a.patient_id WHERE a.id = $1`, [bookingId])
  if (!a) return
  await Promise.all([!self && deliver(a, kind, a), a.email && emailBooking(bookingId, a.email, kind, a.language, await localise(a, a))])
}

/** News for someone with an account that isn't about one place in line. */
export async function tellUser(userId: number, kind: Kind, facts: Facts) {
  const { rows: [u] } = await pool.query('SELECT id AS "patientId", phone, texts, language FROM users WHERE id = $1', [userId])
  if (u) await deliver(u, kind, facts)
}

/** Everyone waiting in a queue who can be reached. */
export async function tellWaiting(queueId: number, kind: Kind, extra: Facts = {}) {
  const { rows } = await pool.query(
    `SELECT t.id FROM tickets t JOIN visits v ON v.id = t.visit_id WHERE t.queue_id = $1 AND t.day = current_date AND t.status = 'waiting' AND (t.patient_id IS NOT NULL OR v.texts)`, [queueId])
  for (const r of rows) await tellTicket(r.id, kind, extra)
}
