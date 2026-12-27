// Vaccination cards, pregnancy visits and births: the schedule's rules, and who may see or change what.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { call, eraseOld, pool, queues, walkIn } from './setup.ts'
const { schedule } = await import('../src/vaccines.ts')
const { takeVaccineReminders } = await import('../src/family.ts')
const { fillFamilies, guestFamily } = await import('../src/demo-family.ts')

const dayAgo = async (n: number) => (await pool.query('SELECT (current_date - $1::int)::text AS d', [n])).rows[0].d as string
/** Someone at the clinic today, with their age and sex known. */
async function here(name: string, days: number, sex: string) {
  await walkIn('A', name)
  const { rows: [f] } = await pool.query('UPDATE patient_files SET born = current_date - $2::int, sex = $3 WHERE name = $1 RETURNING id', [name, days, sex])
  return f.id as number
}
const give = (who: string, file: number, doses: string[], givenOn: string) => call(who, 'POST', `/api/care/files/${file}/vaccines`, { doses, givenOn })
const card = async (who: string, file: number) => (await call(who, 'GET', `/api/care/files/${file}/family`)).body.card
const state = (c: any, dose: string) => c.visits.flatMap((v: any) => v.doses).find((d: any) => d.dose === dose).state

beforeEach(() => pool.query('DELETE FROM members'))

test('the schedule follows the child’s age, and a late dose moves the next one', () => {
  const of = (given: Record<string, string>, today: string) => Object.fromEntries(schedule('2026-01-01', given, today).map((s) => [s.dose, s]))
  const first = of({}, '2026-01-01')
  assert.deepEqual([first.bcg.state, first.penta1.state, first.penta1.dueOn, first.mr1.dueOn, first.mr2.dueOn], ['due', 'later', '2026-02-12', '2026-10-02', '2027-04-02'])
  assert.equal(of({}, '2026-02-01').penta1.state, 'soon')
  const late = of({}, '2026-04-01')
  assert.deepEqual([late.penta1.state, late.opv0.state, late.penta2.state, late.penta2.dueOn], ['overdue', 'missed', 'later', '2026-04-29'])
  // Given seven weeks late, so the second can't be on its usual day.
  assert.equal(of({ penta1: '2026-04-01' }, '2026-04-02').penta2.dueOn, '2026-04-29')
})

test('nurses record vaccines in order and not too close, and only for a child who is here', async () => {
  const file = await here('Little One', 75, 'male')
  const old = await dayAgo(75), week6 = await dayAgo(30), now = await dayAgo(0)
  assert.equal((await give('nurse', file, ['bcg', 'hepb'], old)).status, 200)
  assert.match((await give('nurse', file, ['penta2'], now)).body.error, /Pentavalent 1 comes before/)
  assert.equal((await give('nurse', file, ['penta1'], await dayAgo(10))).status, 200)
  assert.match((await give('doctor', file, ['penta2'], now)).body.error, /at least 4 weeks/)
  assert.equal((await give('nurse', file, ['pcv1'], week6)).status, 200)
  assert.equal((await give('nurse', file, ['pcv2'], now)).status, 200)
  assert.match((await give('nurse', file, ['pcv2'], now)).body.error, /already on the card/)
  assert.equal((await give('nurse', file, ['opv1'], await dayAgo(-1))).status, 400)
  assert.equal((await give('nurse', file, ['opv1'], await dayAgo(80))).status, 400)
  assert.equal((await give('nurse', file, ['magic'], now)).status, 400)
  const c = await card('nurse', file)
  assert.deepEqual([state(c, 'bcg'), state(c, 'opv0'), state(c, 'penta2'), state(c, 'opv1')], ['given', 'missed', 'later', 'overdue'])
  // Two at once: one is saved.
  const both = await Promise.all([1, 2].map(() => give('nurse', file, ['opv1'], now)))
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
  for (const who of ['reception', 'cashier', 'support', 'admin', 'patient']) assert.equal((await give(who, file, ['rota1'], now)).status, 403, who)
  for (const who of ['lab', 'pharmacy', 'doctor3']) assert.equal((await give(who, file, ['rota1'], now)).status, 403, who)
  await pool.query('UPDATE visits SET day = current_date - 1 WHERE file_id = $1', [file])
  assert.equal((await give('nurse', file, ['rota1'], now)).status, 403)
  assert.equal((await call('nurse', 'GET', `/api/care/files/${file}/family`)).status, 403)
  const { body: list } = await call('nurse', 'GET', '/api/care/vaccines')
  assert.deepEqual([list.children, list.due[0].name, list.due[0].wanted[0].state], [1, 'Little One', 'overdue'])
  for (const who of ['lab', 'pharmacy', 'reception', 'patient']) assert.equal((await call(who, 'GET', '/api/care/vaccines')).status, 403, who)
})

test('a family sees the card, adds what an old one says, and is reminded once', async () => {
  const child = (await call('patient', 'POST', '/api/my/people', { name: 'Baby Bilal' })).body
  const member = (Array.isArray(child) ? child : child.people)?.find?.((p: any) => p.name === 'Baby Bilal')?.id ?? child.id
  assert.equal((await call('patient', 'POST', '/api/my/vaccines', { memberId: member, doses: ['bcg'], givenOn: await dayAgo(1) })).status, 409) // no date of birth yet
  assert.equal((await call('patient', 'GET', `/api/my/family?member=${member}`)).body.card, null)
  await call('patient', 'PUT', '/api/my/health/details', { memberId: member, born: await dayAgo(41), sex: 'male' })
  const added = await call('patient', 'POST', '/api/my/vaccines', { memberId: member, doses: ['bcg'], givenOn: await dayAgo(40), place: 'Birth hospital' })
  assert.equal(added.status, 200)
  const line = added.body.card.visits[0].doses[0]
  assert.deepEqual([line.state, line.given.byFamily, line.given.place], ['given', true, 'Birth hospital'])
  const { rows: [{ id: file }] } = await pool.query('SELECT id FROM patient_files WHERE member_id = $1', [member])
  // What staff wrote stays; what the family wrote can be taken back.
  await pool.query(`INSERT INTO vaccinations (file_id, dose, given_on, by_id) SELECT $1, 'opv0', current_date - 40, id FROM users WHERE email = 'nurse@demo.test'`, [file])
  const { rows } = await pool.query('SELECT id, by_family FROM vaccinations WHERE file_id = $1 ORDER BY by_family', [file])
  assert.equal((await call('patient', 'DELETE', `/api/my/vaccines/${rows[0].id}?member=${member}`)).status, 409)
  assert.equal((await call('patient', 'DELETE', `/api/my/vaccines/${rows[1].id}?member=${member}`)).status, 200)
  assert.equal((await call('patient', 'DELETE', `/api/my/vaccines/${rows[0].id}`)).status, 409) // someone else's file

  const reminded = await takeVaccineReminders()
  assert.deepEqual([reminded.length, reminded[0].person], [1, 'Baby Bilal'])
  assert.equal((await takeVaccineReminders()).length, 0)
})

test('a pregnancy is followed, warns the doctor, and ends with a file for the baby', async () => {
  const file = await here('Amna Expecting', 28 * 365, 'female'), him = await here('Not Her', 30 * 365, 'male')
  const start = (who: string, f: number, extra = {}) => dayAgo(200).then((lastPeriod) => call(who, 'POST', `/api/care/files/${f}/pregnancy`, { lastPeriod, ...extra }))
  assert.equal((await start('nurse', him)).status, 409)
  for (const who of ['reception', 'lab', 'patient', 'admin']) assert.equal((await start(who, file)).status, 403, who)
  assert.equal((await start('nurse', file, { dueOn: await dayAgo(0) })).status, 400)
  assert.equal((await start('nurse', file, { watch: 'Private to staff' })).status, 200)
  assert.equal((await start('doctor', file)).status, 409)
  const read = async () => (await call('doctor', 'GET', `/api/care/files/${file}/family`)).body.pregnancies[0]
  const p = await read()
  assert.deepEqual([p.days, p.nextWeek, p.watch], [200, 30, 'Private to staff'])
  const check = (who: string, body: object) => call(who, 'POST', `/api/care/pregnancies/${p.id}/checks`, body)
  assert.equal((await check('nurse', {})).status, 400)
  assert.equal((await check('nurse', { systolic: 120 })).status, 400)
  assert.deepEqual((await check('nurse', { systolic: 118, diastolic: 76, heartbeat: 145 })).body.concerns, [])
  assert.deepEqual((await check('nurse', { systolic: 150, diastolic: 96, protein: 'present', heartbeat: 170, note: 'Headache' })).body.concerns.length, 3)
  const { body: desk } = await call('doctor', 'GET', '/api/care/maternity')
  assert.deepEqual([desk.expecting.length, desk.expecting[0].concerns.length, desk.expecting[0].watch], [1, 3, undefined])
  for (const who of ['lab', 'reception', 'patient']) assert.equal((await call(who, 'GET', '/api/care/maternity')).status, 403, who)

  // Twins: one living, one not. Only the living baby gets a file, and only once.
  const birth = () => call('nurse', 'POST', `/api/care/pregnancies/${p.id}/birth`, { bornAt: new Date().toISOString(), way: 'normal', babies: [{ living: true, sex: 'female', weight: 2100 }, { living: false }] })
  const both = await Promise.all([birth(), birth()])
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
  const after = await read()
  assert.deepEqual([after.status, after.births.length, after.births.filter((b: any) => b.fileId).length], ['born', 2, 1])
  assert.equal((await check('nurse', { weight: 60 })).status, 409)
  const baby = after.births.find((b: any) => b.fileId).fileId
  // Whoever has the mother can start the baby's card. Nobody else can.
  assert.equal((await give('nurse', baby, ['bcg', 'opv0', 'hepb'], await dayAgo(0))).status, 200)
  assert.equal((await give('doctor3', baby, ['opv1'], await dayAgo(0))).status, 403)
  assert.equal(state(await card('doctor', baby), 'bcg'), 'given')
  assert.equal((await call('nurse', 'POST', `/api/care/files/${baby}/vitals`, { weight: 2.1 })).status, 409)
  assert.equal((await call('doctor', 'GET', '/api/care/maternity')).body.births.length, 1)
})

test('a mother with the app finds the baby on her account, without the staff’s notes', async () => {
  await call('patient', 'POST', '/api/my/join', { queueId: queues.A })
  await call('patient', 'PUT', '/api/my/health/details', { born: '1996-04-04', sex: 'female' })
  const { rows: [{ id: file }] } = await pool.query('SELECT id FROM patient_files WHERE owner_id IS NOT NULL')
  await call('nurse', 'POST', `/api/care/files/${file}/pregnancy`, { lastPeriod: await dayAgo(270), watch: 'Secret' })
  const mine = async () => (await call('patient', 'GET', '/api/my/family')).body.pregnancies[0]
  const p = await mine()
  await call('nurse', 'POST', `/api/care/pregnancies/${p.id}/checks`, { weight: 70, note: 'Secret too' })
  assert.ok(!JSON.stringify(await mine()).includes('Secret'))
  assert.equal((await call('nurse', 'POST', `/api/care/pregnancies/${p.id}/birth`, { bornAt: new Date().toISOString(), way: 'caesarean', babies: [{ living: true, sex: 'male', weight: 3200 }] })).status, 200)
  const { rows: [baby] } = await pool.query(`SELECT m.id, m.name FROM members m WHERE m.name LIKE 'Baby of %'`)
  assert.ok((await call('patient', 'GET', `/api/my/family?member=${baby.id}`)).body.card.visits[0].doses.every((d: any) => d.state === 'due'))
  const copy = (await call('patient', 'GET', '/api/my/family')).body
  assert.equal(copy.pregnancies[0].births.length, 1)
})

test('a pregnancy that ends early can be closed, and erasing removes everything', async () => {
  const file = await here('Old Record', 30 * 365, 'female')
  await call('nurse', 'POST', `/api/care/files/${file}/pregnancy`, { lastPeriod: await dayAgo(60), watch: 'Words' })
  const { body: { pregnancies: [p] } } = await call('nurse', 'GET', `/api/care/files/${file}/family`)
  await call('nurse', 'POST', `/api/care/pregnancies/${p.id}/checks`, { weight: 61, note: 'Words' })
  assert.equal((await call('doctor', 'POST', `/api/care/pregnancies/${p.id}/end`, { note: '' })).status, 400)
  assert.equal((await call('doctor', 'POST', `/api/care/pregnancies/${p.id}/end`, { note: 'Words' })).status, 200)
  await pool.query(`INSERT INTO vaccinations (file_id, dose, given_on) VALUES ($1, 'bcg', '1996-01-01')`, [file])
  await pool.query(`UPDATE patient_files SET created_at = now() - interval '9 years'`)
  await pool.query(`UPDATE visits SET day = current_date - 3000`)
  await pool.query('UPDATE hospital SET keep_years = 5')
  try { assert.ok(await eraseOld() >= 1) } finally { await pool.query('UPDATE hospital SET keep_years = NULL') }
  const { rows: [left] } = await pool.query(`SELECT (SELECT count(*) FROM vaccinations) + (SELECT count(*) FROM pregnancy_visits) AS n, (SELECT watch || end_note FROM pregnancies) AS words`)
  assert.deepEqual([left.n, left.words], [0, ''])
})

test('the demo’s sample families are made once and wait to be seen', async () => {
  const { rows: [desk] } = await pool.query(`SELECT * FROM users WHERE email = 'reception@demo.test'`)
  await fillFamilies(desk); await fillFamilies(desk)
  const { body: list } = await call('nurse', 'GET', '/api/care/vaccines')
  assert.equal(list.children, 6)
  assert.equal((await call('nurse', 'GET', '/api/care/maternity')).body.expecting.length, 4)
  const { rows: [{ n }] } = await pool.query(`SELECT count(*) AS n FROM tickets WHERE status = 'waiting'`)
  assert.equal(n, 2)
  const { rows: [me] } = await pool.query(`SELECT id FROM users WHERE email = 'patient@demo.test'`)
  await guestFamily(me)
  const { rows: [baby] } = await pool.query(`SELECT id FROM members WHERE name LIKE 'Ayan%'`)
  assert.equal(state((await call('patient', 'GET', `/api/my/family?member=${baby.id}`)).body.card, 'mr1'), 'due')
})
