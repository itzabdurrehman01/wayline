// A busy morning: 500 patients open the app and join at the same moment, then ten doctors work through
// the line while every phone stays live. Uses its own database, and a server of its own.
//   npm run load              500 patients
//   npm run load -- 200 30    200 patients, 30 seconds of calling
import { spawn } from 'node:child_process'
import path from 'node:path'
import pg from 'pg'
import { io, type Socket } from 'socket.io-client'

const PEOPLE = Number(process.argv[2] ?? 500), SECONDS = Number(process.argv[3] ?? 30), QUEUES = 10, PORT = 4090
const PACE = 2000 // between a doctor's clicks. Real visits take minutes, so this is far busier than life.
const server = process.env.LOAD_SERVER_URL ?? 'postgres://postgres:postgres@localhost:5433', NAME = 'hospital_queue_load'
process.env.DATABASE_URL = `${server}/${NAME}`
const base = `http://localhost:${PORT}`

const main = new pg.Client({ connectionString: `${server}/postgres` })
await main.connect()
await main.query(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`)
await main.query(`CREATE DATABASE ${NAME}`)

const { pool } = await import('../src/db.ts')
const { seed } = await import('../src/seed.ts')
const { signToken } = await import('../src/auth.ts')
await seed()
const letter = (i: number) => `X${String.fromCharCode(65 + i)}`
const { rows: [{ id: department }] } = await pool.query(`SELECT id FROM departments WHERE name = 'Outpatients'`)
const doctors: { token: string; queue: number; room: number }[] = []
for (let i = 0; i < QUEUES; i++) {
  const { rows: [q] } = await pool.query(`INSERT INTO queues (department_id, name, prefix, daily_limit, default_minutes, qr_token) VALUES ($1, $2, $3, 1000, 10, $2) RETURNING id`, [department, `Doctor ${i + 1}`, letter(i)])
  const { rows: [c] } = await pool.query('INSERT INTO counters (queue_id, name) VALUES ($1, $2) RETURNING id', [q.id, 'Room'])
  const { rows: [u] } = await pool.query(`INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, 'x', 'staff') RETURNING id, role`, [`Doctor ${i + 1}`, `load-doctor-${i}@demo.test`])
  await pool.query('INSERT INTO staff_queues VALUES ($1, $2)', [u.id, q.id])
  doctors.push({ token: signToken(u, 0), queue: q.id, room: c.id })
}
const { rows: people } = await pool.query(`INSERT INTO users (name, email, password_hash, role) SELECT 'Patient ' || n, 'load-' || n || '@demo.test', 'x', 'patient' FROM generate_series(1, $1) n RETURNING id, role`, [PEOPLE])

const child = spawn(process.execPath, ['src/index.ts'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(PORT), DEMO_MODE: 'false', BACKUP_DIR: '' }, stdio: ['ignore', 'ignore', 'inherit'] })
const times: Record<string, number[]> = {}
let failed = 0
async function call(what: string, token: string, url: string, body?: unknown) {
  const start = performance.now()
  try {
    const res = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined })
    const answer = await res.json()
    ;(times[what] ??= []).push(performance.now() - start)
    if (!res.ok) { failed++; console.error(what, res.status, answer.error) }
    return answer
  } catch (e) { failed++; console.error(what, (e as Error).message) }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
try {
  for (let i = 0; !(await fetch(`${base}/api/health`).catch(() => null))?.ok; i++) { if (i > 100) throw new Error('The server didn’t start.'); await wait(200) }

  // Everyone's app is open and live.
  const phones: { token: string; socket: Socket; userId: number }[] = []
  const calledAt = new Map<number, number>() // user, to the moment the doctor pressed the button
  await Promise.all(people.map((p) => new Promise<void>((ready, fail) => {
    const token = signToken(p, 0), socket = io(base, { auth: { token }, transports: ['websocket'], reconnection: false })
    const phone = { token, socket, userId: p.id as number }
    phones.push(phone)
    socket.once('ready', () => ready()); socket.once('connect_error', fail)
    // As the real app does: any change means fetching the visit again.
    let fetching = false, again = false
    const refresh = async () => {
      if (fetching) { again = true; return }
      fetching = true
      do { again = false; await call('Phone refreshes', token, '/api/my/visit') } while (again)
      fetching = false
    }
    socket.on('visit:changed', refresh)
    socket.on('notify', (n: { title: string }) => { const at = calledAt.get(p.id); if (at && /turn|go to/i.test(n.title)) { (times['From “Call next” to the phone'] ??= []).push(performance.now() - at); calledAt.delete(p.id) } })
  })))
  console.log(`${phones.length} phones connected.`)

  const start = performance.now()
  const joined = await Promise.all(phones.map((p, i) => call('Joining together', p.token, '/api/my/join', { queueId: doctors[i % QUEUES].queue })))
  console.log(`${joined.filter((j) => j?.active).length} people got a token in ${((performance.now() - start) / 1000).toFixed(1)} s.`)
  await pool.query(`UPDATE tickets SET checked_in_at = now() WHERE checked_in_at IS NULL`)

  await wait(3000) // as people do, the doctors start once the rush at the door is over
  const end = performance.now() + SECONDS * 1000
  let seen = 0
  await Promise.all(doctors.map(async (d) => {
    while (performance.now() < end) {
      const { rows: [next] } = await pool.query(`SELECT patient_id AS id FROM tickets WHERE queue_id = $1 AND status = 'waiting' ORDER BY number LIMIT 1`, [d.queue])
      if (!next) break
      calledAt.set(next.id, performance.now())
      const board = await call('Doctor’s clicks', d.token, `/api/staff/queues/${d.queue}/call-next`, { counterId: d.room })
      const now = board?.tickets?.find((t: { status: string }) => t.status === 'called')
      if (!now) break
      await wait(PACE)
      await call('Doctor’s clicks', d.token, `/api/staff/tickets/${now.id}/start`, {})
      await wait(PACE)
      await call('Doctor’s clicks', d.token, `/api/staff/tickets/${now.id}/complete`, {})
      seen++
    }
  }))
  await wait(1500)
  for (const p of phones) p.socket.disconnect()

  const { rows: [check] } = await pool.query(`SELECT count(*)::int AS tickets, count(DISTINCT (queue_id, number))::int AS tokens, count(DISTINCT patient_id)::int AS patients FROM tickets`)
  const at = (list: number[], p: number) => `${Math.round(list[Math.min(list.length - 1, Math.floor(list.length * p))])} ms`
  console.log(`${seen} patients were seen by ${QUEUES} doctors.\n`)
  console.table(Object.fromEntries(Object.entries(times).map(([what, list]) => { list.sort((a, b) => a - b); return [what, { times: list.length, 'half within': at(list, 0.5), '95% within': at(list, 0.95), '99% within': at(list, 0.99), slowest: at(list, 1) }] })))
  console.log(`Failed requests: ${failed}. Tokens given: ${check.tickets}, all different: ${check.tokens === check.tickets && check.patients === check.tickets ? 'yes' : 'NO'}.`)
  if (failed || check.tokens !== check.tickets || check.tickets !== PEOPLE) process.exitCode = 1
} finally {
  child.kill()
  await pool.end()
  await wait(500)
  await main.query(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`)
  await main.end()
}
