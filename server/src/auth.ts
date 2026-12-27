import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { config } from './config.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'
import { canOf, type Permission } from './permissions.ts'
import { PORTAL, type Portal } from './portals.ts'

export type Role = 'patient' | 'reception' | 'nurse' | 'cashier' | 'staff' | 'support' | 'admin'
export type User = { id: number; name: string; email: string; phone: string | null; role: Role; portal: Portal; can: Permission[]; mustSetUp: boolean; clerk?: boolean }

declare global {
  namespace Express { interface Request { user: User; session?: number } }
}

const derive = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await derive(password, salt, 64)).toString('hex')}`
}

export async function checkPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':')
  if (!hash) return false // an account nobody can log in to
  return timingSafeEqual(await derive(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'))
}

/** Lasts minutes when it belongs to a session, which can renew it. Tokens without one are from before sessions existed. */
export const signToken = (user: Pick<User, 'id' | 'role'>, version: number, session?: number) =>
  jwt.sign({ v: version, ...(session && { s: session }) }, config.jwtSecret, { subject: String(user.id), expiresIn: session ? '15m' : user.role === 'patient' ? '30d' : '12h' })

/** `version` is left out only right after someone has proved who they are. */
export async function userById(userId: number, version?: number, session?: number): Promise<User | null> {
  const { rows: [u] } = await pool.query(
    `SELECT u.id, u.name, u.email, u.phone, u.role, ${PORTAL} AS portal, h.two_step AND u.role <> 'patient' AND u.totp_on_at IS NULL AS "mustSetUp", u.clerk_id IS NOT NULL AS clerk,
            (SELECT json_object_agg(p.permission, p.allowed) FROM permissions p WHERE p.user_id = u.id) AS changes
     FROM users u, hospital h WHERE u.id = $1 AND u.active AND ($2::int IS NULL OR u.token_version = $2)
       AND ($3::int IS NULL OR EXISTS (SELECT 1 FROM sessions s WHERE s.id = $3 AND s.user_id = u.id AND s.ended_at IS NULL))`, [userId, version ?? null, session ?? null])
  if (!u) return null
  const { changes, ...user } = u
  return { ...user, can: canOf(user.role, changes) }
}

// The user is re-read on every request, so role changes, removals and
// password resets apply at once.
async function readToken(token: string): Promise<{ user: User | null; session?: number } | null> {
  try {
    const { sub, v, s, for: purpose } = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload
    if (purpose) return null // made for one other thing, such as the second step of a login
    return { user: await userById(Number(sub), v ?? 0, s), session: s }
  } catch (err) {
    if (err instanceof jwt.JsonWebTokenError) return null
    throw err
  }
}

export const userFromToken = async (token: string) => (await readToken(token))?.user ?? null

/** Which roles each check lets through, for the API's description. */
export const ROLES_OF = new WeakMap<object, string[]>()
export const requireRole = (...roles: Role[]) => {
  const check = async (req: Request, _res: Response, next: NextFunction) => {
    const { user, session } = await readToken(req.headers.authorization?.replace(/^Bearer /, '') ?? '') ?? {}
    if (!user) throw new HttpError(401, 'Log in to continue.')
    if (roles.length && !roles.includes(user.role)) throw new HttpError(403, 'Your account can’t do this.')
    // Until they turn it on, they can reach only the page that does.
    if (user.mustSetUp && !/^\/api\/(my\/security|auth\/(me|logout))\b/.test(req.originalUrl)) throw new HttpError(403, 'Turn on two-step login first.')
    req.user = user
    req.session = session
    next()
  }
  ROLES_OF.set(check, roles)
  return check
}

export async function assertQueueAccess(user: User, queueId: number) {
  if (user.role === 'admin' || user.role === 'reception') return
  const { rowCount } = await pool.query('SELECT 1 FROM staff_queues WHERE user_id = $1 AND queue_id = $2', [user.id, queueId])
  if (!rowCount) throw new HttpError(403, 'You aren’t assigned to this queue.')
}
