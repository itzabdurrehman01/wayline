// Proves that a phone number belongs to whoever holds the account, before any texts go to it.
import { createHmac, randomInt } from 'node:crypto'
import { config } from './config.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'
import { wordsFor, type Language } from './messages.ts'
import { sendText } from './texts.ts'

const hashCode = (userId: number, phone: string, code: string) => createHmac('sha256', config.jwtSecret).update(`phone:${userId}:${phone}:${code}`).digest('hex')

export async function sendPhoneCode(userId: number, phone: string, language: Language) {
  const code = String(randomInt(1_000_000)).padStart(6, '0')
  const { rowCount } = await pool.query(
    `INSERT INTO phone_checks (user_id, phone, code_hash) VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE SET phone = $2, code_hash = $3, created_at = now(), attempts = 0
     WHERE phone_checks.created_at < now() - interval '1 minute'`, [userId, phone, hashCode(userId, phone, code)])
  if (!rowCount) throw new HttpError(429, 'Wait a minute before asking for another code.')
  const write = (shown: string) => wordsFor('code', language, { code: shown }).join('. ').replaceAll('’', "'")
  if (await sendText(phone, 'code', write(code), write('••••••')) === 'sent') return
  await pool.query('DELETE FROM phone_checks WHERE user_id = $1', [userId]) // so they can correct the number at once
  throw new HttpError(502, 'We couldn’t text that number. Check it and try again.')
}

export async function confirmPhone(userId: number, code: string) {
  const wrong = new HttpError(400, 'That code is wrong or has expired. Ask for a new one.')
  // Counted on its own, so a failed guess always sticks.
  const { rows: [check] } = await pool.query(
    `UPDATE phone_checks SET attempts = attempts + 1 WHERE user_id = $1 AND attempts < 5 AND created_at > now() - interval '15 minutes' RETURNING phone, code_hash`, [userId])
  if (!check || check.code_hash !== hashCode(userId, check.phone, code)) throw wrong
  await tx(async (db) => {
    if (!(await db.query('DELETE FROM phone_checks WHERE user_id = $1 AND code_hash = $2', [userId, check.code_hash])).rowCount) throw wrong
    await db.query('UPDATE users SET phone = $2, texts = true WHERE id = $1', [userId, check.phone])
  })
}
