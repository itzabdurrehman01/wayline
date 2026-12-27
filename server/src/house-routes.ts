// Stock, rota, equipment, blood and ambulances.
import type { Express, Request, RequestHandler } from 'express'
import { z } from 'zod'
import * as ambulances from './ambulances.ts'
import { toPhone, type Booking } from './appointments.ts'
import { requireRole } from './auth.ts'
import * as blood from './blood.ts'
import { pool } from './db.ts'
import { HOUSE, only, worksIn } from './duty.ts'
import { HttpError } from './errors.ts'
import { announce, background, broadcast, refreshPatient } from './realtime.ts'
import { assertClinic } from './records.ts'
import { assertCan, requirePermission } from './permissions.ts'
import * as rota from './rota.ts'
import * as stock from './stock.ts'
import { tellBooking } from './tell.ts'
import { TESTS } from './tests.ts'
import * as upkeep from './upkeep.ts'
import { day, id } from './validate.ts'
import { WARDS } from './wards.ts'

export function houseRoutes(app: Express, limitBy: (limit: number, error: string) => RequestHandler, demo: boolean) {
  const admin = requireRole('admin'), staff = requireRole('staff'), everyone = requireRole(...rota.WORKERS)
  const changed = (...queueIds: (number | null)[]) => broadcast({ queueIds: [HOUSE, ...queueIds.filter((q) => q !== null)] })
  const param = (req: Request) => id.parse(req.params.id)

  // ---- Stock: the pharmacy runs it, administrators read it and set up the list ----
  const pharmacy = async (req: Request) => { if (req.user.role !== 'admin' || req.method !== 'GET') await only(req.user, 'pharmacy', 'Only the pharmacy can do this.') }
  app.get('/api/stock', requireRole('staff', 'admin'), async (req, res) => { await pharmacy(req); const branch = id.optional().parse(req.query.branch || undefined); res.json({ ...await stock.readStock(branch), suggestions: await stock.suggestions(branch) }) })
  app.get('/api/stock/orders/:id', requireRole('staff', 'admin'), async (req, res) => { await pharmacy(req); res.json(await stock.readOrder(param(req))) })
  const onStock = (path: string, work: (req: Request) => Promise<unknown>) => app.post(`/api/stock/${path}`, staff, async (req, res) => { await pharmacy(req); assertCan(req.user, 'stock'); const answer = await work(req); await changed(); res.json(answer ?? {}) })
  onStock('orders', async (req) => ({ id: await stock.placeOrder(req.user, stock.orderBody.parse(req.body)) }))
  onStock('orders/:id/send', (req) => stock.sendOrder(req.user, param(req), demo))
  onStock('orders/:id/receive', (req) => stock.receive(req.user, param(req), stock.receiveBody.parse(req.body)))
  onStock('orders/:id/close', (req) => stock.closeOrder(param(req)))
  onStock('batches/:id/count', (req) => stock.countBatch(req.user, param(req), stock.countBody.parse(req.body)))
  onStock('batches/:id/move', (req) => stock.moveBatch(req.user, param(req), stock.moveBody.parse(req.body)))
  onStock('batches/:id/throw', (req) => stock.countBatch(req.user, param(req), stock.countBody.parse({ ...req.body, packs: 0 }), true))

  // ---- Rota ----
  app.get('/api/rota', everyone, async (req, res) => { res.json(await rota.readRota(req.user, day.parse(req.query.week))) })
  const me = (path: string, work: (req: Request) => Promise<number | null | void>) => app.post(`/api/rota/${path}`, everyone, async (req, res) => { const q = await work(req); await changed(q ?? null); res.json({}) })
  me('leave', (req) => rota.askLeave(req.user, rota.leaveBody.parse(req.body)))
  me('leave/:id/cancel', (req) => rota.cancelLeave(req.user, param(req)))
  me('swaps', (req) => rota.askSwap(req.user, rota.swapBody.parse(req.body)))
  me('swaps/:id/answer', (req) => rota.answerSwap(req.user, param(req), z.object({ yes: z.boolean() }).parse(req.body).yes))
  me('swaps/:id/cancel', (req) => rota.cancelSwap(req.user, param(req)))
  me('shifts/:id/take', (req) => rota.takeShift(req.user, param(req)))

  const planner = requirePermission('rota')
  app.post('/api/rota/shifts', planner, async (req, res) => { const q = await rota.addShifts(req.user, rota.shiftBody.parse(req.body)); await changed(q); res.status(201).json({}) })
  app.post('/api/rota/copy', planner, async (req, res) => { const done = await rota.copyWeek(req.user, z.object({ week: day }).parse(req.body).week); await changed(); res.json(done) })
  app.post('/api/rota/swaps/:id/decide', planner, async (req, res) => { await rota.decideSwap(req.user, param(req), z.object({ yes: z.boolean() }).parse(req.body).yes); await changed(); res.json({}) })
  /** Changes that can take a doctor away from booked patients: those are told, and the rest are listed to be phoned. */
  const hours = (path: string, work: (req: Request) => Promise<{ inTheWay: number; cancelled: Booking[]; queueIds: number[] }>) => app.post(`/api/rota/${path}`, planner, async (req, res) => {
    const { inTheWay, cancelled, queueIds } = await work(req)
    if (!inTheWay) await announce({ queueIds: [HOUSE, ...queueIds] })
    for (const b of cancelled) { background(tellBooking(b.id, 'cancelled')); refreshPatient(b.patient_id) }
    res.json({ saved: !inTheWay, inTheWay, toCall: await toPhone(cancelled) })
  })
  hours('shifts/:id/assign', (req) => { const b = rota.assignBody.parse(req.body); return rota.assignShift(param(req), b.userId, b.cancelBooked) })
  hours('shifts/:id/remove', (req) => rota.removeShift(param(req), rota.removeBody.parse(req.body).cancelBooked))
  hours('leave/:id/decide', (req) => rota.decideLeave(req.user, param(req), rota.decideBody.parse(req.body)))

  // ---- Equipment, repairs and cleaning ----
  const support = requireRole('support')
  app.get('/api/upkeep', everyone, async (req, res) => { res.json(await upkeep.readUpkeep(req.user)) })
  app.get('/api/outages', everyone, async (_req, res) => { res.json(await upkeep.outages()) })
  app.post('/api/upkeep/jobs', everyone, async (req, res) => { await upkeep.report(req.user, upkeep.jobBody.parse(req.body)); await changed(); res.status(201).json({}) })
  app.post('/api/upkeep/jobs/:id/take', support, async (req, res) => { await upkeep.takeJob(req.user, param(req)); await changed(); res.json({}) })
  app.post('/api/upkeep/jobs/:id/done', support, async (req, res) => { const bed = await upkeep.endJob(req.user, param(req), true, upkeep.doneBody.parse(req.body ?? {}).note); await changed(bed ? WARDS : null); res.json({}) })
  app.post('/api/upkeep/jobs/:id/cancel', everyone, async (req, res) => { await upkeep.endJob(req.user, param(req), false); await changed(); res.json({}) })
  app.post('/api/upkeep/equipment/:id/serviced', support, async (req, res) => { await upkeep.serviced(req.user, param(req), upkeep.doneBody.parse(req.body ?? {}).note); await changed(); res.json({}) })

  // ---- Blood bank ----
  const lab = (req: Request) => only(req.user, 'lab', 'Only the laboratory can do this.')
  app.get('/api/blood', staff, async (req, res) => { await lab(req); res.json(await blood.bank(req.user)) })
  const onBlood = (path: string, work: (req: Request) => Promise<unknown>) => app.post(`/api/blood/${path}`, staff, async (req, res) => { await lab(req); const answer = await work(req); await changed(); res.json(answer ?? {}) })
  onBlood('bags', (req) => blood.addBag(req.user, blood.bagBody.parse(req.body)))
  onBlood('bags/:id/throw', (req) => blood.throwBag(param(req)))
  onBlood('requests/:id/keep', async (req) => { const warning = await blood.keepBags(req.user, param(req), blood.keepBody.parse(req.body)); return { saved: !warning, warning } })
  onBlood('requests/:id/hand-over', (req) => blood.handOver(req.user, param(req)))
  onBlood('requests/:id/again', (req) => blood.releaseBags(req.user, param(req), true, true))
  app.post('/api/blood/requests/:id/cancel', staff, async (req, res) => { await blood.releaseBags(req.user, param(req), false, await worksIn(req.user, 'lab')); await changed(); res.json({}) })
  app.get('/api/care/files/:id/blood', requireRole('nurse', 'staff'), async (req, res) => { await assertClinic(req.user, param(req)); res.json(await blood.patientBlood(req.user, param(req))) })
  app.post('/api/care/files/:id/blood', staff, async (req, res) => { await assertClinic(req.user, param(req)); await blood.askForBlood(req.user, param(req), blood.askBody.parse(req.body)); await changed(); res.status(201).json({}) })

  // ---- Ambulances ----
  const dispatch = requireRole('reception', 'nurse', 'support')
  app.get('/api/ambulances', dispatch, async (_req, res) => { res.json(await ambulances.readCalls()) })
  app.get('/api/ambulances/coming', requireRole('nurse', 'staff'), async (req, res) => {
    if (req.user.role === 'staff' && !await worksIn(req.user, 'clinic', true)) throw new HttpError(403, 'Only the emergency department can see this.')
    res.json(await ambulances.onTheWay())
  })
  app.post('/api/ambulances', dispatch, async (req, res) => { await ambulances.takeCall(req.user, ambulances.callBody.parse(req.body)); await changed(); res.status(201).json({}) })
  app.post('/api/ambulances/:id/step', dispatch, async (req, res) => {
    const change = await ambulances.moveCall(req.user, param(req), ambulances.stepBody.parse(req.body))
    if (change) await announce(change)
    await changed()
    res.json({})
  })

  // From the website. Whoever holds the secret in the link can follow that one request.
  const secret = (req: Request) => z.string().regex(/^[\w-]{20,64}$/, 'This link is incomplete.').parse(req.params.code)
  const quiet: RequestHandler = (_req, res, next) => { res.set({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); next() }
  const askLimit = limitBy(6, 'Too many requests from here. Call the emergency number now.'), lookLimit = limitBy(400, 'Too many tries. Wait a few minutes.'), linkLimit = limitBy(60, 'Too many tries. Wait 15 minutes.')
  app.post('/api/ambulance', askLimit, quiet, async (req, res) => { const made = await ambulances.askOnline(ambulances.publicCallBody.parse(req.body)); await changed(); res.status(201).json(made) })
  app.get('/api/ambulance/:code', lookLimit, quiet, async (req, res) => { res.json(await ambulances.followCall(secret(req))) })
  app.post('/api/ambulance/:code/cancel', lookLimit, quiet, async (req, res) => { await ambulances.takeBack(secret(req)); await changed(); res.json({}) })
  app.get('/api/supplier-order/:code', linkLimit, quiet, async (req, res) => { res.json(await stock.supplierView(secret(req))) })
  app.post('/api/supplier-order/:code', linkLimit, quiet, async (req, res) => { await stock.supplierAnswer(secret(req), stock.answerBody.parse(req.body)); await changed(); res.json({}) })

  // ---- Administration ----
  const lists = async () => {
    const { medicines, suppliers } = await stock.readStock()
    return { medicines: medicines.map(({ batches, ...m }) => m), suppliers, equipment: (await upkeep.readUpkeep({ id: 0 } as never)).equipment, ambulances: (await ambulances.readCalls()).ambulances,
      tests: Object.entries(TESTS).map(([key, t]) => ({ key, name: t.name })), things: (await pool.query('SELECT id, name FROM theatre_things WHERE archived_at IS NULL ORDER BY id')).rows }
  }
  app.get('/api/admin/supplies', admin, async (_req, res) => { res.json(await lists()) })
  const setup = (method: 'post' | 'put' | 'delete', path: string, work: (req: Request) => Promise<unknown>) => app[method](`/api/admin/${path}`, admin, async (req, res) => { await work(req); await changed(); res.json({}) })
  setup('post', 'medicines', (req) => stock.saveMedicine(null, stock.medicineSetup.parse(req.body)))
  setup('put', 'medicines/:id', (req) => stock.saveMedicine(param(req), stock.medicineSetup.parse(req.body)))
  setup('delete', 'medicines/:id', (req) => stock.removeMedicine(param(req)))
  setup('post', 'suppliers', (req) => stock.saveSupplier(null, stock.supplierBody.parse(req.body)))
  setup('put', 'suppliers/:id', (req) => stock.saveSupplier(param(req), stock.supplierBody.parse(req.body)))
  setup('delete', 'suppliers/:id', (req) => stock.removeSupplier(param(req)))
  setup('post', 'equipment', (req) => upkeep.saveEquipment(null, upkeep.equipmentBody.parse(req.body)))
  setup('put', 'equipment/:id', (req) => upkeep.saveEquipment(param(req), upkeep.equipmentBody.parse(req.body)))
  setup('delete', 'equipment/:id', (req) => upkeep.removeEquipment(param(req)))
  setup('post', 'ambulances', (req) => ambulances.saveAmbulance(ambulances.ambulanceBody.parse(req.body)))
  setup('delete', 'ambulances/:id', (req) => ambulances.removeAmbulance(param(req)))
}
