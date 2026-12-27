import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

const server = path.resolve(import.meta.dirname, '../server')
/** Runs the server's own script, which refuses any database that isn't on this computer. */
export async function logins(what: 'open' | 'patient' | 'close'): Promise<{ email?: string; password: string }> {
  const { stdout } = await promisify(execFile)(process.execPath, ['scripts/test-logins.ts', what], { cwd: server })
  return JSON.parse(stdout.trim().split('\n').at(-1) || '{}')
}
