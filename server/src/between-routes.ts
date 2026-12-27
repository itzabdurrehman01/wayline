import type { Express, Request, RequestHandler } from 'express'
import { z } from 'zod'
import { requireRole } from './auth.ts'
import * as between from './between.ts'
import { findPerson } from './people.ts'
import { background, broadcast, refreshPatient } from './realtime.ts'
import { ownFile, touched } from './records.ts'
import { tellUser } from './tell.ts'
import { id } from './validate.ts'

/** Doses, readings from home and shared records: what patients do between visits. */
export function betweenRoutes(app: Express, linkLimit: RequestHandler) {
  const patient = requireRole('patient')
  const mine = async (req: Request) => ownFile(req.user, await findPerson(req.user, id.nullish().parse((req.method === 'GET' || req.method === 'DELETE' ? req.query.member : req.body?.memberId) || null)))

  app.get('/api/my/doses', patient, async (req, res) => { res.json(await between.myDoses(await mine(req))) })
  app.post('/api/my/doses', patient, async (req, res) => { const file = await mine(req); await between.tick(file, between.tickBody.parse(req.body)); res.json(await between.myDoses(file)) })
  app.put('/api/my/doses/alerts', patient, async (req, res) => { const file = await mine(req); await between.setDoseAlerts(file, z.object({ on: z.boolean() }).parse(req.body).on); res.json(await between.myDoses(file)) })

  // The doctor may have the file open while the patient adds a reading.
  const refresh = async (file: number) => { const { queueIds, owner } = await touched({ file }); await broadcast({ queueIds }); refreshPatient(owner) }
  app.get('/api/my/readings', patient, async (req, res) => { res.json({ list: await between.homeReadings(await mine(req)) }) })
  app.post('/api/my/readings', patient, async (req, res) => { const file = await mine(req), warnings = await between.addHome(req.user, file, between.homeBody.parse(req.body)); await refresh(file); res.status(201).json({ list: await between.homeReadings(file), warnings }) })
  app.delete('/api/my/readings/:id', patient, async (req, res) => { const file = await mine(req); await between.removeHome(file, id.parse(req.params.id)); await refresh(file); res.json({ list: await between.homeReadings(file) }) })

  app.get('/api/my/shares', patient, async (req, res) => { res.json(await between.myShares(await mine(req))) })
  app.post('/api/my/shares', patient, async (req, res) => { res.status(201).json(await between.share(req.user, await mine(req), between.shareBody.parse(req.body))) })
  app.post('/api/my/shares/:id/stop', patient, async (req, res) => { const file = await mine(req); await between.stopShare(file, id.parse(req.params.id)); res.json(await between.myShares(file)) })
  // Opened without an account, like a letter: slow to guess, and never cached or indexed.
  app.get('/api/shared/:code', linkLimit, async (req, res) => {
    res.set({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' })
    const { owner, first, shownTo, record } = await between.openShared(String(req.params.code))
    refreshPatient(owner)
    if (first) background(tellUser(owner, 'recordOpened', { shownTo }))
    res.json(record)
  })
}
