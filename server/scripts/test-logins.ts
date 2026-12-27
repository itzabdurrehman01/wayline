// Logins for the browser tests, on this computer's own database only. It isn't part of the published image.
//   open     lets the tests log in as the sample staff, with a new random password
//   patient  makes one sample patient with a past
//   close    ends all of them, as starting the server does
import { randomBytes, randomInt } from 'node:crypto'
import { hashPassword } from '../src/auth.ts'
import { config } from '../src/config.ts'
import { pool } from '../src/db.ts'
import { guestFamily } from '../src/demo-family.ts'
import { guestPast } from '../src/demo-guest.ts'
import { guestScan } from '../src/demo-scans.ts'
import { closeSampleAccounts } from '../src/first-admin.ts'

const { hostname } = new URL(config.databaseUrl)
if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) throw new Error('Test logins are only for a database on this computer.')
const password = randomBytes(18).toString('base64url'), hash = await hashPassword(password)
if (process.argv[2] === 'open') {
  await pool.query(`UPDATE users SET active = true, password_hash = $1 WHERE email LIKE '%@demo.test' AND role <> 'patient'`, [hash])
  console.log(JSON.stringify({ password }))
} else if (process.argv[2] === 'patient') {
  const email = `guest-${randomBytes(8).toString('hex')}@demo.invalid`
  const { rows: [user] } = await pool.query(`INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'patient') RETURNING id, name`, [`Guest ${randomInt(1000, 10_000)}`, email, hash])
  await guestPast(user); await guestFamily(user); await guestScan(user)
  console.log(JSON.stringify({ email, password }))
} else if (process.argv[2] === 'close') await closeSampleAccounts()
await pool.end()
