// Running it for real: logins, permissions, data rights, backups, branches and the forecast.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { twostep, server, base, tokens, queues, rooms, call, walkIn, callNext, active, pool, DEMO_PASSWORD, config, step, backUp, backUpAndCheck, practise, expectDay, tryOut, clean, note, eraseOld, addDemoBranch, mkdtemp, readFile, rm, writeFile, tmpdir } from './setup.ts'

// ---- Running it for real ----
const login = (email: string, password = DEMO_PASSWORD) => call(null, 'POST', '/api/auth/login', { email, password })
test('two-step login: a password alone is not enough, and no code works twice', async () => {
  const { rows: [who] } = await pool.query(`INSERT INTO users (name, email, password_hash, role) SELECT 'Two Step', 'twostep@demo.test', password_hash, 'reception' FROM users WHERE email = 'admin@demo.test' RETURNING id`)
  tokens.two = (await login('twostep@demo.test')).body.token
  const old = tokens.two
  assert.equal((await call('two', 'POST', '/api/my/security/start', { password: 'wrong' })).status, 403)
  const { secret } = (await call('two', 'POST', '/api/my/security/start', { password: DEMO_PASSWORD })).body
  assert.ok(!(await pool.query('SELECT totp_secret FROM users WHERE id = $1', [who.id])).rows[0].totp_secret.includes(secret))
  const now = twostep.stepNow()
  assert.equal((await call('two', 'POST', '/api/my/security/confirm', { code: '000000' })).status, 403, 'a typing mistake must not log anyone out')
  const on = (await call('two', 'POST', '/api/my/security/confirm', { code: twostep.codeFor(secret, now - 1) })).body
  assert.equal(on.codes.length, 8)
  assert.equal((await call('two', 'GET', '/api/my/security')).status, 401, 'logins made with only a password end')
  tokens.two = on.token
  assert.equal((await call('two', 'GET', '/api/my/security')).body.on, true)

  const { token, needsCode: ticket } = (await login('twostep@demo.test')).body
  assert.equal(token, undefined)
  tokens.half = ticket
  assert.equal((await call('half', 'GET', '/api/staff/queues')).status, 401, 'the half-way ticket is not a login')
  const finish = (code: string) => call(null, 'POST', '/api/auth/code', { ticket, code })
  assert.equal((await finish(twostep.codeFor(secret, now - 1))).status, 403, 'the code used before is refused')
  const code = twostep.codeFor(secret, now)
  const both = await Promise.all([finish(code), finish(code)])
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 403])
  assert.equal((await finish(on.codes[0])).status, 200)
  assert.equal((await finish(on.codes[0])).status, 403, 'a recovery code works once')
  for (let i = 0; i < 6; i++) await finish('000000')
  assert.equal((await finish(on.codes[1])).status, 429, 'guessing is stopped')

  assert.equal((await call('admin', 'PUT', '/api/admin/two-step', { on: true })).status, 409, 'would lock the administrator out')
  assert.equal((await call('admin', 'POST', `/api/admin/staff/${who.id}/two-step-reset`)).status, 200)
  assert.ok((await login('twostep@demo.test')).body.token)
  // Once the hospital requires it, people without it reach only the page that turns it on.
  await pool.query('UPDATE hospital SET two_step = true')
  assert.equal((await call('reception', 'GET', '/api/staff/queues')).status, 403)
  assert.equal((await call('reception', 'GET', '/api/my/security')).body.required, true)
  assert.equal((await call('patient', 'GET', '/api/my/visit')).status, 200)
  tokens.two = old
})

test('codes match the published examples for authenticator apps', () => {
  // RFC 6238, appendix B, with its secret written in base 32. Six digits instead of eight.
  assert.equal(twostep.codeFor('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1), '287082')
  assert.equal(twostep.codeFor('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', Math.floor(1111111109 / 30)), '081804')
})

test('permissions can be given and taken away for one person', async () => {
  const { people } = (await call('admin', 'GET', '/api/admin/setup')).body
  const find = (email: string) => people.find((p: any) => p.email === email)
  const cashier = find('cashier@demo.test'), nurse = find('nurse@demo.test')
  assert.deepEqual(cashier.can, ['refund', 'discount'])
  const save = (p: any, can: string[]) => call('admin', 'PUT', `/api/admin/staff/${p.id}`, { name: p.name, email: p.email, role: p.role, queueIds: p.queueIds, can })
  await walkIn('A', 'Payer')
  const bill = (await call('cashier', 'GET', '/api/billing/bills')).body[0]
  assert.equal((await save(cashier, ['discount'])).status, 200)
  assert.equal((await call('cashier', 'POST', `/api/billing/bills/${bill?.id ?? 1}/refunds`, {})).status, 403)
  assert.equal((await call('nurse', 'GET', '/api/admin/insights?days=30')).status, 403)
  await save(nurse, ['insights', 'refund'])
  assert.equal((await call('nurse', 'GET', '/api/admin/insights?days=30')).status, 200)
  assert.equal((await call('nurse', 'GET', '/api/admin/setup')).status, 403)
  assert.deepEqual((await call('nurse', 'GET', '/api/auth/me')).body.can, ['insights'], 'nurses can never be given refunds')
  await save(nurse, ['rota'])
  assert.notEqual((await call('nurse', 'POST', '/api/rota/copy', { week: '2030-01-07' })).status, 403)
  assert.equal((await call('support', 'POST', '/api/rota/copy', { week: '2030-01-07' })).status, 403)
})

test('another health system reads only patients who agreed, and they can see it did', async () => {
  const { patient } = (await call('patient', 'GET', '/api/my/health')).body
  await pool.query(`INSERT INTO visits (patient_name, file_id, patient_id) SELECT name, id, owner_id FROM patient_files WHERE id = $1`, [patient.id])
  await pool.query(`INSERT INTO vitals (visit_id, by_id, systolic, diastolic, temperature) SELECT v.id, u.id, 120, 80, 36.6 FROM visits v, users u WHERE v.file_id = $1 AND u.email = 'nurse@demo.test'`, [patient.id])
  await call('patient', 'POST', '/api/my/health/notes', { kind: 'allergy', name: 'Penicillin', detail: 'Rash' })
  const { key } = (await call('admin', 'POST', '/api/admin/connections', { name: 'City clinic' })).body
  tokens.clinic = key
  assert.equal((await call(null, 'GET', `/fhir/Patient/${patient.id}`)).status, 401)
  assert.equal((await call('admin', 'GET', `/fhir/Patient/${patient.id}`)).status, 401, 'staff logins are not keys')
  assert.equal((await call('clinic', 'GET', `/fhir/Patient/${patient.id}`)).status, 404)
  await call('patient', 'PUT', '/api/my/privacy', { sharing: true })
  const found = (await call('clinic', 'GET', `/fhir/Patient?identifier=${patient.number}`)).body
  assert.equal(found.entry[0].resource.name[0].text, 'Pat Sample')
  const all = (await call('clinic', 'GET', `/fhir/Patient/${patient.id}/$everything`)).body.entry.map((e: any) => e.resource)
  const pressure = all.find((r: any) => r.code?.coding?.[0].code === '85354-9')
  assert.deepEqual(pressure.component.map((c: any) => c.valueQuantity.value), [120, 80])
  assert.ok(all.some((r: any) => r.resourceType === 'AllergyIntolerance' && r.code.text === 'Penicillin'))
  assert.equal((await call('clinic', 'GET', `/fhir/Observation?patient=${patient.id}`)).body.total, 2)
  const seen = (await call('patient', 'GET', '/api/my/privacy')).body
  assert.equal(seen.systems[0].name, 'City clinic')
  assert.deepEqual(seen.choices.map((c: any) => [c.kind, c.given]), [['sharing', true]])
  await call('patient', 'PUT', '/api/my/privacy', { sharing: false })
  assert.equal((await call('clinic', 'GET', `/fhir/Patient/${patient.id}`)).status, 404)
  const { connections } = (await call('admin', 'GET', '/api/admin/connections')).body
  await call('admin', 'DELETE', `/api/admin/connections/${connections[0].id}`)
  assert.equal((await call('clinic', 'GET', '/fhir/Patient?_id=1')).status, 401)
})

test('patients can take a copy of everything and close their account', async () => {
  const made = await call(null, 'POST', '/api/auth/register', { name: '<b>Leaving</b> Soon', email: 'leaving@demo.test', phone: '', password: 'long-enough-1' })
  tokens.leaving = made.body.token
  await call('leaving', 'GET', '/api/my/health')
  const { link } = (await call('leaving', 'POST', '/api/my/privacy/copy')).body
  const page = await (await fetch(base + link)).text()
  assert.ok(page.includes('&#60;b&#62;Leaving') && !page.includes('<b>Leaving'))
  assert.equal((await call(null, 'GET', `${link}?as=json`)).body.records.length, 1)
  assert.equal((await call(null, 'GET', `/api/my-copy/${tokens.leaving}`)).status, 404, 'a login is not a copy link')
  const joined = await call('leaving', 'POST', '/api/my/join', { queueId: queues.B })
  assert.equal((await call('leaving', 'POST', '/api/my/privacy/close', { password: 'long-enough-1' })).status, 409)
  await call('leaving', 'POST', '/api/my/leave', { ticketId: joined.body.active.id })
  assert.equal((await call('leaving', 'POST', '/api/my/privacy/close', { password: 'nope' })).status, 403)
  assert.equal((await call('leaving', 'POST', '/api/my/privacy/close', { password: 'long-enough-1' })).status, 200)
  assert.equal((await call('leaving', 'GET', '/api/my/visit')).status, 401)
  assert.equal((await fetch(base + link)).status, 404)
  assert.equal((await login('leaving@demo.test', 'long-enough-1')).status, 401)
  const { rows: [file] } = await pool.query(`SELECT id, owner_id FROM patient_files WHERE name LIKE '%Leaving%'`)
  assert.equal(file.owner_id, null, 'the record stays, without the account')

  // Years later, the hospital's own rule erases who it was.
  await pool.query(`UPDATE patient_files SET created_at = now() - interval '11 years' WHERE id = $1`, [file.id])
  await pool.query(`UPDATE visits SET day = current_date - 4000 WHERE file_id = $1`, [file.id])
  assert.equal(await eraseOld(), 0, 'nothing is erased until the hospital decides')
  assert.deepEqual((await call('admin', 'PUT', '/api/admin/retention', { years: 10 })).body, { saved: false, due: 1 })
  assert.equal((await call('admin', 'PUT', '/api/admin/retention', { years: 10, sure: true })).body.saved, true)
  assert.equal(await eraseOld(), 1)
  assert.equal((await pool.query('SELECT name FROM patient_files WHERE id = $1', [file.id])).rows[0].name, 'Erased')
  assert.equal((await pool.query('SELECT patient_name AS name FROM visits WHERE file_id = $1', [file.id])).rows[0].name, 'Erased')
})

test('a backup can be restored, and a damaged one is refused', async () => {
  config.backupKey = 'a-key-only-for-the-tests'
  const dir = await mkdtemp(`${tmpdir()}/wayline-`)
  try {
    await walkIn('A', 'Saved “Person”\twith a\nline'); await walkIn('B', 'Another')
    const made = await backUpAndCheck(dir)
    assert.ok(made.rows > 100 && made.tables > 60)
    const { rows: [saved] } = await pool.query('SELECT * FROM backups')
    assert.ok(saved.checked_at && !saved.problem)
    assert.equal((await pool.query(`SELECT count(*) AS n FROM pg_namespace WHERE nspname LIKE 'practice%'`)).rows[0].n, 0)
    const bytes = await readFile(made.file)
    assert.ok(!bytes.includes('Another'))
    config.backupKey = 'not-the-same-key-at-all'
    await assert.rejects(practise(made.file), /damaged, or BACKUP_KEY/)
    config.backupKey = 'a-key-only-for-the-tests'
    bytes[Math.floor(bytes.length / 2)] ^= 1
    await writeFile(made.file, bytes)
    await assert.rejects(practise(made.file), /damaged/)
    // Work done while a backup is being made doesn't get half of itself into it.
    const [second] = await Promise.all([backUp(dir), ...Array.from({ length: 8 }, (_, i) => walkIn('C', `During ${i}`))])
    assert.ok((await practise(second.file)).rows > 100)
  } finally { await rm(dir, { recursive: true }) }
})

test('problems are counted once each, without what was typed', async () => {
  assert.equal(clean('Can’t read "Pat Sample" at pat@demo.test 555'), 'Can’t read … at … #')
  for (const n of [1, 2]) await note('server', new Error(`No room ${n} for 'Pat'`), `GET /api/rooms/${n}`)
  assert.equal((await call(null, 'POST', '/api/problems', { message: 'x is undefined', page: '/queue/3?ticket=9' })).status, 204)
  const { problems } = (await call('admin', 'GET', '/api/admin/system')).body
  assert.deepEqual(problems.map((p: any) => [p.source, p.message, p.times]).sort(), [['browser', 'x is undefined', 1], ['server', 'No room # for …', 2]])
  await call('admin', 'POST', `/api/admin/problems/${problems[0].id}/solved`)
  assert.equal((await call('admin', 'GET', '/api/admin/system')).body.problems.length, 1)
})

test('the forecast learns weekdays, ignores closed days and measures itself', () => {
  const day = (n: number) => Array.from({ length: 24 }, (_, h) => h === 10 ? n : 0)
  const past = new Map<number, number[]>()
  // Every seventh day is busy. One of them was a holiday, so it isn't in the list.
  for (let back = 1; back <= 84; back++) if (back !== 14) past.set(back, day(back % 7 === 0 ? 100 : 20 + (back % 2)))
  assert.equal(Math.round(expectDay(past, 0)![10]), 100)
  assert.ok(Math.abs(expectDay(past, -1)![10] - 20.5) < 1)
  const tried = tryOut(past)!
  assert.ok(tried.off <= tried.simple && tried.off < 5)
  assert.equal(expectDay(new Map([[7, day(5)], [14, day(5)]]), 0), null, 'two weeks is too little to go on')
})

test('a second branch can reuse department names, and referrals stay inside a branch', async () => {
  await addDemoBranch(); await addDemoBranch()
  const { branches, departments } = (await call('admin', 'GET', '/api/admin/setup')).body
  assert.equal(branches.length, 2)
  assert.equal(departments.filter((d: any) => d.name === 'Pharmacy').length, 2)
  const main = departments.find((d: any) => d.name === 'Outpatients')
  assert.equal((await call('admin', 'POST', '/api/admin/departments', { name: 'Pharmacy', location: 'x', color: '#000000', selfJoin: false, branchId: main.branchId })).status, 409)
  const { rows: [{ id: across }] } = await pool.query(`SELECT id FROM queues WHERE prefix = 'RP'`)
  await walkIn('A', 'Stays here')
  const ticket = active((await callNext('doctor', 'A')).body)
  await call('doctor', 'POST', `/api/staff/tickets/${ticket.id}/start`)
  assert.equal((await call('doctor', 'POST', `/api/staff/tickets/${ticket.id}/complete`, { route: [across] })).status, 400)
  assert.equal((await call('doctor', 'POST', `/api/staff/tickets/${ticket.id}/complete`, { route: [queues.P] })).status, 200)
  assert.equal((await call('admin', 'DELETE', `/api/admin/branches/${branches[1].id}`)).status, 409)
})
