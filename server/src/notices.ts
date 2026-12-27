// The tape along the top of the site. Administrators write it.
import { z } from 'zod'
import type { User } from './auth.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'
import { day } from './validate.ts'

export const noticeBody = z.object({
  text: z.string().trim().min(3, 'Write the notice.').max(200), level: z.enum(['info', 'important', 'urgent']), audience: z.enum(['everyone', 'staff']).default('everyone'), until: day.nullable().default(null),
})
const LIVE = `removed_at IS NULL AND (until IS NULL OR until >= current_date)`
const ORDER = `ORDER BY array_position(ARRAY['urgent', 'important', 'info'], level), id DESC`
export const publicNotices = async () => (await pool.query(`SELECT id, text, level FROM notices WHERE ${LIVE} AND audience = 'everyone' ${ORDER} LIMIT 12`)).rows
export const staffNotices = async () => (await pool.query(`SELECT id, text, level, audience, at FROM notices WHERE ${LIVE} ${ORDER} LIMIT 12`)).rows
export const allNotices = async () => (await pool.query(`SELECT n.id, n.text, n.level, n.audience, to_char(n.until, 'YYYY-MM-DD') AS until, n.at, u.name AS by, coalesce(n.until < current_date, false) AS over FROM notices n LEFT JOIN users u ON u.id = n.by_id WHERE n.removed_at IS NULL ${ORDER}`)).rows
export const addNotice = (user: User, n: z.infer<typeof noticeBody>) => pool.query('INSERT INTO notices (text, level, audience, until, by_id) VALUES ($1, $2, $3, $4, $5)', [n.text, n.level, n.audience, n.until, user.id])
export async function removeNotice(noticeId: number) {
  if (!(await pool.query('UPDATE notices SET removed_at = now() WHERE id = $1 AND removed_at IS NULL', [noticeId])).rowCount) throw new HttpError(404, 'That notice has already been removed.')
}

const DEMO: [string, string, string, string][] = [
  ['OPD tokens are given from 8:00 am. Please bring your CNIC or B-form.', 'important', 'everyone', 'او پی ڈی ٹوکن صبح 8 بجے سے ملتے ہیں۔ براہ کرم اپنا شناختی کارڈ یا ب فارم ساتھ لائیں۔'],
  ['Emergency is open day and night. For an ambulance call 1122.', 'urgent', 'everyone', 'ایمرجنسی دن رات کھلی ہے۔ ایمبولینس کے لیے 1122 پر کال کریں۔'],
  ['Free polio drops for every child under five, daily at the vaccination desk.', 'info', 'everyone', 'پانچ سال سے کم عمر ہر بچے کے لیے پولیو کے مفت قطرے، روزانہ ویکسینیشن ڈیسک پر۔'],
  ['O negative blood is needed. Donors can come to the blood bank until 5 pm.', 'important', 'everyone', 'او نیگیٹو خون کی ضرورت ہے۔ عطیہ دینے والے شام 5 بجے تک بلڈ بینک آ سکتے ہیں۔'],
  ['Generator test on Sunday from 6 to 7 am. Theatres and wards stay on backup power.', 'info', 'staff', ''],
]
/** Demo only, and only once. */
export async function seedNotices() {
  if ((await pool.query('SELECT 1 FROM notices LIMIT 1')).rowCount) return
  for (const [text, level, audience, urdu] of DEMO) {
    await pool.query(`INSERT INTO notices (text, level, audience, by_id) VALUES ($1, $2, $3, (SELECT id FROM users WHERE email = 'admin@demo.test'))`, [text, level, audience])
    if (urdu) await pool.query('INSERT INTO wordings VALUES ($1, $2) ON CONFLICT DO NOTHING', [text, urdu])
  }
}
