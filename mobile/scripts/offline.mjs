// Tells the service worker which files each screen needs. Runs after `expo export`.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

const files = readdirSync('dist/_expo/static', { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && /\.(js|css)$/.test(f.name))
  .map((f) => `${f.parentPath}/${f.name}`.replaceAll('\\', '/').replace(/^dist/, '/app'))
const worker = readFileSync('dist/sw.js', 'utf8')
const filled = worker.replace('const SCREENS = []', `const SCREENS = ${JSON.stringify(files)}`)
if (!files.length || filled === worker) throw new Error('Could not list the app’s screens for offline use.')
writeFileSync('dist/sw.js', filled)
console.log(`Offline: ${files.length} files`)
