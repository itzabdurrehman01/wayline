import { createServer } from 'node:http'
import { createApp } from './app.ts'
import { config } from './config.ts'
import { startAutopilot } from './autopilot.ts'
import { migrate, pool } from './db.ts'
import { seedHistory } from './history.ts'
import { startClock, startRealtime } from './realtime.ts'
import { seed } from './seed.ts'

if (config.demo) {
  // Each does nothing if its data is there. The site works without the history, so never stop for it.
  await seed()
  await seedHistory().catch((e) => console.error('Sample history not added:', e.message))
}
else await migrate()

const server = createServer(createApp())
const io = startRealtime(server)
const autopilot = config.demo ? await startAutopilot() : undefined
const clock = startClock()
server.listen(config.port, () => console.log(`API is running on http://localhost:${config.port}${config.demo ? ' in public demo mode' : ''}`))

// Hosts send SIGTERM before replacing a container. Finish open requests first.
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, async () => {
  clearInterval(autopilot); clearInterval(clock)
  setTimeout(() => process.exit(1), 8000).unref()
  await io.close() // also closes the HTTP server
  await pool.end()
  process.exit(0)
})
