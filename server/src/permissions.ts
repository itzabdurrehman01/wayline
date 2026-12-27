// What each role may do, and the few things an administrator can give or take away for one person.
import type { Request } from 'express'
import { requireRole, ROLES_OF, type Role, type User } from './auth.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'

const WORKERS: Role[] = ['reception', 'nurse', 'cashier', 'staff', 'support']
/** `usual` roles have it unless it's taken away. `possible` roles can be given it. Administrators always have all but the desk work. */
export const PERMISSIONS = {
  refund: { name: 'Give refunds', usual: ['cashier'], possible: [], admin: false },
  discount: { name: 'Give discounts, change prices and cancel items', usual: ['cashier'], possible: [], admin: false },
  stock: { name: 'Order, receive and count medicines', usual: ['staff'], possible: [], admin: false, note: 'Pharmacy only' },
  rota: { name: 'Plan the rota and approve leave', usual: [], possible: WORKERS, admin: true },
  insights: { name: 'See insights and the forecast', usual: [], possible: WORKERS, admin: true },
  money: { name: 'See the money report', usual: [], possible: ['cashier'], admin: true },
} satisfies Record<string, { name: string; usual: Role[]; possible: Role[]; admin: boolean; note?: string }>
export type Permission = keyof typeof PERMISSIONS
export const ALL = Object.keys(PERMISSIONS) as Permission[]

export const usual = (role: Role, p: Permission) => role === 'admin' ? PERMISSIONS[p].admin : (PERMISSIONS[p].usual as Role[]).includes(role)
export const possible = (role: Role, p: Permission) => role !== 'admin' && (usual(role, p) || (PERMISSIONS[p].possible as Role[]).includes(role))
export const canOf = (role: Role, changes: Record<string, boolean> | null): Permission[] =>
  ALL.filter((p) => possible(role, p) ? changes?.[p] ?? usual(role, p) : usual(role, p))

export const can = (user: User, p: Permission) => user.can.includes(p)
export function assertCan(user: User, p: Permission) {
  if (!can(user, p)) throw new HttpError(403, 'An administrator hasn’t given you this permission.')
}
/** Everyone with a permission, whatever their role. */
export const requirePermission = (p: Permission) => {
  const worker = requireRole('admin', ...WORKERS)
  const check = async (req: Request, res: any, next: (e?: unknown) => void) => {
    await worker(req, res, () => {})
    assertCan(req.user, p)
    next()
  }
  ROLES_OF.set(check, ['admin', `anyone with the “${p}” permission`])
  return check
}
/** Saves only what differs from the role, so a new role starts from its own usual list. */
export async function savePermissions(db: { query: typeof pool.query }, userId: number, role: Role, wanted: string[]) {
  await db.query('DELETE FROM permissions WHERE user_id = $1', [userId])
  for (const p of ALL.filter((p) => possible(role, p) && wanted.includes(p) !== usual(role, p)))
    await db.query('INSERT INTO permissions VALUES ($1, $2, $3)', [userId, p, wanted.includes(p)])
}
