// The buildings of one hospital. Departments, wards, medicine shelves and cash drawers belong to a branch. Patients' files, staff and prices are shared.
import { z } from 'zod'
import { pool, tx } from './db.ts'
import { HttpError } from './errors.ts'
import { name } from './validate.ts'

export const branchBody = z.object({ name, address: z.string().trim().max(160).default(''), phone: z.string().trim().max(30).default('') })
export const listBranches = async () => (await pool.query('SELECT id, name, address, phone FROM branches WHERE archived_at IS NULL ORDER BY id')).rows
export async function saveBranch(branchId: number | null, b: z.infer<typeof branchBody>) {
  const values = [b.name, b.address, b.phone]
  const { rowCount } = branchId === null ? await pool.query('INSERT INTO branches (name, address, phone) VALUES ($1, $2, $3)', values)
    : await pool.query('UPDATE branches SET name = $1, address = $2, phone = $3 WHERE id = $4 AND archived_at IS NULL', [...values, branchId])
  if (!rowCount) throw new HttpError(404, 'That branch no longer exists.')
}
export const removeBranch = (branchId: number) => tx(async (db) => {
  const { rows } = await db.query('SELECT id FROM branches WHERE archived_at IS NULL ORDER BY id FOR UPDATE', [])
  if (!rows.some((b) => b.id === branchId)) throw new HttpError(404, 'That branch no longer exists.')
  if (rows.length === 1) throw new HttpError(409, 'A hospital needs at least one branch.')
  if ((await db.query('SELECT 1 FROM departments WHERE branch_id = $1 AND archived_at IS NULL LIMIT 1', [branchId])).rowCount) throw new HttpError(409, 'Move or remove this branch’s departments first.')
  const { rows: [left] } = await db.query(
    `SELECT EXISTS (SELECT 1 FROM wards WHERE branch_id = $1 AND archived_at IS NULL) AS wards, EXISTS (SELECT 1 FROM batches WHERE branch_id = $1 AND packs > 0) OR EXISTS (SELECT 1 FROM purchase_orders WHERE branch_id = $1 AND status = 'ordered') AS stock, EXISTS (SELECT 1 FROM shifts WHERE branch_id = $1 AND closed_at IS NULL) AS cash`, [branchId])
  if (left.wards) throw new HttpError(409, 'Move or remove this branch’s wards first.')
  if (left.stock) throw new HttpError(409, 'Move this branch’s medicines to another branch first, and close its orders.')
  if (left.cash) throw new HttpError(409, 'A cash drawer is still open at this branch.')
  await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [branchId])
})
