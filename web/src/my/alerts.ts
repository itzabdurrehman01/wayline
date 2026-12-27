/** Alerts that arrive even when the page is closed. */
type Call = <T>(path: string, body?: unknown) => Promise<T>
export const canAlert = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const mine = async () => (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription() ?? null
const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

export const alertsOn = async () => canAlert() && Notification.permission === 'granted' && !!await mine().catch(() => null)
export async function turnOn(call: Call): Promise<'on' | 'blocked'> {
  if (await Notification.requestPermission() !== 'granted') return 'blocked'
  await navigator.serviceWorker.register('/alerts.js')
  const worker = await navigator.serviceWorker.ready, { key } = await call<{ key: string }>('/my/alerts')
  const found = await worker.pushManager.getSubscription() ?? await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) })
  await call('/my/alerts', found.toJSON())
  return 'on'
}
/** Also when logging out, so the next person at this computer doesn't see them. */
export async function turnOff(call?: Call) {
  const found = canAlert() ? await mine().catch(() => null) : null
  if (!found) return
  await call?.('/my/alerts/off', { endpoint: found.endpoint }).catch(() => {})
  await found.unsubscribe().catch(() => {})
}
