// Calendar files for appointments, by email and from the app.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { config } from './config.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'
import { mailer } from './mail.ts'
import { wordsFor, type Facts, type Kind, type Language } from './messages.ts'

const sign = (id: number) => createHmac('sha256', config.jwtSecret).update(`calendar:${id}`).digest('hex').slice(0, 32)
/** Phones open calendar files in another app, which has no login, so the address itself is the key. */
export const calendarPath = (id: number) => `/calendar/${id}/${sign(id)}.ics`

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d+/g, '')
const plain = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n')
/** Lines may be at most 75 bytes, and a letter must never be cut in half. */
function fold(line: string) {
  let out = '', size = 0
  for (const letter of line) {
    const bytes = Buffer.byteLength(letter)
    if (size + bytes > 74) { out += '\r\n '; size = 1 }
    out += letter; size += bytes
  }
  return out
}

async function calendarFile(id: number) {
  const { rows: [a] } = await pool.query(
    `SELECT a.status, (a.day + a.at)::timestamptz AS starts, (a.day + a.at + make_interval(mins => q.slot_minutes))::timestamptz AS ends, q.name AS queue, d.name AS department, d.location, h.name AS hospital, h.address
     FROM appointments a JOIN queues q ON q.id = a.queue_id JOIN departments d ON d.id = q.department_id CROSS JOIN hospital h WHERE a.id = $1`, [id])
  if (!a) throw new HttpError(404, 'That appointment is no longer booked.')
  const gone = a.status === 'cancelled'
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Wayline//Appointments//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    // The same UID with a higher sequence replaces the earlier entry instead of adding a second.
    `UID:appointment-${id}@${new URL(config.publicUrl).hostname}`, `SEQUENCE:${Math.floor(Date.now() / 1000) - 1_700_000_000}`, `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(a.starts)}`, `DTEND:${stamp(a.ends)}`, `SUMMARY:${plain(`${a.queue}, ${a.hospital || 'hospital'}`)}`,
    `LOCATION:${plain([a.department, a.location, a.address].filter(Boolean).join(', '))}`, `STATUS:${gone ? 'CANCELLED' : 'CONFIRMED'}`,
    ...(gone ? [] : ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${plain(a.queue)}`, 'TRIGGER:-PT1H', 'END:VALARM']),
    'END:VEVENT', 'END:VCALENDAR', '',
  ].map(fold).join('\r\n')
}

export async function calendarFor(id: number, key: string) {
  const right = Buffer.from(sign(id)), given = Buffer.from(key)
  if (right.length !== given.length || !timingSafeEqual(right, given)) throw new HttpError(404, 'That link isn’t valid.')
  return calendarFile(id)
}

const EMAILED: ReadonlySet<Kind> = new Set(['booked', 'rebooked', 'cancelled'])
/** Demo visitors have no real address, so nothing is emailed there. */
export async function emailBooking(id: number, to: string, kind: Kind, language: Language, facts: Facts) {
  if (!EMAILED.has(kind) || config.demo || !mailer.ready()) return
  const [title, body] = wordsFor(kind, language, facts)
  await mailer.send(to, title, `${facts.person ? `${facts.person}\n\n` : ''}${body}`, await calendarFile(id))
}
