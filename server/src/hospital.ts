import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'
import { publicNotices } from './notices.ts'
import { day } from './validate.ts'

const text = (max: number) => z.string().trim().max(max).default('')
export const hospitalBody = z.object({
  name: text(80), address: text(160), phone: text(30), emergency: text(30), notice: text(200), noticeUntil: day.nullable().default(null), ambulancePage: z.boolean().default(false),
})

/** Public. The notice is left out once its last day has passed. */
export async function hospitalInfo() {
  const { rows: [h] } = await pool.query(
    `SELECT name, address, phone, emergency, CASE WHEN notice_until < current_date THEN '' ELSE notice END AS notice, urdu, urdu_care AS "careUrdu", ambulance_page AS "ambulancePage" FROM hospital`)
  const { rows: branches } = await pool.query('SELECT id, name, address, phone FROM branches WHERE archived_at IS NULL ORDER BY id')
  return { ...h, branches, notices: await publicNotices() }
}
export async function hospitalSetup() {
  const { rows: [h] } = await pool.query('SELECT name, address, phone, emergency, notice, notice_until AS "noticeUntil", two_step AS "twoStep", ambulance_page AS "ambulancePage" FROM hospital')
  return h
}
export const saveHospital = (h: z.infer<typeof hospitalBody>) => pool.query(
  'UPDATE hospital SET name = $1, address = $2, phone = $3, emergency = $4, notice = $5, notice_until = $6, ambulance_page = $7', [h.name, h.address, h.phone, h.emergency, h.notice, h.noticeUntil, h.ambulancePage])

// The kiosk stands in public, so it never holds a staff login. Its address
// carries a secret that can only add patients, and that can be replaced.
export const kioskCode = async (): Promise<string> => (await pool.query('SELECT kiosk_code FROM hospital')).rows[0].kiosk_code
export const newKioskCode = () => pool.query('UPDATE hospital SET kiosk_code = $1', [randomBytes(16).toString('hex')])
export async function assertKiosk(code: string) {
  if (code !== await kioskCode()) throw new HttpError(404, 'This kiosk’s address has been replaced. Ask reception to open it again.')
}
