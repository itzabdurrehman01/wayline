import { createServer } from 'node:http'
import { createApp } from './app.ts'
import { config } from './config.ts'
import { autopilotUser, startAutopilot } from './autopilot.ts'
import { addDemoBranch, stockDemoBranch } from './demo-branch.ts'
import { migrate, pool } from './db.ts'
import { closeSampleAccounts, firstAdmin } from './first-admin.ts'
import { seedHistory } from './history.ts'
import { startMonitors } from './monitor/demo.ts'
import { seedNotices } from './notices.ts'
import { upgradeDemo } from './demo-upgrade.ts'
import { startNight } from './night.ts'
import { startClock, startRealtime } from './realtime.ts'
import { seed } from './seed.ts'

if (config.demo) {
  // Each does nothing if its data is there. The site works without the history, so never stop for it.
  await migrate()
  await upgradeDemo() // before seeding, which looks for its own names
  await seed()
  await seedNotices()
  await pool.query(`UPDATE queues SET video = true WHERE prefix IN ('A', 'B', 'C') AND book_from IS NOT NULL`) // sample hospitals made before video visits
  await pool.query('UPDATE hospital SET ambulance_page = true, urdu_care = true')
  await addDemoBranch().then(stockDemoBranch).catch((e) => console.error('Second branch not added:', e.message))
  await seedHistory().catch((e) => console.error('Sample history not added:', e.message))
}
else await migrate()
await closeSampleAccounts()
if (config.adminEmail && await firstAdmin(config.adminEmail)) console.log('The address in ADMIN_EMAIL is now the administrator.')

const server = createServer(createApp())
const io = startRealtime(server)
const autopilot = config.demo ? await startAutopilot() : undefined
const monitors = config.demo ? startMonitors(await autopilotUser()) : undefined
const clock = startClock(), night = startNight()
server.listen(config.port, () => console.log(`API is running on http://localhost:${config.port}${config.demo ? ' with the sample hospital' : ''}`))

// Hosts send SIGTERM before replacing a container. Finish open requests first.
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, async () => {
  clearInterval(autopilot); clearInterval(clock); clearInterval(monitors); clearInterval(night)
  setTimeout(() => process.exit(1), 8000).unref()
  await io.close() // also closes the HTTP server
  await pool.end()
  process.exit(0)
})
