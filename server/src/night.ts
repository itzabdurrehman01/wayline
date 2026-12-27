// Work that needs nobody to press a button: a backup each night, and erasing records past their time.
import { backupDue, backUpAndCheck } from './backup.ts'
import { config } from './config.ts'
import { pool } from './db.ts'
import { eraseOld } from './privacy.ts'
import { report } from './problems.ts'

let busy = false
export async function nightWork() {
  if (busy) return
  busy = true
  try {
    // Before erasing, so each night starts from a good copy.
    if (await backupDue()) await backUpAndCheck()
    while (await eraseOld()) { /* five hundred at a time */ }
    await pool.query(`DELETE FROM problems WHERE last_at < now() - interval '90 days'`)
  } catch (e) { report('background', e, 'Night work') } finally { busy = false }
}
/** The demo holds only invented people, and its database sleeps when nobody is there. */
export const startNight = () => config.demo ? undefined : setInterval(nightWork, 10 * 60_000)
