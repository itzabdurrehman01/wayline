// Keeps one line for each kind of failure, and emails about new ones, so someone knows before the front desk calls.
import { createHash } from 'node:crypto'
import { paying } from './checkout.ts'
import { config } from './config.ts'
import { pool } from './db.ts'
import { mailer } from './mail.ts'

type Source = 'server' | 'background' | 'browser' | 'phone'
/** Failures can quote what was typed, so anything that may name a patient is taken out. */
export const clean = (text: string) => text
  .replace(/(["'“‘`])(?:(?!["'”’`]).)*["'”’`]/g, '…').replace(/[\w.+-]+@[\w.-]+/g, '…').replace(/eyJ[\w.-]+/g, '…').replace(/[0-9a-f]{16,}/gi, '…').replace(/(React error #\d{1,3}\b)|\d+/g, (_, code) => code ?? '#').slice(0, 300)

const TELL_AGAIN = `interval '6 hours'`
export async function note(source: Source, err: unknown, where = '') {
  const e = err instanceof Error ? err : new Error(String(err))
  const line = source === 'browser' || source === 'phone' ? '' : e.stack?.split('\n').find((l) => /[\\/]src[\\/]/.test(l))?.replace(/^.*[\\/]src[\\/]/, '').replace(/\)$/, '') ?? ''
  const message = clean(e.message) || 'Unknown', place = [clean(where), line].filter(Boolean).join(', ').slice(0, 200)
  const mark = createHash('sha256').update(`${source}|${message}|${line || clean(where)}`).digest('hex')
  const { rows: [p] } = await pool.query(
    `INSERT INTO problems (mark, source, message, place) VALUES ($1, $2, $3, $4) ON CONFLICT (mark) DO UPDATE SET times = problems.times + 1, last_at = now(), place = $4, solved_at = NULL RETURNING id, times`, [mark, source, message, place])
  if (!config.alertEmail) return
  // One email for each problem in six hours, and at most ten an hour, however bad it gets.
  const { rowCount } = await pool.query(
    `UPDATE problems SET told_at = now() WHERE id = $1 AND (told_at IS NULL OR told_at < now() - ${TELL_AGAIN}) AND (SELECT count(*) FROM problems WHERE told_at > now() - interval '1 hour') < 10`, [p.id])
  if (rowCount) await mailer.send(config.alertEmail, 'Wayline has a problem', `${message}\n${place}\n\nSeen ${p.times} ${p.times === 1 ? 'time' : 'times'}. Details: ${config.publicUrl}/admin/system`)
}
/** Never throws: reporting a failure must not cause another. */
export const report = (source: Source, err: unknown, where?: string) => { console.error(err); void note(source, err, where).catch((e) => console.error('Problem not saved:', e.message)) }

const started = Date.now()
export const pulse = { clock: null as Date | null, open: () => 0 }
export async function systemState() {
  const start = performance.now()
  const { rows: [db] } = await pool.query('SELECT pg_database_size(current_database())::float8 AS bytes')
  const answer = Math.round(performance.now() - start)
  const [{ rows: problems }, { rows: backups }] = await Promise.all([
    pool.query('SELECT id, source, message, place, times, first_at AS "firstAt", last_at AS "lastAt" FROM problems WHERE solved_at IS NULL ORDER BY last_at DESC LIMIT 50'),
    pool.query('SELECT id, at, file, bytes, rows, problem, checked_at AS "checkedAt", seconds FROM backups ORDER BY id DESC LIMIT 14')])
  return {
    since: new Date(started), databaseMs: answer, databaseBytes: db.bytes, memory: process.memoryUsage().rss, screens: pulse.open(), clock: pulse.clock,
    services: [
      { name: 'Online payment', state: paying() === 'live' ? 'on' : paying() ? 'test' : 'off', keys: 'SAFEPAY_KEY, SAFEPAY_SECRET' },
      { name: 'Text messages', state: config.demo ? 'test' : config.twilio ? 'on' : 'off', keys: 'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM' },
      { name: 'Email', state: config.smtpUrl ? 'on' : 'off', keys: 'SMTP_URL, MAIL_FROM' },
      { name: 'Login through Clerk', state: !config.clerk ? 'off' : config.clerk.publishableKey.startsWith('pk_live_') ? 'on' : 'test', keys: 'CLERK_PUBLISHABLE_KEY, CLERK_SECRET_KEY' },
      { name: 'Alerts in the browser', state: 'on', keys: '' },
      { name: 'Video visits', state: 'on', keys: '' },
      { name: 'Video on difficult networks', state: config.video.turn ? 'on' : 'off', keys: 'TURN_URL, TURN_SECRET' },
    ],
    problems, backups, backupsOn: !!config.backupDir, alertsOn: !!config.alertEmail,
  }
}
export const solve = (id: number) => pool.query('UPDATE problems SET solved_at = now() WHERE id = $1', [id])
