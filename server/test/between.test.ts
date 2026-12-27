// Doses, readings from home, earlier appointments and records shared by the patient.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { active, call, callNext, config, pool, queues } from './setup.ts'
const { slotsOf, takeDoseReminders, warningsFor, whoWantsEarlier } = await import('../src/between.ts')

/** A visit today with medicines handed over `ago` days back, at 7 in the morning. */
async function treated(medicines: [name: string, howOften: string, days: number | null, ago: number][], memberId: number | null = null) {
  await call('patient', 'POST', '/api/my/join', { queueId: queues.A, memberId })
  const visit = (await call('patient', 'GET', `/api/my/visit${memberId ? `?member=${memberId}` : ''}`)).body
  await call('reception', 'POST', `/api/staff/tickets/${visit.active.id}/check-in`)
  const t = active((await callNext('doctor', 'A')).body)
  await call('doctor', 'POST', `/api/staff/tickets/${t.id}/start`)
  for (const [medicine, howOften, days, ago] of medicines) await pool.query(
    `INSERT INTO prescriptions (visit_id, ticket_id, by_id, medicine, dose, how_often, days, status, handled_at) SELECT $1, $2, id, $3, '1 tablet', $4, $5, 'given', current_date - $6::int + interval '7 hours' FROM users WHERE email = 'doctor@demo.test'`, [visit.id, t.id, medicine, howOften, days, ago])
  return { file: t.fileId as number, ticket: t.id as number }
}

test('times of day are read only when the prescription is certain', () => {
  const day = { 'Once a day': 'morning', 'Twice a day': 'morning evening', 'Three times a day': 'morning afternoon night', 'At night': 'night', 'Once a day at night': 'night', 'Every 6 hours': 'morning afternoon evening night', 'every 12 hours': 'morning evening', 'Daily': 'morning' }
  for (const [words, slots] of Object.entries(day)) assert.equal(slotsOf(words)?.join(' '), slots, words)
  for (const words of ['Every 6 hours if needed', 'Before meals', 'Once a week', 'Every other day', 'Every 4 hours', 'Every 2 days', 'Five times a day', 'Once a month', 'When in pain', '1 hour before food', 'As directed']) assert.equal(slotsOf(words), null, words)
})

test('today’s doses can be ticked and unticked, only by the family, and only while the course runs', async () => {
  await treated([['Metformin 500 mg', 'Twice a day', 30, 3], ['Ibuprofen 400 mg', 'Every 6 hours if needed', 5, 1], ['Old syrup', 'Once a day', 5, 9]])
  const { body: d } = await call('patient', 'GET', '/api/my/doses')
  assert.deepEqual(d.items.map((i: any) => [i.medicine, i.left, i.slots?.map((s: any) => s.slot) ?? null]), [['Metformin 500 mg', 27, ['morning', 'evening']], ['Ibuprofen 400 mg', 4, null]])
  assert.deepEqual(d.week.map((w: any) => w.of), [0, 0, 0, 2, 2, 2, 2])
  const [m, i] = d.items, tick = (body: object, who = 'patient') => call(who, 'POST', '/api/my/doses', body)
  for (let n = 0; n < 2; n++) assert.equal((await tick({ prescriptionId: m.id, slot: 'morning', taken: true })).body.week.at(-1).taken, 1) // twice is still one dose
  assert.equal((await tick({ prescriptionId: m.id, slot: 'morning', taken: false })).body.week.at(-1).taken, 0)
  assert.equal((await tick({ prescriptionId: m.id, slot: 'night', taken: true })).status, 404)
  assert.equal((await tick({ prescriptionId: i.id, slot: 'morning', taken: true })).status, 404)
  assert.equal((await tick({ prescriptionId: m.id, slot: 'morning', taken: true }, 'doctor')).status, 403)
  // Another family's prescription is out of reach.
  await pool.query('UPDATE patient_files SET owner_id = NULL')
  assert.equal((await tick({ prescriptionId: m.id, slot: 'morning', taken: true })).status, 404)
})

test('a medicine collected after noon keeps its full number of doses', async () => {
  await treated([['Amoxicillin 500 mg', 'Three times a day', 5, 0]])
  const slots = async (ago: number) => {
    await pool.query(`UPDATE prescriptions SET handled_at = current_date - $1::int + interval '15 hours'`, [ago])
    return (await call('patient', 'GET', '/api/my/doses')).body.items[0]?.slots.map((s: any) => s.slot) ?? []
  }
  const all = []
  for (let ago = 0; ago <= 6; ago++) all.push((await slots(ago)).length)
  assert.deepEqual(all, [1, 3, 3, 3, 3, 2, 0])
})

test('reminders go once, only to those who asked and still have a dose left, and never name the medicine', async () => {
  const { file } = await treated([['Metformin 500 mg', 'Three times a day', 30, 3]])
  const { rows: [{ hour }] } = await pool.query(`SELECT date_part('hour', now())::int AS hour`)
  assert.deepEqual(await takeDoseReminders(), [])
  assert.equal((await call('patient', 'PUT', '/api/my/doses/alerts', { on: true })).body.alerts, true)
  // The test hospital's clock says about noon, so it is moved to two in the afternoon for this one check.
  const zone = (await pool.query('SHOW timezone')).rows[0].TimeZone
  if (hour !== 14) {
    assert.deepEqual(await takeDoseReminders(), []) // not a time for medicines
    const real = pool.query.bind(pool)
    ;(pool as any).query = (sql: string, values?: unknown[]) => sql === `SELECT date_part('hour', now())::int AS hour` ? Promise.resolve({ rows: [{ hour: 14 }] }) : real(sql, values as any)
    try {
      const [r] = await takeDoseReminders()
      assert.deepEqual([r.slot, r.person], ['afternoon', null])
      assert.deepEqual(await takeDoseReminders(), [])
      await real('DELETE FROM dose_reminders')
      await real(`INSERT INTO dose_ticks (prescription_id, day, slot) SELECT id, current_date, 'afternoon' FROM prescriptions`)
      assert.deepEqual(await takeDoseReminders(), [])
    } finally { (pool as any).query = real }
  }
  assert.ok(zone && file)
  const { wordsFor } = await import('../src/messages.ts')
  for (const l of ['en', 'ur'] as const) assert.doesNotMatch(wordsFor('doses', l, { slot: 'morning' }).join(' '), /Metformin|undefined/)
})

test('readings from home reach the doctor, marked apart, and dangerous ones get advice', async () => {
  const { file } = await treated([])
  const add = (body: object, who = 'patient') => call(who, 'POST', '/api/my/readings', body)
  assert.equal((await add({})).status, 400)
  assert.equal((await add({ systolic: 130 })).status, 400)
  assert.equal((await add({ systolic: 80, diastolic: 120 })).status, 400)
  assert.equal((await add({ sugar: 5 })).status, 400)
  assert.deepEqual((await add({ systolic: 128, diastolic: 82, pulse: 70 })).body.warnings, [])
  const high = await add({ systolic: 186, diastolic: 104, sugar: 62, fasting: true })
  assert.deepEqual([high.status, high.body.warnings, high.body.list.length], [201, ['pressureHigh', 'sugarLow'], 2])
  assert.equal((await add({ sugar: 100 }, 'doctor')).status, 403)
  for (const who of ['doctor', 'nurse']) assert.equal((await call(who, 'GET', `/api/care/files/${file}`)).body.home[0].systolic, 186, who)
  assert.equal((await call('doctor', 'GET', `/api/care/files/${file}`)).body.vitals.length, 0) // not mixed with what staff measured
  const id = high.body.list[0].id
  assert.equal((await call('patient', 'DELETE', `/api/my/readings/${id}`)).body.list.length, 1)
  assert.equal((await call('patient', 'DELETE', `/api/my/readings/${id}`)).status, 404)
})

test('limits for advice depend on who it is', () => {
  const of = (systolic: number | null, diastolic: number | null, sugar: number | null, age: number | null = 40, pregnant = false) => warningsFor({ systolic, diastolic, sugar }, { age, pregnant })
  assert.deepEqual(of(145, 92, null), [])
  assert.deepEqual(of(145, 92, null, 28, true), ['pressurePregnant'])
  assert.deepEqual(of(150, 121, null), ['pressureHigh'])
  assert.deepEqual(of(85, 55, null), ['pressureLow'])
  assert.deepEqual(of(85, 55, null, 4), []) // usual for a small child
  assert.deepEqual([of(null, null, 69), of(null, null, 70), of(null, null, 299), of(null, null, 300)], [['sugarLow'], [], [], ['sugarHigh']])
})

test('someone waiting for an earlier appointment hears when one is given up, and can take it', async () => {
  const days = (await call('patient', 'GET', `/api/queues/${queues.A}/slots`)).body, first = { day: days[1].day, time: '09:00' }, later = { day: days[3].day, time: '10:00' }
  const theirs = (await pool.query(`INSERT INTO appointments (queue_id, patient_name, phone, day, at) VALUES ($1, 'Someone', '1', $2, $3) RETURNING id`, [queues.A, first.day, first.time])).rows[0].id
  const mine = (await call('patient', 'POST', '/api/my/appointments', { queueId: queues.A, ...later })).body[0]
  assert.deepEqual([mine.wantsEarlier, mine.earlier], [false, null])
  assert.deepEqual(await whoWantsEarlier(queues.A, first.day, first.time), [])
  const asked = (await call('patient', 'POST', `/api/my/appointments/${mine.id}/earlier`, { on: true })).body[0]
  assert.equal(asked.wantsEarlier, true)
  assert.ok(asked.earlier.day <= later.day)
  assert.deepEqual(await whoWantsEarlier(queues.A, first.day, first.time), []) // still taken
  assert.equal((await call('reception', 'POST', `/api/staff/appointments/${theirs}/cancel`)).status, 200)
  const [told] = await whoWantsEarlier(queues.A, first.day, first.time)
  assert.deepEqual([told.day, told.time, told.person], [first.day, first.time, null])
  assert.deepEqual(await whoWantsEarlier(queues.A, days[5].day, '09:00'), []) // later than their own
  const moved = (await call('patient', 'POST', `/api/my/appointments/${mine.id}/move`, first)).body[0]
  assert.deepEqual([moved.day, moved.time, moved.wantsEarlier], [first.day, first.time, false])
  assert.equal((await call('doctor', 'POST', `/api/my/appointments/${mine.id}/earlier`, { on: true })).status, 403)
})

test('a shared record opens without an account, says who used it, and ends when told to', async () => {
  const { file } = await treated([['Metformin 500 mg', 'Twice a day', 30, 3]])
  await pool.query(`INSERT INTO health_notes (file_id, kind, name, detail) VALUES ($1, 'allergy', 'Penicillin', 'Rash')`, [file])
  await call('patient', 'POST', '/api/my/readings', { sugar: 110, fasting: true })
  const make = (body: object = {}) => call('patient', 'POST', '/api/my/shares', { shownTo: 'Dr. Asad', hours: 24, ...body })
  assert.equal((await make({ hours: 9999 })).status, 400)
  assert.equal((await make({ shownTo: '' })).status, 400)
  const code = (await make()).body.link.split('/').pop()
  assert.ok((await make()).body.link.startsWith(`${config.publicUrl}/shared/`))
  const seen = await call(null, 'GET', `/api/shared/${code}`)
  assert.equal(seen.status, 200)
  assert.deepEqual([seen.body.notes[0].name, seen.body.medicines[0].medicine, seen.body.home[0].sugar, 'phone' in seen.body.patient], ['Penicillin', 'Metformin 500 mg', 110, false])
  assert.equal((await pool.query('SELECT count(*) AS n FROM shared_records WHERE code_hash = $1', [code])).rows[0].n, 0) // only a hash is kept
  const list = (await call('patient', 'GET', '/api/my/shares')).body, used = list.find((s: any) => s.opens === 1)
  assert.deepEqual([used.shownTo, used.open], ['Dr. Asad', true])
  assert.equal((await call(null, 'GET', '/api/shared/guess')).status, 404)
  await call('patient', 'POST', `/api/my/shares/${used.id}/stop`)
  assert.equal((await call(null, 'GET', `/api/shared/${code}`)).status, 404)
  for (let i = 0; i < 4; i++) assert.equal((await make()).status, 201)
  assert.equal((await make()).status, 409) // five at a time
  const late = (await call('patient', 'GET', '/api/my/shares')).body.length
  assert.equal(late, 6)
})

test('links end when time runs out, and when the person leaves the account', async () => {
  const memberId = (await call('patient', 'POST', '/api/my/people', { name: 'Ali' })).body.id
  const make = async () => (await call('patient', 'POST', '/api/my/shares', { shownTo: 'School', hours: 1, memberId })).body.link.split('/').pop()
  const a = await make(), open = (code: string) => call(null, 'GET', `/api/shared/${code}`)
  assert.equal((await open(a)).body.patient.name, 'Ali')
  await pool.query(`UPDATE shared_records SET open_until = now() - interval '1 second'`)
  assert.equal((await open(a)).status, 404)
  const b = await make()
  assert.equal((await open(b)).status, 200)
  await call('patient', 'DELETE', `/api/my/people/${memberId}`)
  assert.equal((await open(b)).status, 404)
})
