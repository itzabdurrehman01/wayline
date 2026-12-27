// Running the hospital's system: two-step login, permissions, data rights, branches, connections, backups and alerts.
import type { Express, Request, RequestHandler } from 'express'
import { z } from 'zod'
import { requireRole, userById, type Role } from './auth.ts'
import { begin } from './sessions.ts'
import { backUpAndCheck } from './backup.ts'
import * as branches from './branches.ts'
import { config } from './config.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'
import * as fhir from './fhir.ts'
import { readForecast } from './forecast.ts'
import { findPerson } from './people.ts'
import { requirePermission } from './permissions.ts'
import * as privacy from './privacy.ts'
import { clean, note, solve, systemState } from './problems.ts'
import { broadcast, disconnectUser } from './realtime.ts'
import * as twostep from './twostep.ts'
import { id } from './validate.ts'

const WORKERS: Role[] = ['reception', 'nurse', 'cashier', 'staff', 'support', 'admin']
const secret = z.string().min(1, 'Enter your password.').max(200), code = z.string().trim().min(6, 'Enter the 6-digit code.').max(20)

export function runningRoutes(app: Express, demo: boolean, limits: { login: RequestHandler; reports: RequestHandler }) {
  const admin = requireRole('admin'), worker = requireRole(...WORKERS), patient = requireRole('patient')
  const param = (req: Request) => id.parse(req.params.id)
  const version = async (userId: number) => (await pool.query('SELECT token_version AS v FROM users WHERE id = $1', [userId])).rows[0].v as number

  // ---- Two-step login ----
  app.post('/api/auth/code', limits.login, async (req, res) => {
    const body = z.object({ ticket: z.string().max(1000), code }).parse(req.body)
    const user = (await userById(await twostep.finishLogin(body.ticket, body.code)))!
    res.json({ ...await begin(req, res, user, await version(user.id)), user })
  })
  app.get('/api/my/security', worker, async (req, res) => { res.json({ ...await twostep.readSecurity(req.user), demo }) })
  if (demo) app.post('/api/my/security/:step', () => { throw new HttpError(403, 'This is switched off in the public demo.') })
  app.post('/api/my/security/start', worker, limits.login, async (req, res) => { res.json(await twostep.startSetup(req.user, z.object({ password: secret }).parse(req.body).password)) })
  app.post('/api/my/security/confirm', worker, limits.login, async (req, res) => {
    const { codes, version } = await twostep.confirmSetup(req.user, z.object({ code }).parse(req.body).code)
    disconnectUser(req.user.id)
    res.json({ codes, ...await begin(req, res, req.user, version) })
  })
  app.post('/api/my/security/codes', worker, limits.login, async (req, res) => { res.json(await twostep.replaceCodes(req.user, z.object({ code }).parse(req.body).code)) })
  app.post('/api/my/security/off', worker, limits.login, async (req, res) => {
    const body = z.object({ password: secret, code }).parse(req.body)
    await twostep.turnOff(req.user, body.password, body.code)
    res.json(await twostep.readSecurity(req.user))
  })
  app.put('/api/admin/two-step', admin, async (req, res) => { await twostep.requireTwoStep(req.user, z.object({ on: z.boolean() }).parse(req.body).on); res.json({}) })
  app.post('/api/admin/staff/:id/two-step-reset', admin, async (req, res) => { await twostep.resetTwoStep(param(req)); disconnectUser(param(req)); res.json({}) })

  // ---- Patients' rights over their data ----
  const member = id.nullish()
  const personIn = (req: Request) => findPerson(req.user, req.method === 'GET' ? member.parse(req.query.member || null) : member.parse(req.body?.memberId))
  app.get('/api/my/privacy', patient, async (req, res) => { res.json(await privacy.readPrivacy(req.user, await personIn(req))) })
  app.put('/api/my/privacy', patient, async (req, res) => {
    const person = await personIn(req)
    await privacy.setSharing(req.user, person, z.object({ sharing: z.boolean() }).parse(req.body).sharing)
    res.json(await privacy.readPrivacy(req.user, person))
  })
  app.post('/api/my/privacy/copy', patient, async (req, res) => { res.json({ link: privacy.copyLink(req.user, await version(req.user.id)) }) })
  app.get('/api/my-copy/:token', limits.login, async (req, res) => {
    const token = String(req.params.token), copy = await privacy.everything(await privacy.ownerOfCopy(token))
    res.set({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
    if (req.query.as === 'json') return void res.set('content-disposition', 'attachment; filename="wayline-my-data.json"').json(copy)
    res.type('html').send(privacy.copyPage(copy, token))
  })
  app.post('/api/my/privacy/close', patient, limits.login, async (req, res) => {
    // Demo guests never had a password to type.
    const typed = demo && req.user.email.endsWith('@demo.invalid') ? null : z.object({ password: secret }).parse(req.body).password
    if (demo && typed !== null) throw new HttpError(403, 'This is switched off in the public demo.')
    const { queueIds } = await privacy.closeAccount(req.user, typed)
    disconnectUser(req.user.id)
    await broadcast({ queueIds })
    res.json({})
  })
  app.get('/api/admin/retention', admin, async (_req, res) => { res.json(await privacy.retention()) })
  app.put('/api/admin/retention', admin, async (req, res) => { res.json(await privacy.keepFor(privacy.keepBody.parse(req.body))) })

  // ---- Branches ----
  app.get('/api/branches', async (_req, res) => { res.json(await branches.listBranches()) })
  app.post('/api/admin/branches', admin, async (req, res) => { await branches.saveBranch(null, branches.branchBody.parse(req.body)); res.status(201).json({}) })
  app.put('/api/admin/branches/:id', admin, async (req, res) => { await branches.saveBranch(param(req), branches.branchBody.parse(req.body)); res.json({}) })
  app.delete('/api/admin/branches/:id', admin, async (req, res) => { await branches.removeBranch(param(req)); res.json({}) })

  // ---- Other health systems ----
  fhir.fhirRoutes(app)
  app.get('/api/admin/connections', admin, async (_req, res) => { res.json(await fhir.listConnections()) })
  app.post('/api/admin/connections', admin, async (req, res) => { res.status(201).json(await fhir.connect(req.user, fhir.connectionBody.parse(req.body))) })
  app.delete('/api/admin/connections/:id', admin, async (req, res) => { await fhir.disconnect(param(req)); res.json({}) })

  app.get('/api/admin/forecast', requirePermission('insights'), async (_req, res) => { res.json(await readForecast()) })

  // ---- Backups and problems ----
  app.get('/api/admin/system', admin, async (_req, res) => { res.json(await systemState()) })
  app.post('/api/admin/system/backup', admin, async (_req, res) => {
    if (!config.backupDir) throw new HttpError(409, 'Backups aren’t set up on this server yet.')
    try { await backUpAndCheck() } catch (e) { throw new HttpError(500, `The backup failed: ${(e as Error).message}`) }
    res.json(await systemState())
  })
  app.post('/api/admin/problems/:id/solved', admin, async (req, res) => { await solve(param(req)); res.json(await systemState()) })
  // Anyone's browser can send these, so they're cleaned, short and few.
  app.post('/api/problems', limits.reports, async (req, res) => {
    const body = z.object({ message: z.string().min(1).max(2000), page: z.string().max(200).default(''), from: z.enum(['browser', 'phone']).default('browser') }).parse(req.body)
    const { rows: [{ many }] } = await pool.query(`SELECT count(*) >= 200 AS many FROM problems WHERE source IN ('browser', 'phone') AND solved_at IS NULL`)
    if (!many) await note(body.from, clean(body.message), body.page.replace(/[?#].*/, ''))
    res.sendStatus(204)
  })
}
