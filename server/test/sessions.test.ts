// Logins that renew themselves, one for each device, and the API's description of itself.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import jwt from 'jsonwebtoken'
import { call, config, DEMO_PASSWORD, pool, tokens } from './setup.ts'
import * as setup from './setup.ts'

type Answer = { status: number; body: any; cookie: string }
async function send(path: string, { body, cookie, app, token, method = 'POST' }: { body?: object; cookie?: string; app?: boolean; token?: string; method?: string }): Promise<Answer & { set: string }> {
  const r = await fetch((setup as unknown as { base: string }).base + path, { method, headers: { 'content-type': 'application/json', ...(cookie && { cookie }), ...(app && { 'x-wayline-app': '1' }), ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) })
  const set = r.headers.get('set-cookie') ?? ''
  return { status: r.status, body: await r.json().catch(() => null), set, cookie: set.split(';')[0] }
}
const login = (who: string, app = false) => send('/api/auth/login', { app, body: { email: `${who}@demo.test`, password: DEMO_PASSWORD } })
const renew = (who: 'staff' | 'patient', cookie: string) => send('/api/auth/renew', { cookie, body: { who } })
const me = async (token: string) => (await send('/api/auth/me', { token, method: 'GET' })).status

test('a login lasts minutes, and a hidden cookie renews it', async () => {
  const first = await login('doctor')
  const { exp, iat } = jwt.decode(first.body.token) as { exp: number; iat: number }
  assert.equal(exp - iat, 15 * 60)
  assert.equal(first.body.renew, undefined, 'page scripts never see the renewal code')
  assert.match(first.set, /HttpOnly/); assert.match(first.set, /SameSite=Strict/); assert.match(first.set, /Path=\/api\/auth/)
  const code = first.cookie.split('=')[1]
  assert.equal((await pool.query('SELECT 1 FROM sessions WHERE hash = $1 OR before_hash = $1', [code])).rowCount, 0, 'only its hash is kept')

  const second = await renew('staff', first.cookie)
  assert.equal(second.status, 200)
  assert.notEqual(second.cookie, first.cookie)
  assert.equal(await me(second.body.token), 200)
  assert.equal((await renew('patient', second.cookie)).status, 401, 'a staff login can’t become a patient’s')
  assert.equal((await send('/api/auth/renew', { body: { who: 'staff' } })).status, 401)
})

test('two tabs can renew at once, but a copied old code ends the session', async () => {
  const { cookie, body } = await login('doctor')
  const [a, b] = await Promise.all([renew('staff', cookie), renew('staff', cookie)])
  assert.deepEqual([a.status, b.status], [200, 200])
  assert.equal(a.cookie, b.cookie, 'both end with the same code')
  const next = await renew('staff', a.cookie)
  assert.equal(next.status, 200)
  assert.equal((await renew('staff', cookie)).status, 401, 'two codes old')
  await pool.query(`UPDATE sessions SET rotated_at = now() - interval '11 minutes'`)
  assert.equal((await renew('staff', a.cookie)).status, 401, 'one code old, but long after it was replaced')
  assert.equal((await renew('staff', next.cookie)).status, 401, 'so nobody keeps the session')
  assert.equal(await me(body.token), 401)
})

test('a staff login ends with the shift, and a patient’s goes on while it’s used', async () => {
  const left = async (cookie: string) => (await pool.query(`SELECT extract(epoch FROM expires_at - now()) / 3600 AS h FROM sessions WHERE hash = encode(sha256($1::bytea), 'hex')`, [cookie.split('=')[1]])).rows[0].h
  const shift = await login('nurse'), home = await login('patient')
  await pool.query(`UPDATE sessions SET expires_at = now() + interval '1 hour'`)
  assert.ok(await left((await renew('staff', shift.cookie)).cookie) <= 1)
  assert.ok(await left((await renew('patient', home.cookie)).cookie) > 1400)
  await pool.query(`UPDATE sessions SET expires_at = now() - interval '1 minute'`)
  assert.equal((await renew('staff', shift.cookie)).status, 401)
  await pool.query(`UPDATE sessions SET expires_at = now() + interval '12 hours'`)
})

test('the phone app holds its own code, and each device can be logged out alone', async () => {
  const phone = await login('patient', true), web = await login('patient')
  assert.ok(phone.body.renew); assert.equal(phone.set, '')
  const again = await send('/api/auth/renew', { app: true, body: { who: 'patient', renew: phone.body.renew } })
  assert.equal(again.status, 200); assert.notEqual(again.body.renew, phone.body.renew)

  const { body: list } = await send('/api/auth/sessions', { token: web.body.token, method: 'GET' })
  assert.equal(list[0].here, true)
  const other = list.find((s: any) => s.device === 'Wayline app')
  assert.equal((await call('doctor', 'DELETE', `/api/auth/sessions/${other.id}`)).status, 404, 'only your own')
  assert.equal((await send(`/api/auth/sessions/${other.id}`, { token: web.body.token, method: 'DELETE' })).status, 200)
  assert.equal(await me(again.body.token), 401); assert.equal(await me(web.body.token), 200)

  assert.equal((await send('/api/auth/logout', { token: web.body.token })).status, 200)
  assert.equal(await me(web.body.token), 401)
  assert.equal((await renew('patient', web.cookie)).status, 401)
})

test('a new password ends every session, and logins from before sessions still work', async () => {
  const { cookie, body } = await login('support')
  await pool.query(`UPDATE users SET token_version = token_version + 1 WHERE email = 'support@demo.test'`)
  assert.equal((await renew('staff', cookie)).status, 401); assert.equal(await me(body.token), 401)
  await pool.query(`UPDATE users SET token_version = token_version - 1 WHERE email = 'support@demo.test'`)
  const { rows: [u] } = await pool.query(`SELECT id, role, token_version FROM users WHERE email = 'support@demo.test'`)
  assert.equal(await me(setup.signToken(u, u.token_version)), 200)
})

test('demo visitors see only their own device on a shared account', async () => {
  await login('doctor')
  const mine = await login('doctor')
  config.demo = true
  try {
    const { body: list } = await send('/api/auth/sessions', { token: mine.body.token, method: 'GET' })
    assert.deepEqual(list.map((s: any) => s.here), [true])
    assert.equal((await send(`/api/auth/sessions/${list[0].id}`, { token: mine.body.token, method: 'DELETE' })).status, 403)
  } finally { config.demo = false }
})

test('the API describes every route, who may use it and what it takes', async () => {
  const { status, body: spec } = await call(null, 'GET', '/api/openapi.json')
  assert.equal(status, 200); assert.equal(spec.openapi, '3.1.0')
  assert.ok(Object.keys(spec.paths).length > 150)
  assert.deepEqual(spec.paths['/api/my/visit'].get['x-roles'], ['patient'])
  assert.equal(spec.paths['/api/departments'].get.security, undefined)
  const { BODIES } = await import('../src/api-docs.ts')
  for (const key of Object.keys(BODIES)) { const [method, path] = key.split(' '); assert.ok(spec.paths[path.replace(/:(\w+)/g, '{$1}')]?.[method]?.requestBody, `${key} is described but isn’t a route`) }
  const ids = Object.values(spec.paths).flatMap((m: any) => Object.values(m).map((c: any) => c.operationId))
  assert.equal(new Set(ids).size, ids.length)
})

test('phones can report failures too, without anything that names someone', async () => {
  assert.equal((await call(null, 'POST', '/api/problems', { message: 'Cannot read "Ayesha Khan" of 03001234567', page: 'android app screen', from: 'phone' })).status, 204)
  const { rows: [p] } = await pool.query(`SELECT source, message FROM problems WHERE source = 'phone'`)
  assert.equal(p.source, 'phone'); assert.doesNotMatch(p.message, /Ayesha|0300/)
  assert.ok(tokens.admin)
})
