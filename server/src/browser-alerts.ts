// Alerts that reach a browser after its page is closed, through the browser maker's own free service.
// Each message is encrypted for that one browser. No account is needed.
import webpush from 'web-push'
import { z } from 'zod'
import { config } from './config.ts'
import { pool } from './db.ts'

// This server sends requests to the address a browser gives, so it accepts only the real services.
const SERVICES = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[\w-]+\.push\.apple\.com|[\w.-]+\.notify\.windows\.com)$/
const known = (address: string) => { try { const u = new URL(address); return u.protocol === 'https:' && !u.port && !u.username && SERVICES.test(u.hostname) } catch { return false } }
const part = (max: number) => z.string().regex(/^[\w-]+=*$/).max(max)
export const subscription = z.object({ endpoint: z.string().max(1000).refine(known, 'This browser’s alert service isn’t supported.'), keys: z.object({ p256dh: part(120), auth: part(40) }) })

let keys: Promise<{ publicKey: string; privateKey: string }> | undefined
const read = async () => {
  const fresh = webpush.generateVAPIDKeys()
  await pool.query('INSERT INTO alert_keys (public_key, private_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [fresh.publicKey, fresh.privateKey])
  const { rows: [k] } = await pool.query('SELECT public_key AS "publicKey", private_key AS "privateKey" FROM alert_keys')
  return k
}
const own = () => keys ??= read().catch((e) => { keys = undefined; throw e })
export const publicKey = async () => (await own()).publicKey

const MOST = 10 // browsers for one person
export async function subscribe(userId: number, s: z.infer<typeof subscription>) {
  // On a shared computer, alerts belong to whoever turned them on last.
  await pool.query('INSERT INTO browser_alerts (endpoint, user_id, p256dh, auth) VALUES ($1, $2, $3, $4) ON CONFLICT (endpoint) DO UPDATE SET user_id = $2, p256dh = $3, auth = $4, at = now()', [s.endpoint, userId, s.keys.p256dh, s.keys.auth])
  await pool.query('DELETE FROM browser_alerts WHERE user_id = $1 AND endpoint NOT IN (SELECT endpoint FROM browser_alerts WHERE user_id = $1 ORDER BY at DESC LIMIT $2)', [userId, MOST])
}
export const unsubscribe = (userId: number, endpoint: string) => pool.query('DELETE FROM browser_alerts WHERE user_id = $1 AND endpoint = $2', [userId, endpoint])

export const sender = {
  send: (to: webpush.PushSubscription, message: string, vapid: { publicKey: string; privateKey: string }) => webpush.sendNotification(to, message, {
    TTL: 600, urgency: 'high', timeout: 10_000, // a turn called ten minutes ago is no longer news
    vapidDetails: { subject: config.publicUrl.startsWith('https:') ? config.publicUrl : 'mailto:alerts@localhost.invalid', ...vapid } }),
}
export async function alertBrowsers(userId: number, message: { title: string; body: string; about: string }) {
  const { rows } = await pool.query('SELECT endpoint, p256dh, auth FROM browser_alerts WHERE user_id = $1', [userId])
  if (!rows.length) return
  const vapid = await own()
  await Promise.all(rows.map(async (r) => {
    try { await sender.send({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, JSON.stringify(message), vapid) } catch (e) {
      const status = (e as { statusCode?: number }).statusCode
      if (status === 404 || status === 410) await pool.query('DELETE FROM browser_alerts WHERE endpoint = $1', [r.endpoint]) // turned off in the browser
      else console.error('Browser alert not sent:', status ?? (e as Error).message)
    }
  }))
}
