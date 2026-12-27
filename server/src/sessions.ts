// Each login is a session. Its access token lasts minutes; a renewal code, changed at every use, gets the next one.
// Browsers keep the code in a cookie that page scripts can't read. The phone app keeps it in the phone's secure store.
import { createHash, createHmac, randomBytes } from 'node:crypto'
import type { Request, Response } from 'express'
import { signToken, type User } from './auth.ts'
import { config } from './config.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'

const HOURS = { staff: 12, patient: 60 * 24 } // a shift, or two months since the last visit
const GRACE = `interval '10 minutes'`
export type Who = 'staff' | 'patient'
const kind = (role: User['role']): Who => role === 'patient' ? 'patient' : 'staff'
const cookieName = (who: Who) => `wayline_${who}`
const hash = (code: string) => createHash('sha256').update(code).digest('hex')
/** The next code follows from the last one, so two tabs renewing at once, or a lost answer, end with the same code. */
const following = (code: string) => createHmac('sha256', config.jwtSecret).update(`renew ${code}`).digest('base64url')
const fromApp = (req: Request) => req.get('x-wayline-app') === '1'

export function deviceName(agent = '') {
  const system = /iPhone|iPad/.test(agent) ? 'iPhone or iPad' : /Android/.test(agent) ? 'Android' : /Windows/.test(agent) ? 'Windows' : /Mac OS/.test(agent) ? 'Mac' : /Linux/.test(agent) ? 'Linux' : ''
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : /Expo|okhttp|CFNetwork/.test(agent) ? 'Wayline app' : ''
  return [browser, system].filter(Boolean).join(' on ') || 'Unknown device'
}
function hand(req: Request, res: Response, who: Who, code: string, expires: Date) {
  if (fromApp(req)) return { renew: code }
  res.cookie(cookieName(who), code, { httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/api/auth', expires })
  return {}
}

/** Starts a session for someone who has just proved who they are. */
export async function begin(req: Request, res: Response, user: Pick<User, 'id' | 'role'>, version: number): Promise<{ token: string; renew?: string }> {
  const who = kind(user.role), code = randomBytes(32).toString('base64url')
  await pool.query(`DELETE FROM sessions WHERE expires_at < now() - interval '7 days'`)
  const { rows: [s] } = await pool.query(
    `INSERT INTO sessions (user_id, version, hash, device, expires_at) VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5)) RETURNING id, expires_at`,
    [user.id, version, hash(code), fromApp(req) ? `Wayline app${/Android/.test(req.get('user-agent') ?? '') ? ' on Android' : ''}` : deviceName(req.get('user-agent')), HOURS[who]])
  return { token: signToken(user, version, s.id), ...hand(req, res, who, code, s.expires_at) }
}

const cookie = (req: Request, name: string) => req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1)
export async function renew(req: Request, res: Response, who: Who, given?: string): Promise<{ token: string; renew?: string }> {
  const code = given ?? cookie(req, cookieName(who))
  const over = () => { res.clearCookie(cookieName(who), { path: '/api/auth' }); return new HttpError(401, 'Log in to continue.') }
  if (!code) throw over()
  const found = await tx(async (db) => {
    const { rows: [s] } = await db.query(
      `SELECT s.id, s.user_id, s.version, s.hash, u.role, s.expires_at, s.rotated_at > now() - ${GRACE} AS recent FROM sessions s JOIN users u ON u.id = s.user_id AND u.active AND u.token_version = s.version
       WHERE (s.hash = $1 OR s.before_hash = $1) AND s.ended_at IS NULL AND s.expires_at > now() FOR UPDATE OF s`, [hash(code)])
    if (!s || kind(s.role) !== who) return null
    const next = following(code)
    if (s.hash !== hash(code)) {
      // An old code long after it was replaced means someone copied it. Nobody keeps this session.
      if (!s.recent || s.hash !== hash(next)) { await db.query('UPDATE sessions SET ended_at = now() WHERE id = $1', [s.id]); return null }
      return { ...s, next }
    }
    const { rows: [now] } = await db.query(
      `UPDATE sessions SET before_hash = hash, hash = $2, rotated_at = now(), used_at = now(), expires_at = CASE WHEN $3 THEN now() + make_interval(hours => $4) ELSE expires_at END WHERE id = $1 RETURNING expires_at`,
      [s.id, hash(next), who === 'patient', HOURS.patient])
    return { ...s, ...now, next }
  })
  if (!found) throw over()
  return { token: signToken({ id: found.user_id, role: found.role }, found.version, found.id), ...hand(req, res, who, found.next, found.expires_at) }
}

export async function end(req: Request, res: Response) {
  if (req.session) await pool.query('UPDATE sessions SET ended_at = now() WHERE id = $1 AND ended_at IS NULL', [req.session])
  res.clearCookie(cookieName(kind(req.user.role)), { path: '/api/auth' })
}
/** Everyone shares the demo's staff accounts, so there each visitor sees only their own device. */
export const mySessions = async (req: Request) => (await pool.query(
  `SELECT id, device, started_at AS "startedAt", used_at AS "usedAt", id = $2 AS here FROM sessions WHERE user_id = $1 AND ended_at IS NULL AND expires_at > now() AND version = (SELECT token_version FROM users WHERE id = $1) AND ($3 OR id = $2) ORDER BY id = $2 DESC, used_at DESC LIMIT 30`,
  [req.user.id, req.session ?? null, !config.demo])).rows
export async function endOther(req: Request, sessionId: number) {
  if (config.demo) throw new HttpError(403, 'This is switched off in the public demo.')
  const { rowCount } = await pool.query('UPDATE sessions SET ended_at = now() WHERE id = $1 AND user_id = $2 AND ended_at IS NULL', [sessionId, req.user.id])
  if (!rowCount) throw new HttpError(404, 'That device is already logged out.')
}
