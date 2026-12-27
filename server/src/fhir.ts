// Read-only HL7 FHIR R4, the standard way health systems exchange records. Another system
// sees only patients who agreed to sharing, and every reading is kept for the patient to see.
import { createHash, randomBytes } from 'node:crypto'
import type { Express, Request, Response } from 'express'
import { z } from 'zod'
import type { User } from './auth.ts'
import { config } from './config.ts'
import { pool } from './db.ts'
import { HttpError } from './errors.ts'
import { hospitalInfo } from './hospital.ts'
import { TESTS, type Result } from './tests.ts'

type Resource = { resourceType: string; id: string; [key: string]: unknown }
const TYPES = ['Encounter', 'Observation', 'Condition', 'AllergyIntolerance', 'MedicationRequest', 'MedicationStatement'] as const
const LOINC = 'http://loinc.org', UCUM = 'http://unitsofmeasure.org', TERMS = 'http://terminology.hl7.org/CodeSystem'
const coded = (code: string | undefined, text: string) => ({ ...(code && { coding: [{ system: LOINC, code, display: text }] }), text })
const term = (system: string, code: string) => ({ coding: [{ system: `${TERMS}/${system}`, code }] })
const amount = (value: number, unit: string, code = unit) => ({ value, unit, system: UCUM, code })
const compact = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '')) as T

const LAB_CODES: Record<string, string> = {
  Haemoglobin: '718-7', 'White cells': '6690-2', Platelets: '777-3', HbA1c: '4548-4', Creatinine: '2160-0', Urea: '3091-6', ALT: '1742-6', Bilirubin: '1975-2', 'Total cholesterol': '2093-3', LDL: '2089-1', TSH: '3016-3',
}
const UNITS: Record<string, string> = { '10⁹/L': '10*9/L', 'mIU/L': 'm[IU]/L' }

/** One file as FHIR resources, the patient first. Leaves out the doctor's working notes, as the patient's app does. */
export async function recordOf(fileId: number): Promise<Resource[]> {
  const rows = async (sql: string) => (await pool.query(sql, [fileId])).rows
  const [[f], visits, stays, notes, vitals, diagnoses, medicines, orders] = await Promise.all([
    rows(`SELECT id, 'H-' || lpad(id::text, 6, '0') AS number, name, phone, born, sex FROM patient_files WHERE id = $1 AND erased_at IS NULL`),
    rows(`SELECT v.id, v.created_at, v.day < current_date OR NOT EXISTS (SELECT 1 FROM tickets t WHERE t.visit_id = v.id AND t.status IN ('waiting', 'called', 'serving', 'skipped')) AS over,
            (SELECT max(finished_at) FROM tickets t WHERE t.visit_id = v.id) AS ended, (SELECT string_agg(DISTINCT d.name, ', ') FROM tickets t JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id WHERE t.visit_id = v.id) AS places
          FROM visits v WHERE v.file_id = $1 ORDER BY v.id DESC LIMIT 200`),
    rows(`SELECT s.id, s.reason, s.admitted_at, s.left_at, w.name AS ward FROM stays s JOIN wards w ON w.id = s.ward_id WHERE s.file_id = $1 AND s.admitted_at IS NOT NULL ORDER BY s.id DESC LIMIT 50`),
    rows(`SELECT id, kind, name, detail, added_at FROM health_notes WHERE file_id = $1 AND removed_at IS NULL ORDER BY id`),
    rows(`SELECT r.* FROM vitals r JOIN visits v ON v.id = r.visit_id WHERE v.file_id = $1 ORDER BY r.id DESC LIMIT 200`),
    rows(`SELECT c.ticket_id AS id, c.visit_id, c.diagnosis, c.updated_at FROM consultations c JOIN visits v ON v.id = c.visit_id WHERE v.file_id = $1 AND c.diagnosis <> '' ORDER BY c.ticket_id DESC LIMIT 200`),
    rows(`SELECT p.id, p.visit_id, p.at, p.medicine, p.dose, p.how_often, p.days, p.note, p.status, u.name AS doctor FROM prescriptions p JOIN visits v ON v.id = p.visit_id LEFT JOIN users u ON u.id = p.by_id WHERE v.file_id = $1 AND p.status <> 'cancelled' ORDER BY p.id DESC LIMIT 300`),
    rows(`SELECT o.id, o.visit_id, o.test, o.results, o.done_at, o.corrected_at FROM lab_orders o JOIN visits v ON v.id = o.visit_id WHERE v.file_id = $1 AND o.status = 'done' ORDER BY o.id DESC LIMIT 200`),
  ])
  if (!f) throw new HttpError(404, 'That patient isn’t here, or hasn’t agreed to share their record.')
  const subject = { reference: `Patient/${f.id}` }, encounter = (id: number) => ({ reference: `Encounter/visit-${id}` })
  const reading = (id: string, at: Date, visit: number, category: string, rest: object): Resource =>
    ({ resourceType: 'Observation', id, status: 'final', category: [term('observation-category', category)], subject, encounter: encounter(visit), effectiveDateTime: at.toISOString(), ...rest } as Resource)
  return [
    compact({ resourceType: 'Patient', id: String(f.id), identifier: [{ system: `${config.publicUrl}/fhir/hospital-number`, value: f.number }], name: [{ text: f.name }],
      telecom: f.phone ? [{ system: 'phone', value: f.phone }] : undefined, gender: f.sex ?? 'unknown', birthDate: f.born }),
    ...visits.map((v) => compact({ resourceType: 'Encounter', id: `visit-${v.id}`, status: v.over ? 'finished' : 'in-progress', class: { system: `${TERMS}/v3-ActCode`, code: 'AMB' }, subject,
      type: v.places ? [{ text: v.places }] : undefined, period: compact({ start: v.created_at.toISOString(), end: v.over ? v.ended?.toISOString() : undefined }) })),
    ...stays.map((s) => ({ resourceType: 'Encounter', id: `stay-${s.id}`, status: s.left_at ? 'finished' : 'in-progress', class: { system: `${TERMS}/v3-ActCode`, code: 'IMP' }, subject, type: [{ text: s.ward }],
      reasonCode: [{ text: s.reason }], period: compact({ start: s.admitted_at.toISOString(), end: s.left_at?.toISOString() }) })),
    ...notes.map((n): Resource => n.kind === 'allergy'
      ? compact({ resourceType: 'AllergyIntolerance', id: `note-${n.id}`, clinicalStatus: term('allergyintolerance-clinical', 'active'), code: { text: n.name }, patient: subject, recordedDate: n.added_at.toISOString(), note: n.detail ? [{ text: n.detail }] : undefined })
      : n.kind === 'condition'
        ? compact({ resourceType: 'Condition', id: `note-${n.id}`, clinicalStatus: term('condition-clinical', 'active'), category: [term('condition-category', 'problem-list-item')], code: { text: n.name }, subject, recordedDate: n.added_at.toISOString(), note: n.detail ? [{ text: n.detail }] : undefined })
        : compact({ resourceType: 'MedicationStatement', id: `note-${n.id}`, status: 'active', medicationCodeableConcept: { text: n.name }, subject, dosage: n.detail ? [{ text: n.detail }] : undefined })),
    ...diagnoses.map((d) => ({ resourceType: 'Condition', id: `diagnosis-${d.id}`, category: [term('condition-category', 'encounter-diagnosis')], code: { text: d.diagnosis }, subject, encounter: encounter(d.visit_id), recordedDate: d.updated_at.toISOString() })),
    ...vitals.flatMap((r) => {
      const one = (what: string, code: string, name: string, value: number | null, unit: string, ucum: string) =>
        value === null ? [] : [reading(`vitals-${r.id}-${what}`, r.at, r.visit_id, 'vital-signs', { code: coded(code, name), valueQuantity: amount(value, unit, ucum) })]
      return [
        ...one('temperature', '8310-5', 'Body temperature', r.temperature, '°C', 'Cel'), ...one('pulse', '8867-4', 'Heart rate', r.pulse, 'per minute', '/min'),
        ...one('oxygen', '59408-5', 'Oxygen saturation', r.oxygen, '%', '%'), ...one('weight', '29463-7', 'Body weight', r.weight, 'kg', 'kg'),
        ...(r.systolic === null ? [] : [reading(`vitals-${r.id}-pressure`, r.at, r.visit_id, 'vital-signs', { code: coded('85354-9', 'Blood pressure'), component: [
          { code: coded('8480-6', 'Systolic blood pressure'), valueQuantity: amount(r.systolic, 'mmHg', 'mm[Hg]') }, { code: coded('8462-4', 'Diastolic blood pressure'), valueQuantity: amount(r.diastolic, 'mmHg', 'mm[Hg]') }] })]),
      ]
    }),
    ...orders.flatMap((o) => (o.results as Result[]).map((r, i) => ({
      ...reading(`result-${o.id}-${i + 1}`, o.done_at, o.visit_id, 'laboratory', {
        code: coded(o.test === 'urine' ? undefined : LAB_CODES[r.name], `${r.name} (${TESTS[o.test]?.name ?? o.test})`),
        ...(r.unit ? { valueQuantity: amount(Number(r.value), r.unit, UNITS[r.unit]) } : { valueString: r.value }),
        interpretation: [term('v3-ObservationInterpretation', r.outside ? 'A' : 'N')], referenceRange: [{ text: r.usual }] }),
      status: o.corrected_at ? 'corrected' : 'final' }))),
    ...medicines.map((p) => compact({ resourceType: 'MedicationRequest', id: `prescription-${p.id}`, status: ({ ordered: 'active', given: 'completed', not_given: 'stopped' } as Record<string, string>)[p.status], intent: 'order',
      medicationCodeableConcept: { text: p.medicine }, subject, encounter: encounter(p.visit_id), authoredOn: p.at.toISOString(), requester: p.doctor ? { display: p.doctor } : undefined,
      dosageInstruction: [{ text: [p.dose, p.how_often, p.days && `for ${p.days} days`, p.note].filter(Boolean).join(', ') }] })),
  ]
}
export const bundle = (resources: Resource[], type = 'searchset') => ({
  resourceType: 'Bundle', type, ...(type === 'searchset' && { total: resources.length }), timestamp: new Date().toISOString(),
  entry: resources.map((resource) => ({ fullUrl: `${config.publicUrl}/fhir/${resource.resourceType}/${resource.id}`, resource })),
})

// ---- Connections: one key for each system ----
const hash = (key: string) => createHash('sha256').update(key).digest('hex')
export const connectionBody = z.object({ name: z.string().trim().min(2, 'Enter the system’s name.').max(80) })
export async function connect(user: User, c: z.infer<typeof connectionBody>) {
  const key = `wl_${randomBytes(24).toString('hex')}`
  await pool.query('INSERT INTO connections (name, key_hash, ending, by_id) VALUES ($1, $2, $3, $4)', [c.name, hash(key), key.slice(-4), user.id])
  return { key }
}
export const disconnect = (connectionId: number) => pool.query('UPDATE connections SET stopped_at = now() WHERE id = $1 AND stopped_at IS NULL', [connectionId])
export async function listConnections() {
  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.ending, c.made_at AS "madeAt", c.used_at AS "usedAt", c.stopped_at AS "stoppedAt", (SELECT count(DISTINCT file_id) FROM connection_reads r WHERE r.connection_id = c.id) AS patients FROM connections c ORDER BY c.stopped_at NULLS FIRST, c.id DESC`)
  const { rows: [{ sharing }] } = await pool.query('SELECT count(*) AS sharing FROM patient_files WHERE sharing')
  return { connections: rows, sharing, address: `${config.publicUrl}/fhir` }
}

export function fhirRoutes(app: Express) {
  const send = (res: Response, body: object, status = 200) => res.status(status).type('application/fhir+json; charset=utf-8').set('cache-control', 'no-store').send(JSON.stringify(body))
  const outcome = (e: HttpError) => ({ resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: e.status === 404 ? 'not-found' : e.status === 401 ? 'login' : 'invalid', diagnostics: e.message }] })
  const route = (path: string, work: (req: Request, connection: number) => Promise<object>) => app.get(`/fhir${path}`, async (req, res) => {
    try {
      const { rows: [c] } = await pool.query('UPDATE connections SET used_at = now() WHERE key_hash = $1 AND stopped_at IS NULL RETURNING id', [hash(req.headers.authorization?.replace(/^Bearer /, '') ?? '')])
      if (!c) throw new HttpError(401, 'Send the key from the hospital’s Connections page as a bearer token.')
      send(res, await work(req, c.id))
    } catch (e) { if (!(e instanceof HttpError)) throw e; send(res, outcome(e), e.status) }
  })
  /** The one way to a file: only with the patient's agreement, and always noted. */
  const shared = async (connection: number, wanted: unknown, what: string) => {
    const number = /^(?:Patient\/)?(?:H-)?(\d{1,9})$/.exec(String(wanted ?? ''))?.[1]
    if (!number) throw new HttpError(400, 'Name one patient by id, or by hospital number such as H-000012.')
    const { rowCount } = await pool.query(
      `WITH f AS (SELECT id FROM patient_files WHERE id = $2 AND sharing AND erased_at IS NULL),
            n AS (INSERT INTO connection_reads (connection_id, file_id, what) SELECT $1, id, $3 FROM f) SELECT 1 FROM f`, [connection, Number(number), what])
    if (!rowCount) throw new HttpError(404, 'That patient isn’t here, or hasn’t agreed to share their record.')
    return recordOf(Number(number))
  }
  app.get('/fhir/metadata', async (_req, res) => {
    const { name } = await hospitalInfo()
    send(res, { resourceType: 'CapabilityStatement', status: 'active', date: '2026-12-27', kind: 'instance', fhirVersion: '4.0.1', format: ['json'], software: { name: 'Wayline' }, implementation: { description: name || 'Wayline', url: `${config.publicUrl}/fhir` },
      rest: [{ mode: 'server', security: { description: 'A key for each system, sent as a bearer token. Only patients who agreed to sharing can be read.' }, resource: [
        { type: 'Patient', interaction: [{ code: 'read' }, { code: 'search-type' }], searchParam: [{ name: 'identifier', type: 'token' }, { name: '_id', type: 'token' }], operation: [{ name: 'everything', definition: 'http://hl7.org/fhir/OperationDefinition/Patient-everything' }] },
        ...TYPES.map((type) => ({ type, interaction: [{ code: 'search-type' }], searchParam: [{ name: 'patient', type: 'reference' }] }))] }] })
  })
  route('/Patient', async (req, c) => {
    try { return bundle([(await shared(c, req.query._id ?? String(req.query.identifier ?? '').split('|').pop(), 'Name and details'))[0]]) }
    catch (e) { if (e instanceof HttpError && e.status === 404) return bundle([]); throw e } // a search that finds nothing isn't an error
  })
  route('/Patient/:id', async (req, c) => (await shared(c, req.params.id, 'Name and details'))[0])
  route('/Patient/:id/$everything', async (req, c) => bundle(await shared(c, req.params.id, 'The whole record')))
  for (const type of TYPES) route(`/${type}`, async (req, c) => bundle((await shared(c, req.query.patient ?? req.query.subject, type)).filter((r) => r.resourceType === type)))
  app.use('/fhir', (_req, res) => { send(res, outcome(new HttpError(404, 'Wayline doesn’t offer that. See /fhir/metadata.')), 404) })
}
