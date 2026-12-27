// Two-step login: a password, then a 6-digit code from an authenticator app (RFC 6238).
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { checkPassword, type User } from './auth.ts'
import { config } from './config.ts'
import { pool, tx, type Db } from './db.ts'
import { HttpError } from './errors.ts'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const base32 = (bytes: Buffer) => {
  const bits = [...bytes].map((b) => b.toString(2).padStart(8, '0')).join('')
  return bits.match(/.{1,5}/g)!.map((b) => ALPHABET[parseInt(b.padEnd(5, '0'), 2)]).join('')
}
const fromBase32 = (text: string) => {
  const bits = [...text].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('')
  return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))
}

/** The code for one half-minute. Exported for the tests, which play the phone. */
export function codeFor(secret: string, step: number) {
  const count = Buffer.alloc(8)
  count.writeBigUInt64BE(BigInt(step))
  const mac = createHmac('sha1', fromBase32(secret)).update(count).digest()
  const at = mac[19] & 15
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
export const stepNow = () => Math.floor(Date.now() / 30_000)

// A copy of the database alone is no use for making codes.
const key = Buffer.from(hkdfSync('sha256', config.jwtSecret, '', 'two-step secrets', 32))
const seal = (text: string) => {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv)
  return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64')
}
const open = (sealed: string) => {
  const b = Buffer.from(sealed, 'base64'), d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
  d.setAuthTag(b.subarray(-16))
  return d.update(b.subarray(12, -16), undefined, 'utf8') + d.final('utf8')
}

const MOST_WRONG = 5
const tidyCode = (code: string) => code.replace(/[\s-]/g, '').toLowerCase()
const hashCode = (userId: number, code: string) => createHmac('sha256', key).update(`${userId}:${code}`).digest('hex')

/** Counts wrong codes for each person, not each computer, so guessing can't be shared out. */
async function check(user: { id: number; totp_secret: string | null }, typed: string, recovery = true) {
  const wrong = new HttpError(403, 'That code isn’t right. Codes change every 30 seconds, so try the newest one.')
  // Counted first and by itself, so many guesses sent together all count.
  const { rows: [tries] } = await pool.query(
    `INSERT INTO code_tries (user_id, wrong) VALUES ($1, 1) ON CONFLICT (user_id) DO UPDATE
       SET wrong = CASE WHEN code_tries.since < now() - interval '15 minutes' THEN 1 ELSE code_tries.wrong + 1 END,
           since = CASE WHEN code_tries.since < now() - interval '15 minutes' THEN now() ELSE code_tries.since END RETURNING wrong`, [user.id])
  if (tries.wrong > MOST_WRONG) throw new HttpError(429, 'Too many wrong codes. Try again in 15 minutes.')
  const code = tidyCode(typed)
  let right = false
  if (/^\d{6}$/.test(code) && user.totp_secret) {
    const secret = open(user.totp_secret), now = stepNow()
    // One step either way allows for a phone whose clock is a little off.
    const step = [now, now - 1, now + 1].find((s) => codeFor(secret, s) === code)
    if (step) right = !!(await pool.query('UPDATE users SET totp_step = $2 WHERE id = $1 AND totp_step < $2', [user.id, step])).rowCount
  } else if (recovery) right = !!(await pool.query('DELETE FROM recovery_codes WHERE user_id = $1 AND code_hash = $2', [user.id, hashCode(user.id, code)])).rowCount
  if (!right) throw wrong
  await pool.query('DELETE FROM code_tries WHERE user_id = $1', [user.id])
}

// The password was right, and only the code is missing. This isn't a login: userFromToken refuses it.
export const halfway = (userId: number, version: number) => jwt.sign({ v: version, for: 'code' }, config.jwtSecret, { subject: String(userId), expiresIn: '5m' })
export async function finishLogin(ticket: string, code: string): Promise<number> {
  const again = new HttpError(401, 'That took too long. Enter your password again.')
  let found
  try { found = jwt.verify(ticket, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload } catch { throw again }
  if (found.for !== 'code') throw again
  const { rows: [user] } = await pool.query('SELECT id, totp_secret FROM users WHERE id = $1 AND active AND token_version = $2 AND totp_on_at IS NOT NULL', [Number(found.sub), found.v])
  if (!user) throw again
  await check(user, code)
  return user.id
}

const load = async (user: User) => (await pool.query('SELECT id, email, password_hash, totp_secret, totp_on_at, token_version FROM users WHERE id = $1', [user.id])).rows[0]
async function assertPassword(hash: string, typed: string) {
  if (!(await checkPassword(typed, hash))) throw new HttpError(403, 'That password isn’t right.')
}
export async function readSecurity(user: User) {
  const { rows: [r] } = await pool.query(
    `SELECT u.totp_on_at AS since, h.two_step AS required, (SELECT count(*) FROM recovery_codes c WHERE c.user_id = u.id) AS "codesLeft" FROM users u, hospital h WHERE u.id = $1`, [user.id])
  return { on: !!r.since, ...r }
}
export async function startSetup(user: User, typed: string) {
  const u = await load(user)
  if (u.totp_on_at) throw new HttpError(409, 'Two-step login is already on.')
  await assertPassword(u.password_hash, typed)
  const secret = base32(randomBytes(20))
  await pool.query('UPDATE users SET totp_secret = $2, totp_step = 0 WHERE id = $1 AND totp_on_at IS NULL', [u.id, seal(secret)])
  return { secret, uri: `otpauth://totp/Wayline:${encodeURIComponent(u.email)}?secret=${secret}&issuer=Wayline` }
}
async function newCodes(db: Db, userId: number) {
  const codes = Array.from({ length: 8 }, () => randomBytes(5).toString('hex'))
  await db.query('DELETE FROM recovery_codes WHERE user_id = $1', [userId])
  await db.query('INSERT INTO recovery_codes SELECT $1, unnest($2::text[])', [userId, codes.map((c) => hashCode(userId, c))])
  return codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`)
}
/** Turns it on and logs out every other place, since those logins only needed a password. */
export async function confirmSetup(user: User, code: string) {
  const u = await load(user)
  if (u.totp_on_at) throw new HttpError(409, 'Two-step login is already on.')
  if (!u.totp_secret) throw new HttpError(409, 'Start again from the beginning.')
  await check(u, code, false)
  return tx(async (db) => {
    const { rows: [on] } = await db.query('UPDATE users SET totp_on_at = now(), token_version = token_version + 1 WHERE id = $1 AND totp_on_at IS NULL RETURNING token_version AS version', [u.id])
    if (!on) throw new HttpError(409, 'Two-step login is already on.')
    return { codes: await newCodes(db, u.id), version: on.version as number }
  })
}
export async function replaceCodes(user: User, code: string) {
  const u = await load(user)
  if (!u.totp_on_at) throw new HttpError(409, 'Two-step login is off.')
  await check(u, code)
  return { codes: await tx((db) => newCodes(db, u.id)) }
}
const clear = (db: Db, userId: number) => Promise.all([
  db.query('UPDATE users SET totp_secret = NULL, totp_on_at = NULL, totp_step = 0 WHERE id = $1', [userId]),
  db.query('DELETE FROM recovery_codes WHERE user_id = $1', [userId]), db.query('DELETE FROM code_tries WHERE user_id = $1', [userId])])
export async function turnOff(user: User, typed: string, code: string) {
  const u = await load(user)
  if (!u.totp_on_at) throw new HttpError(409, 'Two-step login is off.')
  if ((await pool.query('SELECT two_step FROM hospital')).rows[0].two_step) throw new HttpError(409, 'This hospital asks all staff to use two-step login.')
  await assertPassword(u.password_hash, typed)
  await check(u, code)
  await clear(pool, u.id)
}
/** For someone who lost their phone and their recovery codes. They're logged out, and set it up again. */
export async function resetTwoStep(userId: number) {
  const { rowCount } = await pool.query(`UPDATE users SET token_version = token_version + 1 WHERE id = $1 AND active AND role <> 'patient' AND totp_on_at IS NOT NULL`, [userId])
  if (!rowCount) throw new HttpError(409, 'Two-step login is already off for this person.')
  await clear(pool, userId)
}
/** The administrator who asks for it must have it first, or they'd lock themselves out. */
export async function requireTwoStep(actor: User, on: boolean) {
  if (on && !(await load(actor)).totp_on_at) throw new HttpError(409, 'Turn on two-step login for yourself first.')
  await pool.query('UPDATE hospital SET two_step = $1', [on])
}
