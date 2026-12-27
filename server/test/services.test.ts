// What patients ask for between visits, the page of work behind each portal, and who may open which.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { active, call, callNext, fillWards, autopilotUser, pool, queues, tokens, walkIn, eraseOld, fillHouse } from './setup.ts'
const { guestPast, fillRequests, answerGuests } = await import('../src/demo-guest.ts')

const stock = () => pool.query(`INSERT INTO batches (medicine_id, number, expires, packs) SELECT id, 'T1', current_date + 90, 5 FROM medicines WHERE name = 'Metformin 500 mg'`)

/** The patient sees the doctor, who orders a medicine and a test, and goes home. */
async function seen(prescribe = { medicine: 'Metformin 500 mg', dose: '1 tablet', howOften: 'Twice a day', days: 30 }) {
  await call('patient', 'POST', '/api/my/join', { queueId: queues.A })
  const visit = (await call('patient', 'GET', '/api/my/visit')).body
  await call('reception', 'POST', `/api/staff/tickets/${visit.active.id}/check-in`)
  const board = (await callNext('doctor', 'A')).body, t = active(board)
  await call('doctor', 'POST', `/api/staff/tickets/${t.id}/start`)
  assert.equal((await call('doctor', 'POST', `/api/care/tickets/${t.id}/prescriptions`, prescribe)).status, 200)
  assert.equal((await call('doctor', 'POST', `/api/care/tickets/${t.id}/tests`, { tests: ['sugar'] })).status, 200)
  return { ticket: t.id as number, file: t.fileId as number, visit: visit.id as number }
}
/** …then collects the medicine at the pharmacy. */
async function served() {
  await stock()
  const s = await seen()
  await call('doctor', 'POST', `/api/staff/tickets/${s.ticket}/complete`, { route: [queues.P] })
  const { body: work } = await call('pharmacy', 'GET', '/api/care/worklist')
  assert.deepEqual(work.work.map((w: any) => [w.what, w.place]), [['Metformin 500 mg, 1 tablet', 'here']])
  assert.equal((await call('pharmacy', 'POST', `/api/care/prescriptions/${work.work[0].id}/handled`, { given: true })).status, 200)
  const t = active((await callNext('pharmacy', 'P')).body)
  await call('pharmacy', 'POST', `/api/staff/tickets/${t.id}/start`)
  await call('pharmacy', 'POST', `/api/staff/tickets/${t.id}/complete`)
  assert.equal((await call('patient', 'GET', '/api/my/visit')).body.active, null)
  return { ...s, prescription: work.work[0].id as number }
}
const ask = (prescriptionId: number, extra = {}) => call('patient', 'POST', '/api/my/repeats', { prescriptionId, ...extra })

test('a medicine can be asked for again, approved by its clinic and collected with a pharmacy token', async () => {
  const s = await seen()
  const { rows: [open] } = await pool.query('SELECT id FROM prescriptions')
  assert.equal((await ask(open.id)).status, 409) // not handed over yet
  await call('doctor', 'POST', `/api/staff/tickets/${s.ticket}/complete`, { route: [] })
  await pool.query(`UPDATE prescriptions SET status = 'given', handled_at = now()`)

  assert.equal((await ask(99_999)).status, 404)
  const asked = await ask(open.id, { note: 'Four left' })
  assert.deepEqual([asked.status, asked.body[0].status, asked.body[0].queue], [201, 'asked', (await pool.query('SELECT name FROM queues WHERE id = $1', [queues.A])).rows[0].name])
  assert.equal((await ask(open.id)).body.error, 'You’ve already asked for this medicine.')
  const request = asked.body[0].id

  // Only doctors of that clinic see it and decide. A refusal needs a reason.
  assert.equal((await call('doctor3', 'GET', '/api/care/repeats')).body.open.length, 0)
  assert.equal((await call('doctor3', 'POST', `/api/care/repeats/${request}`, { yes: true })).status, 404)
  for (const who of ['patient', 'reception', 'nurse', 'cashier', 'support', 'admin']) assert.equal((await call(who, 'POST', `/api/care/repeats/${request}`, { yes: true })).status, 403, who)
  const { body: desk } = await call('doctor', 'GET', '/api/care/repeats')
  assert.deepEqual([desk.open[0].medicine, desk.open[0].note, desk.open[0].timesThisYear], ['Metformin 500 mg', 'Four left', 1])
  assert.ok((await call('doctor', 'GET', '/api/my/day')).body.items.some((i: any) => i.to === '/repeats'))
  assert.equal((await call('doctor', 'POST', `/api/care/repeats/${request}`, { yes: false })).status, 400)
  assert.equal((await call('patient', 'POST', `/api/my/repeats/${request}/collect`)).status, 409) // not approved yet
  assert.equal((await call('doctor', 'POST', `/api/care/repeats/${request}`, { yes: true })).status, 200)
  assert.equal((await call('doctor', 'POST', `/api/care/repeats/${request}`, { yes: false, reply: 'Changed my mind' })).status, 409)

  // Pressing twice takes one token and makes one prescription.
  const both = await Promise.all([1, 2].map(() => call('patient', 'POST', `/api/my/repeats/${request}/collect`)))
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409])
  const visit = both.find((r) => r.status === 201)!.body
  assert.match(visit.active.token, /^P-/)
  const { body: work } = await call('pharmacy', 'GET', '/api/care/worklist')
  assert.deepEqual(work.work.map((w: any) => [w.what, w.place, w.doctor]), [['Metformin 500 mg, 1 tablet', 'coming', desk.open[0] && (await pool.query(`SELECT name FROM users WHERE email = 'doctor@demo.test'`)).rows[0].name]])
  // The pharmacist handles it like any other, so stock and the bill follow.
  await stock()
  await call('reception', 'POST', `/api/staff/tickets/${visit.active.id}/check-in`)
  assert.equal((await call('pharmacy', 'POST', `/api/care/prescriptions/${work.work[0].id}/handled`, { given: true })).status, 200)
  assert.equal((await pool.query(`SELECT count(*) AS n FROM charges WHERE source = 'medicine:' || $1`, [work.work[0].id])).rows[0].n, 1)
  assert.equal((await pool.query('SELECT packs FROM batches')).rows[0].packs, 4)
  // Asking for the repeat again still goes to the clinic, not to the pharmacy.
  const again = await ask(work.work[0].id)
  assert.equal(again.body[0].status, 'asked')
  assert.equal((await call('doctor', 'GET', '/api/care/repeats')).body.open.length, 1)
})

test('a repeat is refused when the patient has since become allergic, and an approval runs out', async () => {
  const s = await served()
  const { body: [r] } = await ask(s.prescription)
  await call('patient', 'POST', '/api/my/health/notes', { kind: 'allergy', name: 'Metformin' })
  const clash = await call('doctor', 'POST', `/api/care/repeats/${r.id}`, { yes: true })
  assert.deepEqual([clash.status, /allergic to Metformin/.test(clash.body.error)], [409, true])
  assert.equal((await call('doctor', 'POST', `/api/care/repeats/${r.id}`, { yes: false, reply: 'Please come in.' })).status, 200)
  assert.deepEqual((({ status, reply }) => [status, reply])((await call('patient', 'GET', '/api/my/repeats')).body[0]), ['refused', 'Please come in.'])

  await pool.query('DELETE FROM health_notes')
  const { body: [second] } = await ask(s.prescription)
  await call('doctor', 'POST', `/api/care/repeats/${second.id}`, { yes: true })
  await pool.query(`UPDATE repeat_requests SET decided_at = now() - interval '31 days' WHERE id = $1`, [second.id])
  assert.equal((await call('patient', 'GET', '/api/my/repeats')).body[0].status, 'expired')
  assert.equal((await call('patient', 'POST', `/api/my/repeats/${second.id}/collect`)).status, 409)
  assert.equal((await ask(s.prescription)).status, 201) // so they can ask once more
})

test('one person can’t use, cancel or read another’s requests', async () => {
  const s = await served()
  const { body: [r] } = await ask(s.prescription)
  await call('patient', 'POST', '/api/my/questions', { topic: 'other', text: 'Is there parking?' })
  const other = await call(null, 'POST', '/api/auth/register', { name: 'Someone Else', email: `else-${Date.now()}@example.test`, password: 'long-enough-1' })
  tokens.stranger = other.body.token
  assert.equal((await call('stranger', 'POST', '/api/my/repeats', { prescriptionId: s.prescription })).status, 404)
  for (const what of ['collect', 'cancel']) assert.notEqual((await call('stranger', 'POST', `/api/my/repeats/${r.id}/${what}`)).status, 200)
  assert.equal((await call('stranger', 'GET', `/api/my/visits/${s.visit}`)).status, 404)
  assert.equal((await call('stranger', 'DELETE', `/api/my/questions/1`)).status, 409)
  assert.deepEqual([(await call('stranger', 'GET', '/api/my/repeats')).body, (await call('stranger', 'GET', '/api/my/questions')).body], [[], []])
  assert.equal((await call('patient', 'POST', `/api/my/repeats/${r.id}/cancel`)).status, 200)
  const { body: visit } = await call('patient', 'GET', `/api/my/visits/${s.visit}`)
  assert.deepEqual([visit.steps.length, visit.medicines.length, visit.tests.length], [2, 1, 1])
  assert.equal(JSON.stringify(visit).includes('complaint'), false) // the doctor's working notes stay out
})

test('patients ask, reception answers once, and administrators see what is said but not by whom', async () => {
  const post = (text: string, topic = 'complaint') => call('patient', 'POST', '/api/my/questions', { topic, text })
  assert.equal((await post('Hi')).status, 400)
  const { body: [q] } = await post('The lift was broken all day.')
  for (const who of ['nurse', 'doctor', 'lab', 'cashier', 'support', 'patient']) assert.equal((await call(who, 'GET', '/api/staff/questions')).status, 403, who)
  const { body: desk } = await call('reception', 'GET', '/api/staff/questions')
  assert.deepEqual([desk.open[0].text, 'fileId' in desk.open[0]], ['The lift was broken all day.', false])
  assert.equal((await call('reception', 'GET', '/api/my/day')).body.items.find((i: any) => i.to === '/questions').level, 'important')
  const answers = await Promise.all(['reception', 'admin'].map((who) => call(who, 'POST', `/api/staff/questions/${q.id}/answer`, { answer: 'It works again.' })))
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409])
  assert.equal((await call('patient', 'GET', '/api/my/questions')).body[0].answer, 'It works again.')
  assert.equal((await call('patient', 'DELETE', `/api/my/questions/${q.id}`)).status, 409)

  const { body: voice } = await call('admin', 'GET', '/api/admin/voice')
  assert.deepEqual([voice.topics, voice.questions[0].text, 'name' in voice.questions[0]], [[{ topic: 'complaint', n: 1, open: 0 }], 'The lift was broken all day.', false])
  const many = await Promise.all(Array.from({ length: 8 }, (_, i) => post(`Question number ${i}`, 'other')))
  assert.equal(many.filter((r) => r.status === 201).length, 5) // even all at once
})

test('a doctor reads the results of tests they ordered, every opening is recorded, and a correction is unread again', async () => {
  const s = await seen()
  await call('doctor', 'POST', `/api/staff/tickets/${s.ticket}/complete`, { route: [queues.L] })
  const { body: work } = await call('lab', 'GET', '/api/care/worklist')
  assert.deepEqual([work.kind, work.work[0].what], ['lab', 'Fasting blood sugar'])
  const id = work.work[0].id
  assert.equal((await call('doctor', 'GET', '/api/care/results')).body.waiting.length, 1)
  assert.equal((await call('doctor', 'GET', `/api/care/results/${id}`)).status, 404) // not done yet
  assert.equal((await call('lab', 'POST', `/api/care/tests/${id}/result`, { values: { Glucose: '190' }, note: '' , correct: false })).status, 200)
  const inbox = async () => (await call('doctor', 'GET', '/api/care/results')).body.results
  const [r] = await inbox()
  assert.deepEqual([r.outside, r.readAt, 'results' in r], [true, null, false]) // the list never carries the values
  await pool.query('DELETE FROM file_views')
  assert.equal((await call('doctor', 'GET', `/api/care/results/${id}`)).body.results[0].value, '190')
  assert.equal((await pool.query('SELECT count(*) AS n FROM file_views WHERE file_id = $1', [s.file])).rows[0].n, 1)
  for (const who of ['doctor3', 'lab', 'emergency']) assert.equal((await call(who, 'GET', `/api/care/results/${id}`)).status, 404, who)
  assert.equal((await call('doctor3', 'POST', `/api/care/results/${id}/read`)).status, 409)
  assert.equal((await call('doctor', 'POST', `/api/care/results/${id}/read`)).status, 200)
  assert.ok((await inbox())[0].readAt)
  await call('lab', 'POST', `/api/care/tests/${id}/result`, { values: { Glucose: '119' }, note: '', correct: true })
  assert.deepEqual((({ readAt, corrected }) => [readAt, corrected])((await inbox())[0]), [null, true])
})

test('each list of work opens only for the people who do that work', async () => {
  const everyone = ['reception', 'nurse', 'doctor', 'emergency', 'lab', 'pharmacy', 'cashier', 'support', 'admin', 'patient']
  const may: Record<string, string[]> = {
    '/api/staff/on-duty': everyone.filter((p) => p !== 'patient'), '/api/staff/arrivals': ['reception', 'admin'], '/api/staff/questions': ['reception', 'admin'], '/api/care/round': ['nurse'],
    '/api/care/emergency-board': ['nurse', 'emergency'], '/api/care/worklist': ['lab', 'pharmacy'], '/api/billing/books': ['cashier'], '/api/upkeep/machines': ['support', 'admin'], '/api/admin/voice': ['admin'], '/api/admin/audit': ['admin'],
    '/api/my/questions': ['patient'], '/api/my/repeats': ['patient'],
  }
  for (const [url, who] of Object.entries(may)) for (const p of everyone) assert.equal((await call(p, 'GET', url)).status, who.includes(p) ? 200 : 403, `${p} ${url}`)
  for (const url of Object.keys(may)) assert.equal((await call(null, 'GET', url)).status, 401, url)
})

test('the round, the emergency board, arrivals, machines and the audit trail show what is really there', async () => {
  const autopilot = await autopilotUser()
  await fillWards(autopilot); await fillHouse(autopilot)
  const { body: round } = await call('nurse', 'GET', '/api/care/round')
  assert.equal(round.wards.reduce((n: number, w: any) => n + w.patients, 0), (await pool.query(`SELECT count(*) AS n FROM stays WHERE status = 'in'`)).rows[0].n)
  assert.ok(round.due.every((d: any, i: number) => !i || Date.parse(d.dueAt) >= Date.parse(round.due[i - 1].dueAt)))
  assert.ok(round.due.every((d: any) => d.ward && d.bed))

  await walkIn('E', 'Not Assessed'); await walkIn('E', 'Very Ill')
  const { body: list } = await call('nurse', 'GET', '/api/care/emergency')
  await call('nurse', 'POST', `/api/care/tickets/${list.patients.find((p: any) => p.name === 'Very Ill').id}/triage`, { level: 1, reason: 'Chest pain' })
  const { body: board } = await call('emergency', 'GET', '/api/care/emergency-board')
  assert.deepEqual(board.patients.map((p: any) => [p.name, p.level]), [['Not Assessed', null], ['Very Ill', 1]])
  const { rows: [real] } = await pool.query(`SELECT count(*) AS n FROM beds b WHERE state = 'ready' AND archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM bed_uses u WHERE u.bed_id = b.id AND u.to_at IS NULL)`)
  assert.equal(board.beds.reduce((n: number, b: any) => n + b.free, 0), real.n)

  const { rows: [machine] } = await pool.query('SELECT id FROM equipment WHERE archived_at IS NULL LIMIT 1')
  await call('doctor', 'POST', '/api/upkeep/jobs', { kind: 'repair', what: 'Makes a noise', place: '', equipmentId: machine.id, urgent: false, broken: true })
  const { body: machines } = await call('support', 'GET', '/api/upkeep/machines')
  const mine = machines.machines.find((m: any) => m.id === machine.id)
  assert.ok(!mine.working && mine.repairs >= 1 && mine.history.some((h: any) => h.what === 'Makes a noise'))

  const { body: audit } = await call('admin', 'GET', '/api/admin/audit?action=triage')
  assert.deepEqual([audit.entries.length, audit.entries[0].action, JSON.stringify(audit).includes('Very Ill')], [1, 'triage', false])
  const nurse = audit.people.find((p: any) => p.name === audit.entries[0].actor)
  assert.ok((await call('admin', 'GET', `/api/admin/audit?actor=${nurse.id}`)).body.entries.every((e: any) => e.actor === nurse.name))
  assert.equal((await call('admin', 'GET', '/api/admin/audit?from=2001-01-01&to=2001-01-02')).body.entries.length, 0)
})

test('closing an account removes its questions and open requests, and the copy of everything has them before', async () => {
  const other = await call(null, 'POST', '/api/auth/register', { name: 'Leaving Soon', email: `leaving-${Date.now()}@example.test`, password: 'long-enough-1' })
  tokens.leaving = other.body.token
  await guestPast({ id: other.body.user.id, name: 'Leaving Soon' })
  await call('leaving', 'POST', '/api/my/questions', { topic: 'other', text: 'Where do I park?' })
  const { rows: [p] } = await pool.query(`SELECT p.id FROM prescriptions p JOIN visits v ON v.id = p.visit_id WHERE v.patient_id = $1 ORDER BY p.id DESC LIMIT 1`, [other.body.user.id])
  assert.equal((await call('leaving', 'POST', '/api/my/repeats', { prescriptionId: p.id })).status, 201)
  const { body: { link } } = await call('leaving', 'POST', '/api/my/privacy/copy', {})
  const copy = await call(null, 'GET', link)
  assert.ok(copy.body.includes('Where do I park?') && copy.body.includes('Amlodipine'))
  assert.equal((await call('leaving', 'POST', '/api/my/privacy/close', { password: 'long-enough-1' })).status, 200)
  assert.equal((await pool.query('SELECT count(*) AS n FROM questions WHERE user_id = $1', [other.body.user.id])).rows[0].n, 0)
  assert.equal((await pool.query('SELECT status FROM repeat_requests WHERE user_id = $1', [other.body.user.id])).rows[0].status, 'cancelled')
  await pool.query('UPDATE hospital SET keep_years = 1')
  await pool.query(`UPDATE visits SET day = day - 900 WHERE file_id IN (SELECT file_id FROM visits v JOIN prescriptions x ON x.visit_id = v.id WHERE x.id = $1)`, [p.id])
  await pool.query(`UPDATE patient_files SET created_at = now() - interval '3 years'`)
  assert.equal(await eraseOld(), 1)
})

test('the demo gives each guest a paid-up past, and keeps requests waiting without repeating itself', async () => {
  const { rows: [guest] } = await pool.query(`INSERT INTO users (name, email, password_hash, role) VALUES ('Guest 1', 'guest-${Date.now()}@demo.invalid', 'none', 'patient') RETURNING id, name`)
  await guestPast(guest)
  const { rows: [bills] } = await pool.query('SELECT count(*) AS n, sum(m.due) AS due, sum(m.unpriced) AS unpriced FROM bill_totals m JOIN visits v ON v.id = m.visit_id WHERE v.patient_id = $1', [guest.id])
  assert.deepEqual([bills.n, bills.due], [4, 0])
  assert.equal((await pool.query('SELECT count(*) AS n FROM tickets WHERE patient_id = $1 AND day >= current_date', [guest.id])).rows[0].n, 0)
  await fillRequests(); await fillRequests()
  assert.equal((await pool.query('SELECT count(*) AS n FROM questions WHERE answered_at IS NULL')).rows[0].n, 4)
  const repeats = (await call('doctor', 'GET', '/api/care/repeats')).body.open.length
  assert.ok(repeats >= 1 && repeats <= 3)
  // A guest's own question is answered when nobody else does, and a sample patient's is left for visitors.
  await pool.query(`INSERT INTO questions (user_id, topic, text, at) VALUES ($1, 'bill', 'Is this right?', now() - interval '3 minutes')`, [guest.id])
  assert.deepEqual(await answerGuests(), [guest.id])
  assert.deepEqual(await answerGuests(), [])
})

test('a full pharmacy still serves an approved medicine, but a closed one doesn’t', async () => {
  const { prescription } = await served()
  const request = (await ask(prescription)).body[0].id, collect = () => call('patient', 'POST', `/api/my/repeats/${request}/collect`)
  await call('doctor', 'POST', `/api/care/repeats/${request}`, { yes: true })
  await pool.query(`UPDATE queues SET daily_limit = 1, status = 'closed' WHERE id = $1`, [queues.P])
  assert.equal((await collect()).status, 409)
  await pool.query(`UPDATE queues SET status = 'open' WHERE id = $1`, [queues.P])
  assert.equal((await collect()).status, 201)
})

test('a token past 999 keeps every digit', async () => {
  await walkIn('L', 'Late Token')
  await pool.query(`UPDATE tickets SET number = 1585 WHERE id = (SELECT max(id) FROM tickets)`)
  const { body } = await call('admin', 'GET', '/api/admin/audit?action=walk_in')
  assert.equal(body.entries[0].token, 'L-1585')
})
