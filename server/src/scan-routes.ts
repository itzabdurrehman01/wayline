import express, { type Express, type Request, type RequestHandler, type Response } from 'express'
import { requireRole } from './auth.ts'
import { only } from './duty.ts'
import { findPerson } from './people.ts'
import { background, broadcast, notify, refreshPatient } from './realtime.ts'
import { ownFile, touched } from './records.ts'
import * as referrals from './referrals.ts'
import * as scans from './scans.ts'
import { tellUser } from './tell.ts'
import { SCANS } from './tests.ts'
import { id } from './validate.ts'
import { WARDS } from './wards.ts'

/** X-ray and scans, and letters to other hospitals. */
export function scanRoutes(app: Express, linkLimit: RequestHandler) {
  const care = requireRole('nurse', 'staff'), doctor = requireRole('staff'), patient = requireRole('patient')
  const param = (req: Request, name = 'id') => id.parse(req.params[name])
  const refresh = async (where: { visit: number } | { file: number }) => { const { queueIds, owner } = await touched(where); await broadcast({ queueIds: [...queueIds, WARDS] }); refreshPatient(owner) }
  // Pictures are private, so no shared cache may keep them.
  const show = (res: Response, i: { type: string; bytes: Buffer }) => { res.set({ 'content-type': i.type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' }).send(i.bytes) }

  app.get('/api/care/scans', care, (_req, res) => { res.json(Object.entries(SCANS).map(([key, s]) => ({ key, name: s.name, rays: s.rays }))) })
  for (const [path, order] of [['tickets', scans.orderScan], ['stays', scans.orderWardScan]] as const) app.post(`/api/care/${path}/:id/scans`, doctor, async (req, res) => {
    const { warning, visit } = await order(req.user, param(req), scans.scanBody.parse(req.body))
    if (!warning) await refresh({ visit })
    res.json({ saved: !warning, warning })
  })
  app.get('/api/care/files/:id/scans', care, async (req, res) => { res.json(await scans.scansOf(req.user, param(req))) })
  app.post('/api/care/scans/:id/cancel', doctor, async (req, res) => { await refresh({ visit: await scans.cancelScan(req.user, param(req)) }); res.json({}) })
  app.get('/api/care/scans/:id/images/:image', doctor, async (req, res) => { show(res, await scans.staffImage(req.user, param(req), param(req, 'image'))) })
  const imaging: RequestHandler = (req, _res, next) => { only(req.user, 'imaging', 'Only the X-ray and scan department can do this.').then(() => next(), next) }
  app.post('/api/care/scans/:id/images', doctor, imaging, express.raw({ type: () => true, limit: '5mb' }), async (req, res) => { await refresh({ file: await scans.addImage(req.user, param(req), Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)) }); res.json({}) })
  app.post('/api/care/scans/:id/sample', doctor, imaging, async (req, res) => { await refresh({ file: await scans.addImage(req.user, param(req), null) }); res.json({}) })
  app.delete('/api/care/scans/:id/images/:image', doctor, imaging, async (req, res) => { await refresh({ file: await scans.removeImage(req.user, param(req), param(req, 'image')) }); res.json({}) })
  app.post('/api/care/scans/:id/report', doctor, imaging, async (req, res) => {
    const body = scans.reportBody.parse(req.body)
    const done = await scans.reportScan(req.user, param(req), body)
    await refresh(done)
    if (done.owner) background(tellUser(done.owner, body.correct ? 'corrected' : 'result', { person: done.person }))
    res.json({})
  })
  app.get('/api/care/reports/:id', doctor, async (req, res) => { res.json(await scans.readScan(req.user, param(req))) })
  app.post('/api/care/reports/:id/read', doctor, async (req, res) => { await scans.markScanRead(req.user, param(req)); res.json({}) })

  // ---- Letters to another hospital ----
  app.get('/api/care/files/:id/referrals', care, async (req, res) => { res.json(await referrals.referralsOf(req.user, param(req))) })
  app.post('/api/care/files/:id/referrals', doctor, async (req, res) => { const made = await referrals.refer(req.user, param(req), referrals.referralBody.parse(req.body)); await refresh({ file: param(req) }); res.json(made) })
  app.get('/api/care/referrals/:id', care, async (req, res) => { await referrals.staffLetter(req.user, param(req)); res.json(await referrals.printLetter(param(req))) })
  app.post('/api/care/referrals/:id/link', doctor, async (req, res) => { res.json(await referrals.newLink(() => referrals.staffLetter(req.user, param(req)), param(req))) })
  app.post('/api/care/referrals/:id/stop', doctor, async (req, res) => { await referrals.stopLink(() => referrals.staffLetter(req.user, param(req)), param(req)); res.json({}) })
  // Opened by people with no account here, so guessing is slowed down and nothing is kept by caches or search engines.
  const quiet: RequestHandler = (_req, res, next) => { res.set({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' }); next() }
  app.get('/api/referral/:code', linkLimit, quiet, async (req, res) => { res.json(await referrals.readLetter(String(req.params.code))) })
  app.post('/api/referral/:code/reply', linkLimit, quiet, async (req, res) => {
    const { owner, file } = await referrals.replyTo(String(req.params.code), referrals.replyBody.parse(req.body))
    await refresh({ file })
    if (owner) background(notify(owner, 'The other hospital has replied', 'Open your letters to read it.', 'letters'))
    res.json({})
  })

  // ---- The family's own view ----
  const mine = async (req: Request) => ownFile(req.user, await findPerson(req.user, id.nullish().parse((req.method === 'POST' ? req.body?.memberId : req.query.member) || null)))
  app.get('/api/my/scans', patient, async (req, res) => { res.json(await scans.myScans(await mine(req))) })
  app.get('/api/my/scans/:id/images/:image', patient, async (req, res) => { show(res, await scans.myImage(await mine(req), param(req), param(req, 'image'))) })
  app.get('/api/my/letters', patient, async (req, res) => { res.json(await referrals.myReferrals(await mine(req))) })
  app.get('/api/my/letters/:id', patient, async (req, res) => { await referrals.ownLetter(await mine(req), param(req)); res.json(await referrals.printLetter(param(req))) })
  app.post('/api/my/letters/:id/link', patient, async (req, res) => { const file = await mine(req); res.json(await referrals.newLink(() => referrals.ownLetter(file, param(req)), param(req))) })
  app.post('/api/my/letters/:id/stop', patient, async (req, res) => { const file = await mine(req); await referrals.stopLink(() => referrals.ownLetter(file, param(req)), param(req)); res.json({}) })
}
