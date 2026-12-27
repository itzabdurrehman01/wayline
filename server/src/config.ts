import { existsSync } from 'node:fs'
import path from 'node:path'

const envFile = path.resolve(import.meta.dirname, '../.env')
if (existsSync(envFile)) process.loadEnvFile(envFile)

const production = process.env.NODE_ENV === 'production'
if (production && !process.env.JWT_SECRET) throw new Error('Set JWT_SECRET before starting in production.')

const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_FROM: from } = process.env
const { SAFEPAY_KEY: payKey, SAFEPAY_SECRET: paySecret, TURN_URL: turnUrl, TURN_SECRET: turnSecret } = process.env
const port = Number(process.env.PORT ?? 4000)

export const config = {
  production,
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5433/hospital_queue',
  jwtSecret: process.env.JWT_SECRET ?? 'development-only-secret',
  port,
  // Where patients reach this site, for links in text messages.
  publicUrl: (process.env.PUBLIC_URL ?? (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${port}`)).replace(/\/$/, ''),
  // Texts are offered only when all three are set. `from` is a number, a sender name or a messaging service.
  twilio: sid && token && from ? { sid, token, from } : null as { sid: string; token: string; from: string } | null,
  // Added to numbers written the local way, starting with 0. Pakistan is 92.
  phoneCountry: (process.env.PHONE_COUNTRY ?? '').replace(/\D/g, ''),
  webOrigins: (process.env.WEB_ORIGINS ?? (production ? '' : 'http://localhost:5173,http://localhost:8081')).split(',').filter(Boolean),
  // An invented hospital with simulated staff. It has no logins of its own: see first-admin.ts.
  demo: process.env.DEMO_MODE === 'true',
  // Becomes the administrator when the hospital has none.
  adminEmail: (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase(),
  // How many proxies the host puts in front, so limits count visitors, not the proxy.
  trustProxy: Number(process.env.TRUST_PROXY ?? 0),
  // Set only if the host always writes this header itself, or visitors could fake it.
  // Railway needs it: its number of proxies varies, so counting them doesn't work.
  clientIpHeader: process.env.CLIENT_IP_HEADER ?? (process.env.RAILWAY_ENVIRONMENT_NAME ? 'x-real-ip' : ''),
  // e.g. smtps://user:password@smtp.example.com
  smtpUrl: process.env.SMTP_URL,
  mailFrom: process.env.MAIL_FROM ?? 'Wayline <no-reply@localhost>',
  // Where nightly backups go. Keep the key somewhere else: without it they can't be opened.
  backupDir: process.env.BACKUP_DIR ?? '',
  backupKey: process.env.BACKUP_KEY ?? '',
  // Who hears about new problems by email.
  alertEmail: process.env.ALERT_EMAIL ?? '',
  // Logging in through Clerk is offered only when both keys are set. The JWT key is optional and saves a request.
  clerk: process.env.CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY
    ? { publishableKey: process.env.CLERK_PUBLISHABLE_KEY, secretKey: process.env.CLERK_SECRET_KEY, jwtKey: process.env.CLERK_JWT_KEY || undefined } : null as { publishableKey: string; secretKey: string; jwtKey?: string } | null,
  // Paying online is offered only when both keys are set. Sandbox unless SAFEPAY_LIVE is true. Without the webhook secret, payments are found by asking.
  safepay: payKey && paySecret ? { key: payKey, secret: paySecret, webhookSecret: process.env.SAFEPAY_WEBHOOK_SECRET ?? '', live: process.env.SAFEPAY_LIVE === 'true' } : null as { key: string; secret: string; webhookSecret: string; live: boolean } | null,
  // How the two browsers in a video visit find each other. STUN_URL can be empty inside one hospital's own network.
  video: { stun: process.env.STUN_URL ?? 'stun:stun.l.google.com:19302', turn: turnUrl && turnSecret ? { urls: turnUrl.split(',').map((u) => u.trim()).filter(Boolean), secret: turnSecret } : null as { urls: string[]; secret: string } | null,
    // Sends every call through the relay, so neither side learns the other's address. It uses more of your data.
    relayOnly: process.env.VIDEO_RELAY_ONLY === 'true' },
  // The key a bedside monitor gateway sends with its readings.
  monitorKey: process.env.MONITOR_KEY ?? '',
  timeZone: process.env.HOSPITAL_TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
}
