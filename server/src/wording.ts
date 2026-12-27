// Urdu for the hospital's own names. Anything without a translation shows in English.
import { pool } from './db.ts'

const NAMES = `
  SELECT 1 AS place, name AS english FROM hospital UNION SELECT 1, notice FROM hospital UNION SELECT 1, address FROM hospital
  UNION SELECT 2, name FROM departments WHERE archived_at IS NULL UNION SELECT 3, location FROM departments WHERE archived_at IS NULL
  UNION SELECT 4, name FROM queues WHERE archived_at IS NULL UNION SELECT 5, detail FROM queues WHERE archived_at IS NULL
  UNION SELECT 6, name FROM counters WHERE archived_at IS NULL
  UNION SELECT 7, text FROM notices WHERE removed_at IS NULL AND audience = 'everyone' AND (until IS NULL OR until >= current_date)`

/** Public: only names already on the hospital's walls. */
export async function urduNames(): Promise<Record<string, string>> {
  const { rows } = await pool.query(`SELECT DISTINCT w.english, w.urdu FROM wordings w JOIN (${NAMES}) n ON n.english = w.english CROSS JOIN hospital h WHERE h.urdu`)
  return Object.fromEntries(rows.map((r) => [r.english, r.urdu]))
}

export async function wordingSetup() {
  const { rows: items } = await pool.query(
    `SELECT n.english, w.urdu FROM (SELECT english, min(place) AS place FROM (${NAMES}) a WHERE english <> '' GROUP BY english) n LEFT JOIN wordings w ON w.english = n.english ORDER BY n.place, n.english`)
  const { rows: [h] } = await pool.query('SELECT urdu, urdu_care FROM hospital')
  return { urdu: h.urdu as boolean, care: h.urdu_care as boolean, items }
}
export const showCareUrdu = (on: boolean) => pool.query('UPDATE hospital SET urdu_care = $1', [on])
export const showUrdu = (on: boolean) => pool.query('UPDATE hospital SET urdu = $1', [on])
export const saveWording = (english: string, urdu: string) => urdu
  ? pool.query('INSERT INTO wordings VALUES ($1, $2) ON CONFLICT (english) DO UPDATE SET urdu = excluded.urdu', [english, urdu])
  : pool.query('DELETE FROM wordings WHERE english = $1', [english])
