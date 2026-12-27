// Whose visit it is. Kept apart from records.ts, which decides who may read what.
import type { Db } from './db.ts'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'

export type PatientFile = { id: number; owner_id: number | null; member_id: number | null; name: string; phone: string | null }
export const NUMBER = `'H-' || lpad(f.id::text, 6, '0')`
const ACTIVE = `('waiting', 'called', 'serving', 'skipped')`

/** The file for someone on an app account, made on their first visit. Anyone else gets a new one. */
export async function fileFor(db: Db, p: { ownerId: number | null; memberId?: number | null; name: string; phone?: string | null }): Promise<number> {
  const { rows: [f] } = await db.query(
    `INSERT INTO patient_files (owner_id, member_id, name, phone) VALUES ($1, $2, $3, $4)
     ON CONFLICT (owner_id, coalesce(member_id, 0)) WHERE owner_id IS NOT NULL DO UPDATE SET phone = coalesce(patient_files.phone, EXCLUDED.phone) RETURNING id`,
    [p.ownerId, p.memberId ?? null, p.name, p.phone ?? null])
  return f.id
}

/** Locks a returning patient's file, and makes sure they aren't already in a queue. */
export async function returning(db: Db, fileId: number): Promise<PatientFile> {
  const { rows: [f] } = await db.query('SELECT * FROM patient_files WHERE id = $1 FOR UPDATE', [fileId])
  if (!f) throw new HttpError(404, 'That patient file doesn’t exist.')
  const { rowCount } = await db.query(
    `SELECT 1 FROM visits v JOIN tickets t ON t.visit_id = v.id WHERE v.file_id = $1 AND t.day = current_date AND t.status IN ${ACTIVE}`, [fileId])
  if (rowCount) throw new HttpError(409, `${f.name} is already in a queue today.`)
  return f
}

/** For reception: who someone is, and nothing about their health. */
export async function findFiles(text: string) {
  const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`, digits = text.replace(/\D/g, '')
  const { rows } = await pool.query(
    `SELECT f.id, ${NUMBER} AS number, f.name, f.phone, f.born, f.sex, f.owner_id IS NOT NULL AS "hasApp", (SELECT max(day) FROM visits v WHERE v.file_id = f.id) AS "lastVisit"
     FROM patient_files f WHERE f.name ILIKE $1 OR ${NUMBER} ILIKE $1 OR (length($2) >= 4 AND regexp_replace(f.phone, '\\D', '', 'g') LIKE '%' || $2 || '%')
     ORDER BY "lastVisit" DESC NULLS LAST, f.id DESC LIMIT 6`, [like, digits])
  return rows
}

export async function identity(ticketId: number) {
  const { rows: [f] } = await pool.query(
    `SELECT f.id, ${NUMBER} AS number, f.name, f.phone, f.born, f.sex, f.owner_id IS NOT NULL AS "hasApp"
     FROM tickets t JOIN visits v ON v.id = t.visit_id JOIN patient_files f ON f.id = v.file_id WHERE t.id = $1 AND t.day = current_date`, [ticketId])
  if (!f) throw new HttpError(404, 'That token isn’t from today.')
  return f
}

export const saveIdentity = (fileId: number, d: { name: string; phone?: string; born: string | null; sex: string | null }) => tx(async (db) => {
  // Names on app accounts are the patient's own to change.
  const { rowCount } = await db.query('UPDATE patient_files SET name = CASE WHEN owner_id IS NULL THEN $2 ELSE name END, phone = $3, born = $4, sex = $5 WHERE id = $1', [fileId, d.name, d.phone ?? null, d.born, d.sex])
  if (!rowCount) throw new HttpError(404, 'That patient file doesn’t exist.')
  await db.query('UPDATE visits v SET patient_name = f.name, phone = f.phone FROM patient_files f WHERE f.id = v.file_id AND f.id = $1 AND v.day = current_date', [fileId])
})

/**
 * "This is the same person as H-000012": hands today's visit to the older file.
 * Records hang on the visit, so they follow it. The empty new file is removed.
 */
export const joinFiles = (ticketId: number, targetId: number): Promise<{ queueIds: number[]; owner: number | null }> => tx(async (db) => {
  const { rows: [now] } = await db.query(
    `SELECT v.id AS visit, v.file_id, f.owner_id FROM tickets t JOIN visits v ON v.id = t.visit_id JOIN patient_files f ON f.id = v.file_id WHERE t.id = $1 AND t.day = current_date FOR UPDATE OF v, f`, [ticketId])
  if (!now) throw new HttpError(404, 'That token isn’t from today.')
  if (now.file_id === targetId) throw new HttpError(409, 'This is already their file.')
  if (now.owner_id) throw new HttpError(409, 'This patient joined with their own app account, so their file is already known.')
  const target = await returning(db, targetId)
  await db.query('UPDATE visits SET file_id = $2, patient_id = $3, member_id = $4, patient_name = $5, phone = coalesce($6, phone) WHERE id = $1', [now.visit, targetId, target.owner_id, target.member_id, target.name, target.phone])
  const { rows } = await db.query('UPDATE tickets SET patient_id = $2, member_id = $3 WHERE visit_id = $1 RETURNING queue_id', [now.visit, target.owner_id, target.member_id])
  await db.query('INSERT INTO health_notes (file_id, kind, name, detail, added_by, added_at) SELECT $2, kind, name, detail, added_by, added_at FROM health_notes WHERE file_id = $1 AND removed_at IS NULL ON CONFLICT DO NOTHING', [now.file_id, targetId])
  await db.query('UPDATE stays SET file_id = $2 WHERE file_id = $1', [now.file_id, targetId])
  await db.query('UPDATE file_views SET file_id = $2 WHERE file_id = $1', [now.file_id, targetId])
  const { rowCount: kept } = await db.query('SELECT 1 FROM visits WHERE file_id = $1 UNION ALL SELECT 1 FROM appointments WHERE file_id = $1', [now.file_id])
  if (!kept) {
    await db.query('DELETE FROM health_notes WHERE file_id = $1', [now.file_id])
    await db.query('DELETE FROM patient_files WHERE id = $1', [now.file_id])
  }
  return { queueIds: rows.map((r) => r.queue_id), owner: target.owner_id }
})
