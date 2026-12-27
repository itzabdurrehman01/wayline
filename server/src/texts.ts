// Text messages, for patients who asked for them. In the public demo nothing
// is ever sent, because any visitor can type any phone number there.
import { config } from './config.ts'
import { pool, tx } from './db.ts'
import type { Kind } from './messages.ts'

/** Whether to offer texts at all. */
export const textsOn = () => config.demo || !!config.twilio
const MOST_A_DAY = 20 // for one number, so nobody can be flooded

/** "0300 1234567" as +923001234567, or null if it can't be a full number. */
export function fullNumber(phone: string): string | null {
  const digits = phone.replace(/\D/g, '')
  const full = phone.trim().startsWith('+') ? digits : digits.startsWith('00') ? digits.slice(2)
    : config.phoneCountry && digits.startsWith('0') ? config.phoneCountry + digits.slice(1) : ''
  return /^[1-9]\d{7,14}$/.test(full) ? `+${full}` : null
}

export const provider = {
  async send(to: string, body: string) {
    const { sid, token, from } = config.twilio!
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}` },
      body: new URLSearchParams({ To: to, Body: body, [from.startsWith('MG') ? 'MessagingServiceSid' : 'From']: from }),
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) throw new Error((await res.json().catch(() => null) as { message?: string } | null)?.message ?? `The provider answered ${res.status}.`)
  },
}

/** Tried once: a turn called ten minutes ago is worse than no text, and a retry could arrive twice.
 * `kept` is what administrators may read later, when that differs. */
export async function sendText(phone: string, kind: Kind, body: string, kept = body): Promise<'sent' | 'demo' | 'failed'> {
  if (!textsOn()) return 'failed'
  const to = fullNumber(phone)
  const { id, status } = await tx(async (db) => {
    // One at a time for each number, so the daily limit holds.
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [to ?? phone])
    await db.query(`DELETE FROM texts WHERE at < now() - interval '30 days'`)
    const { rows: [{ count }] } = await db.query(`SELECT count(*) FROM texts WHERE phone = $1 AND status <> 'failed' AND at > now() - interval '1 day'`, [to ?? phone])
    const problem = !to ? 'The number needs its country code.' : count >= MOST_A_DAY ? `This number already had ${MOST_A_DAY} texts in a day.` : ''
    const status = problem ? 'failed' as const : config.demo ? 'demo' as const : 'sending' as const
    const { rows: [row] } = await db.query('INSERT INTO texts (phone, kind, body, status, problem) VALUES ($1, $2, $3, $4, $5) RETURNING id', [to ?? phone, kind, kept, status, problem])
    return { id: row.id as number, status }
  })
  if (status !== 'sending') return status
  try {
    await provider.send(to!, body)
    await pool.query(`UPDATE texts SET status = 'sent' WHERE id = $1`, [id])
    return 'sent'
  } catch (e) {
    await pool.query(`UPDATE texts SET status = 'failed', problem = $2 WHERE id = $1`, [id, (e as Error).message.slice(0, 200)])
    return 'failed'
  }
}

/** For administrators, to see what went out and why something didn't. Numbers and visit links stay hidden. */
export async function recentTexts() {
  const { rows } = await pool.query(
    `SELECT id, right(phone, 3) AS ending, kind, regexp_replace(body, '/track/[0-9a-f]+', '/track/…') AS body,
            CASE WHEN status = 'sending' AND at < now() - interval '1 minute' THEN 'unknown' ELSE status END AS status, problem, at FROM texts ORDER BY id DESC LIMIT 100`)
  const { rows: [today] } = await pool.query(
    `SELECT count(*) FILTER (WHERE status IN ('sent', 'demo')) AS sent, count(*) FILTER (WHERE status = 'failed') AS failed FROM texts WHERE at >= current_date`)
  return { ready: !!config.twilio && !config.demo, demo: config.demo, today, items: rows }
}
