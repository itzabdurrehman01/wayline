// Creates the first administrator of a real (non-demo) hospital:
//   node src/create-admin.ts "Full Name" name@example.com
import { randomBytes } from 'node:crypto'
import { hashPassword } from './auth.ts'
import { migrate, pool } from './db.ts'
import { email, name } from './validate.ts'

const person = { name: name.parse(process.argv[2]), email: email.parse(process.argv[3]) }
const password = randomBytes(9).toString('base64url')
await migrate()
const { rowCount } = await pool.query(
  `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'admin') ON CONFLICT (email) DO NOTHING`,
  [person.name, person.email, await hashPassword(password)])
console.log(rowCount ? `Administrator created. First password: ${password}\nLog in and change it.` : 'That email already has an account.')
await pool.end()
