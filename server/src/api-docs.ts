// The API's own description, read from the routes that are really there, so it can't fall behind them.
import type { Express } from 'express'
import { z } from 'zod'
import * as admin from './admin.ts'
import { ROLES_OF } from './auth.ts'
import * as between from './between.ts'
import * as family from './family.ts'
import { noticeBody } from './notices.ts'
import * as records from './records.ts'
import * as referrals from './referrals.ts'
import * as scans from './scans.ts'
import { triageBody } from './triage.ts'
import * as wards from './wards.ts'
import { hospitalBody } from './hospital.ts'

export const GROUPS: [prefix: string, name: string, about: string][] = [
  ['/api/auth', 'Logging in', 'Start, renew and end a login. Access tokens last 15 minutes.'],
  ['/api/my', 'For patients', 'A patient’s own tokens, bookings, record and bills. Add ?member= or memberId for someone they look after.'],
  ['/api/care', 'Care', 'Patient files, wards, tests, scans and medicines. Staff reach only the patients who are with them.'],
  ['/api/staff', 'Queues and reception', 'Calling patients, bookings, walk-ins and finding people.'],
  ['/api/admin', 'Administration', 'Setting up the hospital, money, insights and records of who did what.'],
  ['/api/fhir', 'Other systems (FHIR R4)', 'Read-only records for systems the hospital has connected.'],
  ['/api/stock', 'Medicine stock', 'Batches, counts and orders from suppliers.'], ['/api/blood', 'Blood bank', 'Bags, donors and requests.'],
  ['/api', 'Open and shared', 'What the website, screens and kiosk show without a login, and the hospital’s shared work.'],
]
export const BODIES: Record<string, z.ZodType> = {
  'post /api/care/files/:id/vitals': records.vitalsBody, 'post /api/care/files/:id/notes': records.noteBody, 'put /api/care/files/:id/details': records.detailsBody, 'put /api/my/health/details': records.detailsBody, 'post /api/my/health/notes': records.noteBody,
  'post /api/my/doses': between.tickBody, 'post /api/my/readings': between.homeBody, 'post /api/my/shares': between.shareBody,
  'put /api/care/tickets/:id/consultation': records.consultationBody, 'post /api/care/tickets/:id/prescriptions': records.prescriptionBody,
  'post /api/care/tickets/:id/scans': scans.scanBody, 'post /api/care/stays/:id/scans': scans.scanBody, 'post /api/care/scans/:id/report': scans.reportBody, 'post /api/care/files/:id/referrals': referrals.referralBody, 'post /api/referral/:code/reply': referrals.replyBody,
  'post /api/care/stays/:id/medicines': wards.medicineBody, 'post /api/care/stays/:id/tasks': wards.taskBody, 'post /api/care/stays/:id/notes': wards.stayNoteBody, 'post /api/care/stays/:id/leave': wards.leaveBody, 'post /api/care/ward-supplies/:id': wards.supplyBody,
  'post /api/care/files/:id/vaccines': family.doseBody, 'post /api/care/files/:id/pregnancy': family.pregnancyBody, 'post /api/care/pregnancies/:id/checks': family.checkBody, 'post /api/care/pregnancies/:id/birth': family.birthBody,
  'post /api/admin/departments': admin.departmentBody, 'post /api/admin/queues': admin.queueBody, 'post /api/admin/staff': admin.staffBody, 'post /api/admin/notices': noticeBody, 'put /api/admin/hospital': hospitalBody, 'post /api/care/tickets/:id/triage': triageBody,
}
type Layer = { route?: { path: string | string[]; methods: Record<string, boolean>; stack: { handle: object; method: string }[] } }
export function describe(app: Express) {
  const found = new Map<string, { method: string; path: string; roles: string[] | null }>()
  for (const { route } of (app.router as unknown as { stack: Layer[] }).stack) {
    if (!route) continue
    const roles = route.stack.map((s) => ROLES_OF.get(s.handle)).find(Boolean) ?? null
    for (const path of [route.path].flat()) if (path.startsWith('/api/')) for (const method of new Set(route.stack.map((s) => s.method))) {
      const key = `${method} ${path}`
      if (!found.has(key)) found.set(key, { method, path, roles })
    }
  }
  const paths: Record<string, Record<string, object>> = {}
  for (const { method, path, roles } of [...found.values()].sort((a, b) => a.path.localeCompare(b.path))) {
    const group = GROUPS.find(([p]) => path === p || path.startsWith(`${p}/`))!, body = BODIES[`${method} ${path}`]
    ;(paths[path.replace(/:(\w+)/g, '{$1}')] ??= {})[method] = {
      tags: [group[1]], operationId: `${method}${path.slice(4).replace(/[:]/g, '').replace(/[/-](\w)/g, (_, c: string) => c.toUpperCase())}`,
      ...(roles && { security: [{ login: [] }], 'x-roles': roles.length ? roles : ['anyone logged in'] }),
      parameters: [...path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: m[1] === 'id' && !path.includes('/fhir/') ? 'integer' : 'string' } })),
      ...(body && { requestBody: { required: true, content: { 'application/json': { schema: z.toJSONSchema(body, { io: 'input', unrepresentable: 'any' }) } } } }),
      responses: { 200: { description: 'Done' }, ...(roles && { 401: { description: 'Not logged in' }, 403: { description: 'Not allowed for this account or patient' } }), ...(method !== 'get' && { 400: { description: 'Something in the request is wrong. `error` says what.' }, 409: { description: 'Someone else changed it first. `error` says what.' } }) },
    }
  }
  return {
    openapi: '3.1.0', info: { title: 'Wayline API', version: '1', description: 'Every answer is JSON. A failed request answers with {"error": "…"} in plain words that can be shown to a person.' },
    tags: GROUPS.map(([, name, description]) => ({ name, description })), paths,
    components: { securitySchemes: { login: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'From /api/auth/login. Renew it at /api/auth/renew.' } } },
  }
}
