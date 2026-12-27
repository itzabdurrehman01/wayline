// npm run backup                       makes one now and practises restoring it
// npm run restore -- <file> <database>  fills a new, empty database
import { backUpAndCheck, practise, restore } from './backup.ts'
import { config } from './config.ts'
import { pool } from './db.ts'

const [what, file, database] = process.argv.slice(2)
try {
  if (what === 'backup') {
    const b = await backUpAndCheck(config.backupDir || 'backups')
    console.log(`Saved ${b.rows} rows from ${b.tables} tables in ${b.file} (${(b.bytes / 1e6).toFixed(1)} MB). A practice restore matched every table.`)
  } else if (what === 'check' && file) {
    const b = await practise(file)
    console.log(`This backup from ${b.made} can be restored: ${b.rows} rows in ${b.tables} tables, all matching.`)
  } else if (what === 'restore' && file && database) {
    const b = await restore(file, database)
    console.log(`Restored ${b.rows} rows in ${b.tables} tables, as they were at ${b.made}.`)
  } else throw new Error('Use: backup, check <file>, or restore <file> <address of an empty database>.')
} catch (e) { console.error((e as Error).message); process.exitCode = 1 }
await pool.end()
