import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { config } from './config.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'

export type Role = 'patient' | 'reception' | 'nurse' | 'cashier' | 'staff' | 'support' | 'admin'
export type User = { id: number; name: string; email: string; phone: string | null; role: Role }

declare global {
  namespace Express { interface Request { user: User } }
}

const derive = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await derive(password, salt, 64)).toString('hex')}`
}

export async function checkPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':')
  return timingSafeEqual(await derive(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'))
}

export const signToken = (user: Pick<User, 'id' | 'role'>, version: number) =>
  jwt.sign({ v: version }, config.jwtSecret, { subject: String(user.id), expiresIn: user.role === 'patient' ? '30d' : '12h' })

// The user is re-read on every request, so role changes, removals and
// password resets apply at once.
export async function userFromToken(token: string): Promise<User | null> {
  try {
    const { sub, v } = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload
    const { rows } = await pool.query('SELECT id, name, email, phone, role FROM users WHERE id = $1 AND active AND token_version = $2', [Number(sub), v ?? 0])
    return rows[0] ?? null
  } catch (err) {
    if (err instanceof jwt.JsonWebTokenError) return null
    throw err
  }
}

export const requireRole = (...roles: Role[]) => async (req: Request, _res: Response, next: NextFunction) => {
  const user = await userFromToken(req.headers.authorization?.replace(/^Bearer /, '') ?? '')
  if (!user) throw new HttpError(401, 'Log in to continue.')
  if (roles.length && !roles.includes(user.role)) throw new HttpError(403, 'Your account can’t do this.')
  req.user = user
  next()
}

export async function assertQueueAccess(user: User, queueId: number) {
  if (user.role === 'admin' || user.role === 'reception') return
  const { rowCount } = await pool.query('SELECT 1 FROM staff_queues WHERE user_id = $1 AND queue_id = $2', [user.id, queueId])
  if (!rowCount) throw new HttpError(403, 'You aren’t assigned to this queue.')
}
