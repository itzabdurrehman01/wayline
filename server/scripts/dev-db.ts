// Runs a private PostgreSQL for development on port 5433.
// Separate from any PostgreSQL already installed on the computer.
import EmbeddedPostgres from 'embedded-postgres'
import { existsSync } from 'node:fs'
import path from 'node:path'

const databaseDir = path.resolve(import.meta.dirname, '../.pgdata')
const pg = new EmbeddedPostgres({
  databaseDir, port: 5433, user: 'postgres', password: 'postgres', persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
})

if (!existsSync(path.join(databaseDir, 'PG_VERSION'))) await pg.initialise()
await pg.start()
const client = pg.getPgClient()
await client.connect()
for (const name of ['hospital_queue', 'hospital_queue_test']) {
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])
  if (!rowCount) await client.query(`CREATE DATABASE ${name}`)
}
await client.end()
console.log('PostgreSQL is ready on port 5433. Press Ctrl+C to stop it.')

const stop = async () => { await pg.stop(); process.exit(0) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
