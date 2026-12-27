// X-ray and scans, letters to other hospitals, and the ward's link to the laboratory, the stock and the bill.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { call, eraseOld, signToken, pool, queues, walkIn, rooms, tokens } from './setup.ts'
import * as setup from './setup.ts'
const { sample } = await import('../src/scans.ts')
const { sampleReports, sampleScan, wardOrdersStep } = await import('../src/demo-scans.ts')

/** Someone sitting with the doctor now. */
async function seen(name: string) {
  await walkIn('A', name)
  const { rows: [t] } = await pool.query(`UPDATE tickets t SET status = 'serving', called_at = now(), started_at = now(), counter_id = $2 FROM visits v WHERE v.id = t.visit_id AND v.patient_name = $1 RETURNING t.id, v.id AS visit, v.file_id AS file`, [name, rooms.A])
  return t as { id: number; visit: number; file: number }
}
const toScan = async (t: { id: number }) => { const x = (await pool.query(`SELECT id FROM queues WHERE prefix = 'X'`)).rows[0].id; assert.equal((await call('doctor', 'POST', `/api/staff/tickets/${t.id}/complete`, { route: [x] })).status, 200) }
const base = () => (setup as unknown as { base: string }).base
async function raw(who: string, path: string, body?: Buffer) {
  const r = await fetch(base() + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${tokens[who]}`, ...(body && { 'content-type': 'image/jpeg' }) }, body: body && new Uint8Array(body) })
  return { status: r.status, type: r.headers.get('content-type') ?? '', cache: r.headers.get('cache-control') ?? '', bytes: Buffer.from(await r.arrayBuffer()) }
}
const orders = async (file: number) => (await pool.query('SELECT o.* FROM scan_orders o JOIN visits v ON v.id = o.visit_id WHERE v.file_id = $1 ORDER BY o.id', [file])).rows

test('a scan goes from the doctor to imaging and back, with its pictures and its price', async () => {
  const t = await seen('Scan Person')
  const ask = (who: string, body: object) => call(who, 'POST', `/api/care/tickets/${t.id}/scans`, body)
  assert.equal((await ask('doctor', { scan: 'magic', question: 'Is it broken?' })).status, 400)
  assert.equal((await ask('emergency', { scan: 'xray-chest', question: 'Any infection?' })).status, 403)
  assert.deepEqual((await ask('doctor', { scan: 'xray-chest', question: 'Any infection?', urgent: true })).body, { saved: true, warning: null })
  assert.equal((await ask('doctor', { scan: 'xray-chest', question: 'Any infection?' })).status, 409)
  const [o] = await orders(t.file)
  // Imaging sees the file only once the patient is sent to them.
  assert.equal((await call('imaging', 'GET', `/api/care/files/${t.file}/scans`)).status, 403)
  await toScan(t)
  const { body: list } = await call('imaging', 'GET', '/api/care/worklist')
  assert.deepEqual([list.kind, list.work[0].what, list.work[0].urgent], ['imaging', 'Chest X-ray', true])
  assert.equal((await call('imaging', 'GET', `/api/care/files/${t.file}/scans`)).body.imaging, true)

  const picture = await sample('xray-chest'), at = `/api/care/scans/${o.id}/images`
  assert.equal((await raw('imaging', at, picture)).status, 200)
  assert.equal((await raw('imaging', at, Buffer.from('<svg onload="alert(1)"></svg> not a picture'))).status, 400)
  assert.equal((await raw('imaging', at, Buffer.alloc(6_000_000, 1))).status, 413)
  for (const who of ['doctor', 'lab', 'pharmacy', 'reception', 'patient']) assert.equal((await raw(who, at, picture)).status, 403, who)
  const { rows: [i] } = await pool.query('SELECT id FROM scan_images')
  const shown = await raw('imaging', `${at}/${i.id}`)
  assert.deepEqual([shown.status, shown.type, shown.cache, shown.bytes.equals(picture)], [200, 'image/jpeg', 'private, no-store', true])
  for (const who of ['emergency', 'lab', 'nurse', 'admin', 'patient']) assert.equal((await raw(who, `${at}/${i.id}`)).status, 403, who)
  assert.equal((await fetch(`${base()}${at}/${i.id}`)).status, 401)

  const report = { findings: 'Both lungs are clear.', conclusion: 'Normal chest.' }
  assert.equal((await call('doctor', 'POST', `/api/care/scans/${o.id}/report`, report)).status, 403)
  const both = await Promise.all([1, 2].map(() => call('imaging', 'POST', `/api/care/scans/${o.id}/report`, report)))
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
  assert.equal((await call('imaging', 'DELETE', `${at}/${i.id}`)).status, 409)
  assert.equal((await call('imaging', 'POST', `/api/care/scans/${o.id}/report`, { ...report, conclusion: 'Small shadow, look again.', attention: true, correct: true })).status, 200)
  assert.equal((await orders(t.file))[0].before[0].conclusion, 'Normal chest.')
  const { rows: [c] } = await pool.query(`SELECT name, unit_price FROM charges WHERE source = $1`, [`scan:${o.id}`])
  assert.deepEqual([c.name, c.unit_price], ['Chest X-ray', 2400])

  const { body: inbox } = await call('doctor', 'GET', '/api/care/results')
  assert.deepEqual([inbox.scans[0].scan, inbox.scans[0].attention, inbox.scans[0].corrected], ['Chest X-ray', true, true])
  assert.equal((await call('doctor', 'GET', `/api/care/reports/${o.id}`)).body.conclusion, 'Small shadow, look again.')
  assert.equal((await call('emergency', 'GET', `/api/care/reports/${o.id}`)).status, 404)
  assert.equal((await call('doctor', 'POST', `/api/care/reports/${o.id}/read`)).status, 200)
  assert.equal((await call('doctor', 'POST', `/api/care/reports/${o.id}/read`)).status, 409)
})

test('X-rays in pregnancy need a reason, and an order can be taken back only before it is done', async () => {
  const t = await seen('Expecting Mother')
  await pool.query(`INSERT INTO pregnancies (file_id, last_period, due_on, past_births, watch, opened_by) SELECT $1, current_date - 100, current_date + 180, 0, '', id FROM users WHERE email = 'nurse@demo.test'`, [t.file])
  const ask = (body: object) => call('doctor', 'POST', `/api/care/tickets/${t.id}/scans`, body)
  assert.match((await ask({ scan: 'xray-chest', question: 'Any infection?' })).body.warning, /is pregnant/)
  assert.equal((await ask({ scan: 'us-pregnancy', question: 'Growth check' })).body.saved, true)
  assert.equal((await ask({ scan: 'xray-chest', question: 'Any infection?', riskReason: 'Life at risk, belly shielded' })).body.saved, true)
  const [first, second] = await orders(t.file)
  assert.equal(second.risk_reason, 'Life at risk, belly shielded')
  assert.equal((await call('emergency', 'POST', `/api/care/scans/${first.id}/cancel`)).status, 403)
  assert.equal((await call('doctor', 'POST', `/api/care/scans/${first.id}/cancel`)).status, 200)
  assert.equal((await call('doctor', 'POST', `/api/care/scans/${first.id}/cancel`)).status, 409)
})

test('a patient sees their own reported scans and nobody else’s', async () => {
  const joined = await call('patient', 'POST', `/api/my/join`, { queueId: queues.A })
  assert.ok(joined.status < 300, JSON.stringify(joined.body))
  const { rows: [v] } = await pool.query(`SELECT v.id, t.id AS ticket, v.file_id AS file FROM visits v JOIN tickets t ON t.visit_id = v.id`)
  await sampleScan({ id: (await pool.query(`SELECT id FROM users WHERE email = 'doctor@demo.test'`)).rows[0].id } as never, v.id, v.ticket)
  assert.deepEqual((await call('patient', 'GET', '/api/my/scans')).body.map((s: any) => [s.status, s.images.length, 'question' in s]), [['ordered', 0, false]])
  await sampleReports({ id: 1 } as never, v.ticket)
  const { body: [s] } = await call('patient', 'GET', '/api/my/scans')
  assert.deepEqual([s.status, s.sample, s.images.length], ['done', true, 1])
  assert.equal((await raw('patient', `/api/my/scans/${s.id}/images/${s.images[0]}`)).type, 'image/jpeg')
  const { rows: [other] } = await pool.query(`INSERT INTO users (name, email, password_hash, role) VALUES ('Other', 'other-scan@demo.test', 'x', 'patient') RETURNING id, role`)
  tokens.other = signToken(other, 0)
  assert.equal((await raw('other', `/api/my/scans/${s.id}/images/${s.images[0]}`)).status, 404)
})

test('a letter to another hospital opens only with its link, takes one reply, and can be stopped', async () => {
  const t = await seen('Letter Person')
  await pool.query(`INSERT INTO health_notes (file_id, kind, name, detail, added_by) VALUES ($1, 'allergy', 'Penicillin', 'Rash', 1)`, [t.file])
  const letter = { hospital: 'Nishtar Hospital', department: 'Heart surgery', urgency: 'week', reason: 'Needs a valve operation.' }
  for (const who of ['nurse', 'lab', 'reception', 'emergency', 'patient']) assert.equal((await call(who, 'POST', `/api/care/files/${t.file}/referrals`, letter)).status, 403, who)
  const { body: { link } } = await call('doctor', 'POST', `/api/care/files/${t.file}/referrals`, letter)
  const code = link.split('/').at(-1) as string, at = `/api/referral/${code}`
  const { rows: [r] } = await pool.query('SELECT * FROM referrals')
  assert.ok(code.length >= 32 && !JSON.stringify(r).includes(code), 'the link itself is never stored')
  const { body: open } = await call(null, 'GET', at)
  assert.deepEqual([open.patient.name, open.notes[0].name, open.reason, 'code_hash' in open], ['Letter Person', 'Penicillin', letter.reason, false])
  assert.equal((await call(null, 'GET', `/api/referral/${code.slice(0, -1)}x`)).status, 404)
  // Later changes to the file don't rewrite the letter.
  await pool.query(`UPDATE patient_files SET name = 'Renamed' WHERE id = $1`, [t.file])
  assert.equal((await call(null, 'GET', at)).body.patient.name, 'Letter Person')
  const replies = await Promise.all([1, 2].map(() => call(null, 'POST', `${at}/reply`, { name: 'Dr. Asad', reply: 'Seen today. Operation next week.' })))
  assert.deepEqual(replies.map((x) => x.status).sort(), [200, 409])
  assert.equal((await call('nurse', 'GET', `/api/care/files/${t.file}/referrals`)).body.list[0].repliedBy, 'Dr. Asad')
  const { body: fresh } = await call('doctor', 'POST', `/api/care/referrals/${r.id}/link`)
  assert.equal((await call(null, 'GET', at)).status, 404)
  assert.equal((await call(null, 'GET', `/api/referral/${fresh.link.split('/').at(-1)}`)).status, 200)
  assert.equal((await call('doctor', 'POST', `/api/care/referrals/${r.id}/stop`)).status, 200)
  assert.equal((await call(null, 'GET', `/api/referral/${fresh.link.split('/').at(-1)}`)).status, 404)
  assert.equal((await call('patient', 'GET', `/api/my/letters/${r.id}`)).status, 404)
})

test('a ward patient’s tests, scans and packs reach the right people, the shelf and the bill', async () => {
  const t = await seen('Ward Person')
  const { rows: [ward] } = await pool.query('SELECT id FROM wards WHERE archived_at IS NULL ORDER BY id LIMIT 1')
  const { rows: [stay] } = await pool.query(`INSERT INTO stays (visit_id, file_id, ward_id, doctor_id, reason, status, admitted_at) SELECT $1, $2, $3, id, 'Fever', 'in', now() FROM users WHERE email = 'doctor@demo.test' RETURNING id`, [t.visit, t.file, ward.id])
  const on = (who: string, path: string, body: object) => call(who, 'POST', `/api/care/stays/${stay.id}/${path}`, body)
  assert.equal((await call('lab', 'GET', `/api/care/files/${t.file}`)).status, 403)
  assert.equal((await on('nurse', 'tests', { tests: ['sugar'] })).status, 403)
  assert.equal((await on('doctor', 'tests', { tests: ['sugar'] })).status, 200)
  assert.equal((await on('doctor', 'scans', { scan: 'us-abdomen', question: 'Any stones?' })).body.saved, true)
  // The next day, the laboratory still finds the order.
  await pool.query(`UPDATE visits SET day = current_date - 1 WHERE id = $1`, [t.visit])
  await pool.query(`UPDATE tickets SET day = current_date - 1 WHERE visit_id = $1`, [t.visit])
  const { body: lab } = await call('lab', 'GET', '/api/care/worklist')
  assert.deepEqual([lab.work[0].place, lab.work[0].name, lab.work[0].what], ['ward', 'Ward Person', 'Fasting blood sugar'])
  const { body: file } = await call('lab', 'GET', `/api/care/files/${t.file}`)
  assert.equal(file.orders[0].today, true)
  assert.equal((await call('lab', 'POST', `/api/care/tests/${lab.work[0].id}/result`, { values: { Glucose: '90' } })).status, 200)
  assert.equal((await call('imaging', 'GET', '/api/care/worklist')).body.work[0].place, 'ward')

  assert.equal((await on('doctor', 'medicines', { medicine: 'Paracetamol 500 mg', dose: '1 tablet', note: '', allergyReason: '', times: ['08:00'], gapHours: null })).body.saved, true)
  await pool.query(`INSERT INTO medicines (name, reorder_at) VALUES ('Paracetamol 500 mg', 5) ON CONFLICT DO NOTHING`)
  await pool.query(`INSERT INTO batches (medicine_id, number, expires, packs) SELECT id, 'W1', current_date + 100, 10 FROM medicines WHERE name = 'Paracetamol 500 mg'`)
  const { body: list } = await call('pharmacy', 'GET', '/api/care/worklist')
  assert.deepEqual([list.supplies.length, list.supplies[0].inStock], [1, 10])
  const { rows: [m] } = await pool.query('SELECT id FROM ward_medicines')
  assert.equal((await call('nurse', 'POST', `/api/care/ward-medicines/${m.id}/ask`)).status, 409)
  const send = (who: string, supply: number, body: object) => call(who, 'POST', `/api/care/ward-supplies/${supply}`, body)
  assert.equal((await send('lab', list.supplies[0].id, { packs: 1 })).status, 403)
  assert.equal((await send('pharmacy', list.supplies[0].id, { packs: null, note: '' })).status, 400)
  assert.equal((await send('pharmacy', list.supplies[0].id, { packs: 50 })).status, 409)
  const both = await Promise.all([1, 2].map(() => send('pharmacy', list.supplies[0].id, { packs: 2 })))
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
  assert.equal((await pool.query('SELECT sum(packs)::int AS n FROM batches')).rows[0].n, 8)
  const { rows: charges } = await pool.query(`SELECT source, quantity FROM charges WHERE source LIKE 'ward-medicine:%' OR source LIKE 'test:%' ORDER BY source DESC`)
  assert.deepEqual(charges.map((c) => c.quantity), [2, 1])
  assert.equal((await call('nurse', 'POST', `/api/care/ward-medicines/${m.id}/ask`)).status, 200)
  await pool.query(`UPDATE ward_supplies SET asked_at = now() - interval '1 hour'`)
  assert.equal(await wardOrdersStep({ id: 1 } as never), true)
  // Going home clears what was still open.
  assert.equal((await on('doctor', 'leave', { diagnosis: 'Fever', treatment: 'Fluids', medicines: '', advice: '', usualDoctor: '' })).status, 200)
  assert.equal((await orders(t.file))[0].status, 'cancelled')
})

test('erasing a file takes its scans, pictures and letters', async () => {
  const t = await seen('Gone Person')
  await sampleScan({ id: 1 } as never, t.visit, t.id)
  await sampleReports({ id: 1 } as never, t.id)
  await call('doctor', 'POST', `/api/care/files/${t.file}/referrals`, { hospital: 'Nishtar', department: 'Heart', urgency: 'now', reason: 'Chest pain.' })
  await pool.query(`UPDATE visits SET day = current_date - 4000; UPDATE tickets SET day = current_date - 4000; UPDATE patient_files SET created_at = now() - interval '4000 days'; UPDATE hospital SET keep_years = 8`)
  assert.equal(await eraseOld(), 0, 'an unpaid bill keeps the file')
  await pool.query('DELETE FROM charges')
  assert.equal(await eraseOld(), 1)
  const { rows: [left] } = await pool.query(`SELECT (SELECT count(*)::int FROM scan_images) AS images, (SELECT count(*)::int FROM referrals) AS letters, (SELECT findings FROM scan_orders) AS findings`)
  assert.deepEqual(left, { images: 0, letters: 0, findings: '' })
})
