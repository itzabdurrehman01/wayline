import { Platform } from 'react-native'
import { API_URL } from './api'

let sent = 0
/** Tells the hospital's system page about a failure on this phone. The server takes out anything that may name someone. */
export function reportProblem(error: unknown, page: string) {
  if (sent++ >= 3) return // a failure that repeats needs saying only once
  const message = error instanceof Error ? error.message : String(error)
  void fetch(`${API_URL}/api/problems`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: `${message || 'Unknown'}`.slice(0, 1000), page: `${Platform.OS} app ${page}`.slice(0, 200), from: 'phone' }) }).catch(() => {})
}
type Handler = (error: unknown, fatal?: boolean) => void
/** Failures outside a screen, such as in a timer. */
export function watchProblems() {
  const utils = (globalThis as { ErrorUtils?: { getGlobalHandler: () => Handler; setGlobalHandler: (h: Handler) => void } }).ErrorUtils
  if (!utils) return
  const before = utils.getGlobalHandler()
  utils.setGlobalHandler((error, fatal) => { reportProblem(error, 'background'); before(error, fatal) })
}
