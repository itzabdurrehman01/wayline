import { existsSync } from 'node:fs'
import path from 'node:path'

const envFile = path.resolve(import.meta.dirname, '../.env')
if (existsSync(envFile)) process.loadEnvFile(envFile)

const production = process.env.NODE_ENV === 'production'
if (production && !process.env.JWT_SECRET) throw new Error('Set JWT_SECRET before starting in production.')

export const config = {
  production,
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5433/hospital_queue',
  jwtSecret: process.env.JWT_SECRET ?? 'development-only-secret',
  port: Number(process.env.PORT ?? 4000),
  webOrigins: (process.env.WEB_ORIGINS ?? (production ? '' : 'http://localhost:5173,http://localhost:8081')).split(',').filter(Boolean),
  demo: process.env.DEMO_MODE === 'true',
  // How many proxies the host puts in front, so limits count visitors, not the proxy.
  trustProxy: Number(process.env.TRUST_PROXY ?? 0),
  // Set only if the host always writes this header itself, or visitors could fake it.
  // Railway needs it: its number of proxies varies, so counting them doesn't work.
  clientIpHeader: process.env.CLIENT_IP_HEADER ?? (process.env.RAILWAY_ENVIRONMENT_NAME ? 'x-real-ip' : ''),
  // e.g. smtps://user:password@smtp.example.com
  smtpUrl: process.env.SMTP_URL,
  mailFrom: process.env.MAIL_FROM ?? 'Wayline <no-reply@localhost>',
  timeZone: process.env.HOSPITAL_TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
}
