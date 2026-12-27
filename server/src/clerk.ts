// Logging in through Clerk. Clerk proves who someone is. This hospital's own accounts still decide what they may do.
import { randomBytes, randomInt } from 'node:crypto'
import { createClerkClient, verifyToken } from '@clerk/backend'
import { hashPassword, userById, type User } from './auth.ts'
import { config } from './config.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'
import { PORTALS, type Portal } from './portals.ts'

type Person = { id: string; name: string; email: string }
/** Replaced in tests, which can't reach Clerk. */
export const clerk = {
  on: () => !!config.clerk,
  async whoIs(token: string): Promise<Person> {
    const { secretKey, jwtKey } = config.clerk!
    let sub: string
    // Only tokens made for this site count, so another site using the same Clerk account can't pass its own on.
    try { sub = (await verifyToken(token, { secretKey, jwtKey, authorizedParties: [new URL(config.publicUrl).origin, ...config.webOrigins] })).sub } catch { throw new HttpError(401, 'That login has ended. Log in again.') }
    const u = await createClerkClient({ secretKey }).users.getUser(sub)
    const main = u.emailAddresses.find((e) => e.id === u.primaryEmailAddressId)
    if (main?.verification?.status !== 'verified') throw new HttpError(403, 'Confirm your email address first.')
    return { id: sub, name: [u.firstName, u.lastName].filter(Boolean).join(' '), email: main.emailAddress.toLowerCase() }
  },
}
/** Clerk's own address, which is written inside the public key. */
export const clerkHost = (key: string) => `https://${Buffer.from(key.split('_')[2] ?? '', 'base64').toString().replace(/\$$/, '')}`

export async function clerkLogin(token: string, portal: Portal): Promise<{ user: User; version: number; twoStep: boolean }> {
  if (!clerk.on()) throw new HttpError(404, 'This hospital doesn’t use Clerk.')
  const person = await clerk.whoIs(token)
  const unused = await hashPassword(randomBytes(24).toString('hex'))
  const found = await tx(async (db) => {
    const known = `SELECT id, role, token_version, totp_on_at, active FROM users WHERE`
    const { rows: [linked] } = await db.query(`${known} clerk_id = $1`, [person.id])
    if (linked) return linked
    const { rows: [match] } = await db.query(`${known} lower(email) = $1 AND clerk_id IS NULL FOR UPDATE`, [person.email])
    if (match?.active) {
      // Anyone can register as a patient with an address that isn't theirs. Clerk has now checked who owns it,
      // so an earlier password and its logins stop working. The owner can set a new one by email.
      const { rows: [now] } = match.role === 'patient'
        ? await db.query('UPDATE users SET clerk_id = $2, password_hash = $3, token_version = token_version + 1 WHERE id = $1 RETURNING token_version', [match.id, person.id, unused])
        : await db.query('UPDATE users SET clerk_id = $2 WHERE id = $1 RETURNING token_version', [match.id, person.id])
      return { ...match, ...now }
    }
    if (match || portal !== 'patient') return null
    // Staff see this name in the queue. In the public demo any visitor can be staff, so a real name stays out,
    // and an address is never used as a name.
    const name = (!config.demo && person.name.slice(0, 80)) || `Guest ${randomInt(1000, 10_000)}`
    const { rows: [made] } = await db.query(
      `INSERT INTO users (name, email, password_hash, role, clerk_id) VALUES ($1, $2, $3, 'patient', $4) RETURNING id, role, token_version, totp_on_at, active`, [name, person.email, unused, person.id])
    return made
  })
  if (!found?.active) throw new HttpError(403, `${person.email} has no staff account here. Ask an administrator to add you with this address.`)
  return { user: (await userById(found.id))!, version: found.token_version, twoStep: !!found.totp_on_at }
}
export const wrongPortal = (user: User) => `This account opens the ${PORTALS[user.portal]} portal, not this one.`
