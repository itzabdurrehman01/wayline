import { createServer } from 'node:http'
import { createApp } from './app.ts'
import { config } from './config.ts'
import { migrate, pool } from './db.ts'
import { startRealtime } from './realtime.ts'
import { seed } from './seed.ts'

if (config.demo) await seed() // does nothing if there is already data
else await migrate()

const server = createServer(createApp())
const io = startRealtime(server)
server.listen(config.port, () => console.log(`API is running on http://localhost:${config.port}${config.demo ? ' in public demo mode' : ''}`))

// Hosts send SIGTERM before replacing a container. Finish open requests first.
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, async () => {
  setTimeout(() => process.exit(1), 8000).unref()
  await io.close() // also closes the HTTP server
  await pool.end()
  process.exit(0)
})
