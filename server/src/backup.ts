// Encrypted backups, and the practice that proves they work: each one is restored into a
// spare schema, where every table must hold the same rows as when it was saved.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { Transform, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'
import pg from 'pg'
import { config } from './config.ts'
import { pool, type Db } from './db.ts'

const MARK = Buffer.from('WAYLINE1'), IV = 12, TAG = 16, HEAD = MARK.length + 16 + IV
const NAME = /^wayline-\d{8}-\d{6}-[0-9a-f]{4}\.backup$/
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`
const MIGRATIONS = path.resolve(import.meta.dirname, '../migrations')
type Table = { name: string; columns: string[]; rows: number; sum: string }
type Header = { made: string; migrations: string[]; tables: Table[] }

const keyFrom = (salt: Buffer) => {
  if (config.backupKey.length < 16) throw new Error('Set BACKUP_KEY to a secret of at least 16 characters.')
  return scryptSync(config.backupKey, salt, 32)
}
const LIST = `SELECT c.relname AS name, array_agg(a.attname::text ORDER BY a.attnum) FILTER (WHERE a.attgenerated = '') AS columns
  FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  WHERE c.relnamespace = $1::regnamespace AND c.relkind = 'r' GROUP BY c.relname ORDER BY c.relname`
/** The same for the same rows, whatever order they come in. */
const measure = async (db: Db, schema: string, table: string) =>
  (await db.query(`SELECT count(*)::int AS rows, coalesce(sum(hashtextextended(row_to_json(t)::text, 0)::numeric), 0)::text AS sum FROM ${quote(schema)}.${quote(table)} t`)).rows[0] as { rows: number; sum: string }

/** Saves every table as it was at one moment, while the hospital keeps working. */
export async function backUp(dir = config.backupDir, schema = 'public') {
  const salt = randomBytes(16), iv = randomBytes(IV), cipher = createCipheriv('aes-256-gcm', keyFrom(salt), iv)
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, `wayline-${new Date().toISOString().replace(/\D/g, '').replace(/^(\d{8})(\d{6}).*/, '$1-$2')}-${randomBytes(2).toString('hex')}.backup`)
  const db = await pool.connect()
  let rows = 0
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const tables: Table[] = []
    for (const t of (await db.query(LIST, [schema])).rows) tables.push({ ...t, ...await measure(db, schema, t.name) })
    rows = tables.reduce((n, t) => n + t.rows, 0)
    const header: Header = { made: new Date().toISOString(), migrations: (await db.query(`SELECT name FROM ${quote(schema)}.migrations ORDER BY name`)).rows.map((r) => r.name), tables }
    async function* lines() {
      yield `${JSON.stringify(header)}\n`
      for (const t of tables) {
        await db.query(`DECLARE saving NO SCROLL CURSOR FOR SELECT row_to_json(t)::text AS row FROM ${quote(schema)}.${quote(t.name)} t`)
        for (;;) {
          const part = await db.query('FETCH 2000 FROM saving')
          if (!part.rowCount) break
          yield `${t.name}\t[${part.rows.map((r) => r.row).join(',')}]\n`
        }
        await db.query('CLOSE saving')
      }
    }
    // Written under another name first, so a half-finished file is never taken for a backup.
    const seal = new Transform({
      transform(chunk, _e, done) { done(null, cipher.update(chunk)) },
      flush(done) { this.push(cipher.final()); done(null, cipher.getAuthTag()) },
    })
    const out = createWriteStream(`${file}.part`, { mode: 0o600 })
    out.write(Buffer.concat([MARK, salt, iv]))
    await pipeline(lines, createGzip(), seal, out)
    await rename(`${file}.part`, file)
  } catch (e) { await rm(`${file}.part`, { force: true }); throw e }
  finally { await db.query('ROLLBACK').catch(() => {}); db.release() }
  return { file, rows, bytes: (await stat(file)).size }
}

/** Opens a backup. Reads it all once first: a damaged or changed file is refused before anything is written. */
async function openBackup(file: string) {
  const { size } = await stat(file), head = Buffer.alloc(HEAD), tag = Buffer.alloc(TAG)
  if (size < HEAD + TAG) throw new Error('This isn’t a Wayline backup.')
  const f = await open(file)
  try { await f.read(head, 0, HEAD, 0); await f.read(tag, 0, TAG, size - TAG) } finally { await f.close() }
  if (!head.subarray(0, MARK.length).equals(MARK)) throw new Error('This isn’t a Wayline backup.')
  const key = keyFrom(head.subarray(MARK.length, MARK.length + 16))
  const decipher = () => createDecipheriv('aes-256-gcm', key, head.subarray(MARK.length + 16)).setAuthTag(tag)
  const body = () => createReadStream(file, { start: HEAD, end: size - TAG - 1 })
  await pipeline(body(), decipher(), new Writable({ write: (_c, _e, done) => done() }))
    .catch(() => { throw new Error('The backup is damaged, or BACKUP_KEY isn’t the one it was made with.') })
  return () => { const plain = createGunzip(); const reading = pipeline(body(), decipher(), plain); reading.catch(() => {}); return createInterface({ input: plain, crlfDelay: Infinity }) }
}

/** Fills an empty schema from a backup, then checks every table. Runs inside the caller's transaction, so it's all or nothing. */
async function restoreInto(db: pg.PoolClient | pg.Client, file: string, schema: string) {
  const lines = await openBackup(file)
  await db.query(`SET LOCAL search_path = ${quote(schema)}`)
  let header: Header | undefined, checks: { table: string; name: string; rule: string }[] = []
  for await (const line of lines()) {
    if (!header) {
      header = JSON.parse(line) as Header
      await db.query('CREATE TABLE migrations (name text PRIMARY KEY, ran_at timestamptz NOT NULL DEFAULT now())')
      const have = await readdir(MIGRATIONS)
      for (const m of header.migrations) {
        if (!have.includes(m)) throw new Error(`The backup needs a newer version of Wayline (${m}).`)
        await db.query(await readFile(path.join(MIGRATIONS, m), 'utf8'))
      }
      // Links between tables come off while rows go in, and are checked for every row when they go back.
      checks = (await db.query(`SELECT conrelid::regclass::text AS table, conname AS name, pg_get_constraintdef(oid) AS rule FROM pg_constraint WHERE contype = 'f' AND connamespace = $1::regnamespace`, [schema])).rows
      for (const c of checks) await db.query(`ALTER TABLE ${c.table} DROP CONSTRAINT ${quote(c.name)}`)
      for (const t of header.tables) await db.query(`ALTER TABLE ${quote(t.name)} DISABLE TRIGGER USER`)
      await db.query(`TRUNCATE ${header.tables.map((t) => quote(t.name)).join()}`)
      continue
    }
    const cut = line.indexOf('\t'), table = header.tables.find((t) => t.name === line.slice(0, cut))
    if (!table) throw new Error('The backup names a table it doesn’t have.')
    const columns = table.columns.map(quote).join()
    await db.query(`INSERT INTO ${quote(table.name)} (${columns}) OVERRIDING SYSTEM VALUE SELECT ${columns} FROM json_populate_recordset(NULL::${quote(table.name)}, $1::json)`, [line.slice(cut + 1)])
  }
  if (!header) throw new Error('The backup is empty.')
  for (const c of checks) await db.query(`ALTER TABLE ${c.table} ADD CONSTRAINT ${quote(c.name)} ${c.rule}`)
  for (const t of header.tables) await db.query(`ALTER TABLE ${quote(t.name)} ENABLE TRIGGER USER`)
  const { rows: counters } = await db.query(
    `SELECT c.relname AS table, a.attname AS column FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid WHERE c.relnamespace = $1::regnamespace AND a.attidentity <> ''`, [schema])
  for (const c of counters) await db.query(`SELECT setval(pg_get_serial_sequence($1, $2), coalesce(max(${quote(c.column)}), 0) + 1, false) FROM ${quote(c.table)}`, [quote(c.table), c.column])
  for (const t of header.tables) {
    const now = await measure(db as Db, schema, t.name)
    if (now.rows !== t.rows || now.sum !== t.sum) throw new Error(`The table ${t.name} came back different: ${now.rows} rows, and it had ${t.rows}.`)
  }
  return { made: header.made, tables: header.tables.length, rows: header.tables.reduce((n, t) => n + t.rows, 0) }
}

/** Restores a backup beside the real tables, checks it, and leaves nothing behind. */
export async function practise(file: string) {
  const db = await pool.connect(), schema = `practice_${randomBytes(4).toString('hex')}`
  try {
    await db.query('BEGIN')
    await db.query(`CREATE SCHEMA ${schema}`)
    return await restoreInto(db, file, schema)
  } finally { await db.query('ROLLBACK').catch(() => {}); db.release() }
}
/** The real thing. Only into a database with no tables, so it can never write over a hospital. */
export async function restore(file: string, databaseUrl: string) {
  const db = new pg.Client({ connectionString: databaseUrl, options: `-c timezone=${config.timeZone}` })
  await db.connect()
  try {
    await db.query('BEGIN')
    if ((await db.query(`SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' LIMIT 1`)).rowCount) throw new Error('That database already has tables. Restore into a new, empty one.')
    const done = await restoreInto(db, file, 'public')
    await db.query('COMMIT')
    return done
  } catch (e) { await db.query('ROLLBACK').catch(() => {}); throw e } finally { await db.end() }
}

const KEEP = 14
/** Backs up, practises the restore, and notes how it went. Older files beyond the last fourteen are removed. */
export async function backUpAndCheck(dir = config.backupDir) {
  const { rows: [{ id }] } = await pool.query(`INSERT INTO backups (file, problem) VALUES ('', 'Didn’t finish') RETURNING id`)
  const start = Date.now()
  try {
    const made = await backUp(dir)
    await pool.query('UPDATE backups SET file = $2, bytes = $3, rows = $4 WHERE id = $1', [id, path.basename(made.file), made.bytes, made.rows])
    const checked = await practise(made.file)
    await pool.query(`UPDATE backups SET problem = '', checked_at = now(), seconds = $2 WHERE id = $1`, [id, Math.ceil((Date.now() - start) / 1000)])
    for (const old of (await readdir(dir)).filter((f) => NAME.test(f)).sort().slice(0, -KEEP)) await rm(path.join(dir, old))
    return { ...made, ...checked }
  } catch (e) {
    await pool.query('UPDATE backups SET problem = $2 WHERE id = $1', [id, (e as Error).message.slice(0, 300)])
    throw e
  }
}
/** Whether tonight's backup is still to do. A server that was off at night does it when it's back. */
export const backupDue = async () => !!config.backupDir && !(await pool.query(
  `SELECT 1 FROM backups WHERE at > now() - interval '1 hour' OR (checked_at IS NOT NULL AND at >= current_date + CASE WHEN localtime >= '02:00' THEN interval '2 hours' ELSE interval '-22 hours' END) LIMIT 1`)).rowCount
