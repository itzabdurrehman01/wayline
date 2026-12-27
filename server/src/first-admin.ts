// Who can log in to a new hospital. The people in the sample hospital never can.
import { randomBytes } from 'node:crypto'
import { hashPassword } from './auth.ts'
import { pool, tx } from './db.ts'

/** Closes every invented account, whoever left it open. Their names stay on what they did in the sample hospital. */
export async function closeSampleAccounts(): Promise<number> {
  return tx(async (db) => {
    const { rows } = await db.query(
      `UPDATE users SET active = false, password_hash = 'none', clerk_id = NULL, token_version = token_version + 1 WHERE active AND (email LIKE '%@demo.test' OR email LIKE '%@demo.invalid') RETURNING id`)
    const ids = rows.map((r) => r.id)
    for (const table of ['sessions', 'push_tokens', 'browser_alerts']) await db.query(`DELETE FROM ${table} WHERE user_id = ANY($1)`, [ids])
    return ids.length
  })
}

/**
 * Makes `email` the administrator if the hospital has none. Nobody gets a password: the owner of the address
 * proves it's theirs through Clerk, or with a code sent by email. Once there is an administrator, this does nothing.
 */
export async function firstAdmin(email: string): Promise<boolean> {
  const unused = await hashPassword(randomBytes(24).toString('hex'))
  return tx(async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('first admin'))`)
    if ((await db.query(`SELECT 1 FROM users WHERE role = 'admin' AND active`)).rowCount) return false
    // Someone may have registered this address without owning it, so any password and login they made end here.
    const { rowCount } = await db.query(
      `UPDATE users SET role = 'admin', active = true, password_hash = $2, token_version = token_version + 1 WHERE lower(email) = $1`, [email, unused])
    if (!rowCount) await db.query(`INSERT INTO users (name, email, password_hash, role) VALUES ('Administrator', $1, $2, 'admin')`, [email, unused])
    return true
  })
}
