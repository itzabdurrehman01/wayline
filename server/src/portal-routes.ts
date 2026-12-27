import type { Express, RequestHandler } from 'express'
import { z } from 'zod'
import { requireRole } from './auth.ts'
import { begin } from './sessions.ts'
import { clerkLogin, wrongPortal } from './clerk.ts'
import { myDay, myItems } from './day.ts'
import * as monitors from './monitor/monitors.ts'
import { addNotice, allNotices, noticeBody, removeNotice } from './notices.ts'
import { PORTAL_KEYS } from './portals.ts'
import { halfway } from './twostep.ts'
import { id } from './validate.ts'

export function portalRoutes(app: Express, loginLimit: RequestHandler) {
  const staff = requireRole('reception', 'nurse', 'cashier', 'staff', 'support', 'admin'), care = requireRole('nurse', 'staff'), admin = requireRole('admin')

  app.post('/api/auth/clerk', loginLimit, async (req, res) => {
    const { token, portal } = z.object({ token: z.string().min(20).max(4000), portal: z.enum(PORTAL_KEYS) }).parse(req.body)
    const { user, version, twoStep } = await clerkLogin(token, portal)
    if (user.portal !== portal) return void res.status(409).json({ error: wrongPortal(user), portal: user.portal })
    if (twoStep) return void res.json({ needsCode: halfway(user.id, version) })
    res.json({ ...await begin(req, res, user, version), user })
  })

  app.get('/api/my/day', staff, async (req, res) => { res.json(await myDay(req.user)) })
  app.get('/api/my/items', staff, async (req, res) => { res.json(await myItems(req.user)) })

  app.get('/api/admin/notices', admin, async (_req, res) => { res.json(await allNotices()) })
  app.post('/api/admin/notices', admin, async (req, res) => { await addNotice(req.user, noticeBody.parse(req.body)); res.status(201).json(await allNotices()) })
  app.delete('/api/admin/notices/:id', admin, async (req, res) => { await removeNotice(id.parse(req.params.id)); res.json(await allNotices()) })

  // ---- Bedside monitors ----
  app.get('/api/care/monitors', care, async (req, res) => { res.json(await monitors.board(req.user)) })
  app.get('/api/care/monitors/:id', care, async (req, res) => { res.json(await monitors.read(req.user, id.parse(req.params.id))) })
  app.get('/api/care/stays/:id/monitor', care, async (req, res) => { res.json(await monitors.onStay(req.user, id.parse(req.params.id))) })
  app.post('/api/care/stays/:id/monitor', care, async (req, res) => {
    const made = await monitors.start(req.user, id.parse(req.params.id), monitors.monitorBody.parse(req.body))
    await monitors.tellMonitors()
    res.status(201).json({ id: made })
  })
  app.delete('/api/care/stays/:id/monitor', care, async (req, res) => { await monitors.stop(req.user, id.parse(req.params.id)); await monitors.tellMonitors(); res.json({}) })
  app.post('/api/care/monitor-alerts/:id/seen', care, async (req, res) => {
    await monitors.seen(req.user, id.parse(req.params.id), monitors.seenBody.parse(req.body).done)
    await monitors.tellMonitors()
    res.json({})
  })
  // The hospital's own gateway sends what the bedside machines say.
  app.post('/api/monitors/readings', async (req, res) => {
    monitors.assertGateway(req.get('x-monitor-key'))
    res.json(await monitors.takeAll(monitors.readingsBody.parse(req.body).readings))
  })
}
