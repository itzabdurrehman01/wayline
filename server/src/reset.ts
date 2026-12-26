import { createHmac, randomInt } from 'node:crypto'
import { hashPassword } from './auth.ts'
import { config } from './config.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'
import { mailer } from './mail.ts'

const hashCode = (userId: number, code: string) => createHmac('sha256', config.jwtSecret).update(`reset:${userId}:${code}`).digest('hex')

export async function sendResetCode(email: string) {
  const code = String(randomInt(100_000_000)).padStart(8, '0')
  const { rows: [user] } = await pool.query('SELECT id, name FROM users WHERE email = $1 AND active', [email])
  if (!user) return
  // One email a minute at most, however often the button is pressed.
  const { rowCount } = await pool.query(
    `INSERT INTO password_resets (user_id, code_hash) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET code_hash = $2, created_at = now(), attempts = 0
     WHERE password_resets.created_at < now() - interval '1 minute'`, [user.id, hashCode(user.id, code)])
  if (!rowCount) return
  await mailer.send(email, 'Your Wayline code', `Hello ${user.name},\n\nYour code to set a new password is ${code}. It works for 15 minutes.\n\nIf you didn't ask for this, ignore this email. Your password hasn't changed.`)
}

/** Returns the user's id. Every failure looks the same, so it reveals nothing. */
export async function resetPassword(email: string, code: string, password: string): Promise<number> {
  const wrong = new HttpError(400, 'That code is wrong or has expired. Ask for a new one.')
  // Counted outside the transaction below, so a failed guess always sticks.
  const { rows: [reset] } = await pool.query(
    `UPDATE password_resets r SET attempts = attempts + 1 FROM users u
     WHERE u.id = r.user_id AND u.email = $1 AND u.active AND r.attempts < 5 AND r.created_at > now() - interval '15 minutes'
     RETURNING r.user_id, r.code_hash`, [email])
  if (!reset || reset.code_hash !== hashCode(reset.user_id, code)) throw wrong
  const hash = await hashPassword(password)
  await tx(async (db) => {
    const { rowCount } = await db.query('DELETE FROM password_resets WHERE user_id = $1 AND code_hash = $2', [reset.user_id, reset.code_hash])
    if (!rowCount) throw wrong // the same code was used a moment ago
    await db.query('UPDATE users SET password_hash = $2, token_version = token_version + 1 WHERE id = $1', [reset.user_id, hash])
    await db.query('DELETE FROM push_tokens WHERE user_id = $1', [reset.user_id])
  })
  return reset.user_id
}
