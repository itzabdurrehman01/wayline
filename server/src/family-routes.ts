import type { Express, Request } from 'express'
import { requireRole } from './auth.ts'
import * as family from './family.ts'
import { findPerson } from './people.ts'
import { broadcast, refreshPatient } from './realtime.ts'
import { openFile, ownFile, touched } from './records.ts'
import { id } from './validate.ts'
import { assertWardStaff } from './wards.ts'

/** The vaccination card, pregnancy and births, for staff and for the family. */
export function familyRoutes(app: Express) {
  const care = requireRole('nurse', 'staff'), patient = requireRole('patient')
  const param = (req: Request) => id.parse(req.params.id)
  const refresh = async (file: number) => { const { queueIds, owner } = await touched({ file }); await broadcast({ queueIds }); refreshPatient(owner) }

  app.get('/api/care/files/:id/family', care, async (req, res) => { const f = await family.readFamily(req.user, param(req)); await openFile(req.user, param(req)); res.json(f) })
  app.post('/api/care/files/:id/vaccines', care, async (req, res) => { await family.giveDoses(req.user, param(req), family.doseBody.parse(req.body)); await refresh(param(req)); res.json({}) })
  app.delete('/api/care/files/:id/vaccines/:dose', care, async (req, res) => { await family.removeDose(req.user, param(req), id.parse(req.params.dose)); await refresh(param(req)); res.json({}) })
  app.post('/api/care/files/:id/pregnancy', care, async (req, res) => { await family.startPregnancy(req.user, param(req), family.pregnancyBody.parse(req.body)); await refresh(param(req)); res.json({}) })
  const onPregnancy = (path: string, work: (req: Request) => Promise<{ fileId: number; concerns?: string[] }>) => app.post(`/api/care/pregnancies/:id/${path}`, care, async (req, res) => {
    const { fileId, concerns } = await work(req)
    await refresh(fileId)
    res.json({ concerns: concerns ?? [] })
  })
  onPregnancy('checks', (req) => family.addCheck(req.user, param(req), family.checkBody.parse(req.body)))
  onPregnancy('birth', (req) => family.recordBirth(req.user, param(req), family.birthBody.parse(req.body)))
  onPregnancy('end', (req) => family.endPregnancy(req.user, param(req), family.endBody.parse(req.body).note))

  // Lists for doctors and nurses, not the laboratory or pharmacy.
  app.get('/api/care/vaccines', care, async (req, res) => { await assertWardStaff(req.user); res.json(await family.childrenDue()) })
  app.get('/api/care/maternity', care, async (req, res) => { await assertWardStaff(req.user); res.json(await family.maternity()) })

  // ---- The family's own view ----
  const mine = async (req: Request) => ownFile(req.user, await findPerson(req.user, id.nullish().parse((req.method === 'POST' ? req.body?.memberId : req.query.member) || null)))
  app.get('/api/my/family', patient, async (req, res) => { res.json(await family.myFamily(await mine(req))) })
  app.post('/api/my/vaccines', patient, async (req, res) => { const file = await mine(req); await family.tellDoses(req.user, file, family.doseBody.parse(req.body)); res.json(await family.myFamily(file)) })
  app.delete('/api/my/vaccines/:id', patient, async (req, res) => { const file = await mine(req); await family.removeDose(req.user, file, param(req)); res.json(await family.myFamily(file)) })
}
