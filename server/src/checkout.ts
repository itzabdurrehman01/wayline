// Paying a bill online through Safepay, which works for hospitals in Pakistan. Card details are typed on
// Safepay's own page and never reach this server. A message saying "paid" is only a reason to ask Safepay itself.
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { User } from './auth.ts'
import * as billing from './billing.ts'
import { config } from './config.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'

/** What "Pay online" does here. The public demo may use Safepay's sandbox, but never takes real money. */
export const paying = (): 'pretend' | 'sandbox' | 'live' | null => {
  const s = config.safepay
  if (s && !(config.demo && s.live)) return s.live ? 'live' : 'sandbox'
  return config.demo ? 'pretend' : null
}

async function ask(path: string, body?: object) {
  const s = config.safepay!
  const res = await fetch(`https://${s.live ? '' : 'sandbox.'}api.getsafepay.com${path}`, {
    method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-sfpy-merchant-secret': s.secret },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(15_000),
  })
  const answer = await res.json().catch(() => null) as { data?: any } | null
  if (!res.ok || !answer?.data) throw new Error(`Safepay answered ${res.status} for ${path.replace(/track_[\w-]+/, 'track_…')}`)
  return answer.data
}
export const gateway = {
  /** Amounts are in the smallest unit, paisa, as everywhere in Wayline. */
  async start(amount: number, currency: string, reference: string): Promise<string> {
    const data = await ask('/order/payments/v3/', { merchant_api_key: config.safepay!.key, intent: 'CYBERSOURCE', mode: 'payment', currency, amount, metadata: { source: 'wayline', order_id: reference } })
    if (typeof data.tracker?.token !== 'string') throw new Error('Safepay sent no tracker')
    return data.tracker.token
  },
  pass: async (): Promise<string> => String(await ask('/client/passport/v1/token', {})),
  /** Safepay's documents show the state in two places, so look in both. */
  async paid(tracker: string): Promise<boolean> {
    const data = await ask(`/reporter/api/v1/payments/${encodeURIComponent(tracker)}`)
    return (data.tracker?.state ?? data.state) === 'TRACKER_ENDED'
  },
}

export async function start(user: User, billId: number): Promise<{ url: string }> {
  const s = config.safepay
  if (!s || !['sandbox', 'live'].includes(paying()!)) throw new HttpError(403, 'Online payment isn’t set up. Pay at the cashier.')
  const { rows: [b] } = await pool.query(
    'SELECT m.due, (SELECT currency FROM hospital) AS currency FROM bills b JOIN visits v ON v.id = b.visit_id JOIN bill_totals m ON m.bill_id = b.id WHERE b.id = $1 AND v.patient_id = $2', [billId, user.id])
  if (!b) throw new HttpError(404, 'That bill doesn’t exist.')
  await settle(billId) // a payment from another window may have just gone through
  const { rows: [{ due }] } = await pool.query('SELECT due FROM bill_totals WHERE bill_id = $1', [billId])
  if (due <= 0) throw new HttpError(409, 'There’s nothing left to pay on this bill.')
  let tracker: string, tbt: string
  try { [tracker, tbt] = await Promise.all([gateway.start(due, b.currency, `bill-${billId}`), gateway.pass()]) } catch (e) {
    console.error('Payment not started:', (e as Error).message)
    throw new HttpError(502, 'The payment service isn’t answering. Try again soon, or pay at the cashier.')
  }
  await pool.query('INSERT INTO checkouts (bill_id, amount, tracker, live) VALUES ($1, $2, $3, $4)', [billId, due, tracker, s.live])
  const back = `${config.publicUrl}/my/bills/${billId}`
  const query = new URLSearchParams({ environment: s.live ? 'production' : 'sandbox', tracker, source: 'hosted', tbt, redirect_url: `${back}?paid=1`, cancel_url: back })
  return { url: `https://${s.live ? '' : 'sandbox.api.'}getsafepay.com/embedded/?${query}` }
}

/** Asks Safepay about one attempt, and credits the bill once if it was paid. Returns the visit if something changed. */
async function check(c: { id: number; billId: number; amount: number; tracker: string }): Promise<number | null> {
  await pool.query('UPDATE checkouts SET asked_at = now() WHERE id = $1', [c.id])
  if (!await gateway.paid(c.tracker)) return null
  // The key makes a second message, or two at once, count only once.
  const visit = await billing.pay(null, c.billId, { amount: c.amount, method: 'online', key: `safepay-${c.id}` }, true)
  await pool.query(`UPDATE checkouts SET status = 'paid' WHERE id = $1`, [c.id])
  return visit
}
const OPEN = `SELECT id, bill_id AS "billId", amount, tracker FROM checkouts WHERE status = 'started' AND live = $1`
async function checkAll(where: string, value?: unknown) {
  const visits: number[] = []
  if (!config.safepay) return visits
  for (const c of (await pool.query(`${OPEN} AND ${where} ORDER BY id DESC LIMIT 20`, value === undefined ? [config.safepay.live] : [config.safepay.live, value])).rows) {
    const visit = await check(c).catch((e) => { console.error('Payment not checked:', e.message); return null })
    if (visit) visits.push(visit)
  }
  return visits
}
/** When the patient comes back from paying. */
export const settle = (billId: number) => checkAll(`bill_id = $2 AND started_at > now() - interval '2 days'`, billId)
/** For people who paid and closed the window. Asked less often as an attempt gets older. */
export const settleOpen = () => checkAll(`started_at BETWEEN now() - interval '2 days' AND now() - interval '2 minutes' AND coalesce(asked_at, '-infinity') < now() - greatest(interval '2 minutes', (now() - started_at) / 4)`)

/** Signed with the secret Safepay shares with this hospital. Its guides sign the body as sent, or the same JSON written again. */
export function signed(raw: Buffer | undefined, body: unknown, signature: string | undefined) {
  const secret = config.safepay?.webhookSecret
  if (!secret || !raw || !signature || !/^[0-9a-f]{128}$/i.test(signature)) return false
  const given = Buffer.from(signature, 'hex')
  return [raw, JSON.stringify(body)].some((x) => timingSafeEqual(createHmac('sha512', secret).update(x).digest(), given))
}
export async function heard(body: any) {
  const tracker = body?.data?.tracker
  return body?.type === 'payment.succeeded' && typeof tracker === 'string' ? checkAll('tracker = $2', tracker) : []
}
