import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import pg from 'pg'
import { config } from './config.ts'

pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v)
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number)
pg.types.setTypeParser(pg.types.builtins.INT8, Number)

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  // Makes current_date mean "today at the hospital".
  options: `-c timezone=${config.timeZone}`,
})
pool.on('error', (err) => console.error('Database connection lost:', err.message))

export type Db = pg.Pool | pg.PoolClient

export async function tx<T>(run: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await run(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

// Runs each file in migrations/ once, in order. Never edit one that has run.
export async function migrate() {
  const dir = path.resolve(import.meta.dirname, '../migrations')
  await tx(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(72401)') // one server at a time
    await db.query('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, ran_at timestamptz NOT NULL DEFAULT now())')
    const { rows } = await db.query('SELECT name FROM migrations')
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      if (rows.some((r) => r.name === file)) continue
      await db.query(await readFile(path.join(dir, file), 'utf8'))
      await db.query('INSERT INTO migrations (name) VALUES ($1)', [file])
    }
  })
}
