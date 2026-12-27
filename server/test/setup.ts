// Runs against real PostgreSQL (start it with `npm run db`), because the
// guarantees being tested come from its locks and unique indexes.
// Each test file has its own database, so files can run at the same time.
const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5433/hospital_queue_test')
const file = path.basename(process.argv[1]).split('.')[0]
url.pathname = url.pathname.replace(/_test$/, `_${file}_test`)
process.env.DATABASE_URL = url.href
// Keys in this computer's .env must not reach the tests.
process.env.CLERK_PUBLISHABLE_KEY = process.env.CLERK_SECRET_KEY = process.env.MONITOR_KEY = process.env.SAFEPAY_KEY = process.env.SAFEPAY_SECRET = process.env.TURN_URL = ''
// It's always about noon at the test hospital, so tests about "20 minutes ago" never cross midnight.
const ahead = 12 - new Date().getUTCHours()
process.env.HOSPITAL_TZ = `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`
import path from 'node:path'
import pg from 'pg'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, test } from 'node:test'
import { io as connect } from 'socket.io-client'

const { createApp } = await import('../src/app.ts')
const { pool } = await import('../src/db.ts')
const { startRealtime } = await import('../src/realtime.ts')
const { seed } = await import('../src/seed.ts')
const DEMO_PASSWORD = 'only-for-these-tests-1'
const { estimateWait } = await import('../src/queue.ts')
const { config } = await import('../src/config.ts')
const { mailer } = await import('../src/mail.ts')
const { fullNumber, provider, sendText } = await import('../src/texts.ts')
const { signToken } = await import('../src/auth.ts')
const { seedHistory } = await import('../src/history.ts')
const { autopilotUser, step } = await import('../src/autopilot.ts')
const { fillWards, wardStep } = await import('../src/demo-wards.ts')
const { fillHouse, houseStep, tidyHouse } = await import('../src/demo-house.ts')
const { donors } = await import('../src/blood.ts')
const twostep = await import('../src/twostep.ts')
const { backUp, backUpAndCheck, practise } = await import('../src/backup.ts')
const { expect: expectDay, tryOut } = await import('../src/forecast.ts')
const { clean, note } = await import('../src/problems.ts')
const { eraseOld } = await import('../src/privacy.ts')
const { addDemoBranch } = await import('../src/demo-branch.ts')
const { mkdtemp, readFile, rm, writeFile } = await import('node:fs/promises')
const { tmpdir } = await import('node:os')

const server = createServer(createApp())
const io = startRealtime(server)
let base = ''
const tokens: Record<string, string> = {}
const queues: Record<string, number> = {}
const rooms: Record<string, number> = {}

async function call(who: string | null, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', ...(who && { authorization: `Bearer ${tokens[who]}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  return { status: res.status, body: text.startsWith('{') || text.startsWith('[') || text === 'null' ? JSON.parse(text) : text }
}
const walkIn = async (prefix: string, name: string, priorityReason?: string) =>
  (await call('reception', 'POST', `/api/staff/queues/${queues[prefix]}/walk-in`, { name, priorityReason })).body.token
const callNext = (who: string, prefix: string, room = rooms[prefix]) =>
  call(who, 'POST', `/api/staff/queues/${queues[prefix]}/call-next`, { counterId: room })
const active = (board: any) => board.tickets.find((t: any) => ['called', 'serving'].includes(t.status))

before(async () => {
  assert.match(process.env.DATABASE_URL!, /_test$/)
  const main = new pg.Client({ connectionString: new URL('/postgres', url).href })
  await main.connect()
  if (!(await main.query('SELECT 1 FROM pg_database WHERE datname = $1', [url.pathname.slice(1)])).rowCount) await main.query(`CREATE DATABASE ${url.pathname.slice(1)}`)
  await main.end()
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
  await seed(DEMO_PASSWORD)
  // These tests were written with small prices, which are easier to follow.
  await pool.query('UPDATE services SET price = price / 25')
  await new Promise<void>((r) => server.listen(0, r))
  base = `http://localhost:${(server.address() as AddressInfo).port}`
  for (const who of ['admin', 'reception', 'nurse', 'cashier', 'doctor', 'emergency', 'lab', 'imaging', 'pharmacy', 'support', 'nurse2', 'doctor3', 'patient']) {
    const res = await call(null, 'POST', '/api/auth/login', { email: `${who}@demo.test`, password: DEMO_PASSWORD })
    assert.equal(res.status, 200)
    tokens[who] = res.body.token
  }
  for (const r of (await pool.query('SELECT q.id, q.prefix, min(c.id) AS room FROM queues q JOIN counters c ON c.queue_id = q.id GROUP BY q.id')).rows) {
    queues[r.prefix] = r.id
    rooms[r.prefix] = r.room
  }
})
beforeEach(async () => {
  await pool.query('TRUNCATE dose_ticks, dose_reminders, home_readings, shared_records, checkouts, browser_alerts, scan_orders, scan_images, referrals, ward_supplies, vaccinations, vaccine_reminders, pregnancies, pregnancy_visits, births, questions, repeat_requests, monitors, monitor_minutes, monitor_alerts, notices, consents, connection_reads, connections, permissions, problems, backups, erasures, batches, stock_moves, purchase_orders, purchase_lines, work_shifts, leave_requests, shift_swaps, jobs, blood_bags, blood_requests, ambulance_calls, ambulance_steps, stays, bed_uses, ward_medicines, ward_doses, ward_tasks, stay_notes, discharge_summaries, operations, theatre_claims, visitor_passes, triages, visits, tickets, queue_days, audit_log, feedback, appointments, queue_exceptions, patient_files, health_notes, vitals, consultations, prescriptions, lab_orders, file_views, bills, charges, discounts, payments, shifts RESTART IDENTITY')
  await pool.query(`UPDATE queues SET status = 'open', daily_limit = 40, arrived_on = NULL, late_on = NULL, late_minutes = 0, book_from = '00:00', book_to = '23:59', slot_minutes = 30`)
  await pool.query('DELETE FROM queue_hours')
  await pool.query('UPDATE queues SET rota = false, video = false; UPDATE equipment SET working = true, problem = \'\'')
  await pool.query(`UPDATE beds SET state = 'ready'`)
  await pool.query('UPDATE hospital SET two_step = false, keep_years = NULL')
})
after(async () => { io.close(); await pool.end() })

export { twostep, server, base, tokens, queues, rooms, call, walkIn, callNext, active, createApp, pool, DEMO_PASSWORD, estimateWait, config, mailer, fullNumber, provider, sendText, signToken, seedHistory, autopilotUser, step, fillWards, wardStep, fillHouse, houseStep, tidyHouse, donors, backUp, backUpAndCheck, practise, expectDay, tryOut, clean, note, eraseOld, addDemoBranch, mkdtemp, readFile, rm, writeFile, tmpdir }
