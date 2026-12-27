import type { Express, Request } from 'express'
import { z } from 'zod'
import { requireRole, type User } from './auth.ts'
import * as billing from './billing.ts'
import * as checkout from './checkout.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'
import { findPerson } from './people.ts'
import { assertCan, requirePermission, type Permission } from './permissions.ts'
import { broadcast, refreshPatient } from './realtime.ts'
import { touched } from './records.ts'
import { day, id } from './validate.ts'

export function billingRoutes(app: Express, demo: boolean) {
  const cashier = requireRole('cashier'), admin = requireRole('admin'), patient = requireRole('patient')
  const refresh = async (visit: number) => {
    const { queueIds, owner } = await touched({ visit })
    await broadcast({ queueIds })
    refreshPatient(owner)
  }
  app.get('/api/currency', async (_req, res) => { res.json({ currency: await billing.currency() }) })

  // ---- Cashier ----
  app.get('/api/billing/bills', cashier, async (req, res) => { res.json(await billing.listBills(z.string().trim().max(80).parse(req.query.q ?? ''))) })
  app.get('/api/billing/choices', cashier, async (_req, res) => { res.json({ services: await billing.listServices(), payers: await billing.listPayers() }) })
  app.get('/api/billing/shift', cashier, async (req, res) => { res.json(await billing.myShift(req.user)) })
  const cash = z.number().int('Enter an amount like 12.50.').min(0).max(1_000_000_000)
  app.post('/api/billing/shift', cashier, async (req, res) => {
    const body = z.object({ startCash: cash, branchId: id.optional() }).parse(req.body)
    await billing.openShift(req.user, body.startCash, body.branchId)
    res.json(await billing.myShift(req.user))
  })
  app.post('/api/billing/shift/close', cashier, async (req, res) => {
    const body = z.object({ counted: cash, note: z.string().trim().max(200).default('') }).parse(req.body)
    res.json(await billing.closeShift(req.user, body.counted, body.note))
  })
  app.get('/api/billing/bills/:id', cashier, async (req, res) => { res.json(await billing.readBill(id.parse(req.params.id))) })

  const onBill = (method: 'post' | 'put' | 'delete', path: string, work: (user: User, billId: number, req: Request) => Promise<number>, needs?: Permission) => app[method](`/api/billing/bills/:id${path}`, cashier, async (req, res) => {
    if (needs) assertCan(req.user, needs)
    const billId = id.parse(req.params.id)
    await refresh(await work(req.user, billId, req))
    res.json(await billing.readBill(billId))
  })
  const item = (req: Request) => id.parse(req.params.item)
  onBill('post', '/items', (u, b, req) => {
    const body = z.object({ serviceId: id, quantity: z.number().int().min(1).max(1000).default(1) }).parse(req.body)
    return billing.addItem(u, b, body.serviceId, body.quantity)
  })
  onBill('put', '/items/:item', (_u, b, req) => billing.setPrice(b, item(req), z.object({ price: z.number().int().min(0).max(100_000_000) }).parse(req.body).price), 'discount')
  onBill('post', '/items/:item/cancel', (u, b, req) => billing.cancelItem(u, b, item(req), z.object({ reason: billing.reason }).parse(req.body).reason), 'discount')
  onBill('post', '/discounts', (u, b, req) => {
    const body = z.object({ amount: billing.amount, reason: billing.reason }).parse(req.body)
    return billing.addDiscount(u, b, body.amount, body.reason)
  }, 'discount')
  onBill('delete', '/discounts/:item', (u, b, req) => billing.cancelDiscount(u, b, item(req)), 'discount')
  onBill('put', '/payer', (_u, b, req) => {
    const body = z.object({ payerId: id.nullable(), policy: z.string().trim().max(60).default('') }).parse(req.body)
    return billing.setPayer(b, body.payerId, body.policy)
  })
  onBill('post', '/payments', (u, b, req) => billing.pay(u, b, billing.paymentBody.parse(req.body)))
  onBill('post', '/refunds', (u, b, req) => billing.refund(u, b, billing.refundBody.parse(req.body)), 'refund')

  // ---- Patient ----
  const member = id.nullish()
  app.get('/api/my/bills', patient, async (req, res) => { res.json(await billing.myBills(req.user, await findPerson(req.user, member.parse(req.query.member || null)))) })
  // A pretend payment, so the whole flow can be seen. No card details are asked for and no money moves.
  app.post('/api/my/bills/:id/pay', patient, async (req, res) => {
    if (checkout.paying() !== 'pretend') throw new HttpError(403, checkout.paying() ? 'Use the payment page to pay this bill.' : 'Online payment isn’t set up. Pay at the cashier.')
    const billId = id.parse(req.params.id)
    const body = z.object({ amount: billing.amount, key: billing.key }).parse(req.body)
    const { rowCount } = await pool.query('SELECT 1 FROM bills b JOIN visits v ON v.id = b.visit_id WHERE b.id = $1 AND v.patient_id = $2', [billId, req.user.id])
    if (!rowCount) throw new HttpError(404, 'That bill doesn’t exist.')
    await refresh(await billing.pay(null, billId, { ...body, method: 'online' }))
    res.json({})
  })

  // The real thing: the patient pays on Safepay's own page, then this asks Safepay whether it went through.
  app.post('/api/my/bills/:id/checkout', patient, async (req, res) => { res.json(await checkout.start(req.user, id.parse(req.params.id))) })
  app.post('/api/my/bills/:id/settle', patient, async (req, res) => {
    const billId = id.parse(req.params.id)
    const { rowCount } = await pool.query('SELECT 1 FROM bills b JOIN visits v ON v.id = b.visit_id WHERE b.id = $1 AND v.patient_id = $2', [billId, req.user.id])
    if (!rowCount) throw new HttpError(404, 'That bill doesn’t exist.')
    const visits = await checkout.settle(billId)
    for (const v of visits) await refresh(v)
    res.json({ paid: visits.length > 0 })
  })
  app.post('/api/payments/safepay', async (req, res) => {
    if (!checkout.signed((req as { raw?: Buffer }).raw, req.body, req.get('x-sfpy-signature'))) throw new HttpError(401, 'The signature doesn’t match.')
    for (const v of await checkout.heard(req.body)) await refresh(v)
    res.json({})
  })

  // ---- Administrator: totals and prices, not single bills ----
  app.get('/api/admin/money', requirePermission('money'), async (req, res) => { res.json(await billing.moneyReport(day.parse(req.query.day))) })
  app.get('/api/admin/prices', admin, async (_req, res) => { res.json(await billing.priceList()) })
  const prices = async () => billing.priceList()
  app.put('/api/admin/prices', admin, async (req, res) => { await billing.saveService(billing.serviceBody.parse(req.body)); res.json(await prices()) })
  app.put('/api/admin/payers', admin, async (req, res) => { await billing.savePayer(billing.payerBody.parse(req.body)); res.json(await prices()) })
  app.delete('/api/admin/payers/:id', admin, async (req, res) => { await billing.removePayer(id.parse(req.params.id)); res.json(await prices()) })
  app.put('/api/admin/currency', admin, async (req, res) => { await billing.setCurrency(z.object({ currency: z.enum(billing.CURRENCIES) }).parse(req.body).currency); res.json(await prices()) })
}
