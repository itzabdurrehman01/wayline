// Both logins on this website: staff, and the patient pages. A token lasts minutes. The cookie that renews it can't be read here.
export type Who = 'staff' | 'patient'
const KEYS = { staff: 'wayline.token', patient: 'wayline.patient-token' }
export const tokenOf = (who: Who) => localStorage.getItem(KEYS[who])
export const keep = (who: Who, token: string | null) => token ? localStorage.setItem(KEYS[who], token) : localStorage.removeItem(KEYS[who])

const asking: Partial<Record<Who, Promise<string | null>>> = {}
/** The next token, or null when the login is over. Throws without a connection, which ends nothing. */
export const renew = (who: Who, old: string | null): Promise<string | null> => asking[who] ??= (async () => {
  const now = tokenOf(who)
  if (now !== old) return now // another tab has just done it
  const res = await fetch('/api/auth/renew', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ who }) })
  if (res.status === 401) return null
  if (!res.ok) throw new Error('Can’t renew the login right now.')
  const { token } = await res.json() as { token: string }
  keep(who, token)
  return token
})().finally(() => { delete asking[who] })

const ending = (token: string) => { try { return (JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp: number }).exp * 1000 < Date.now() + 60_000 } catch { return true } }
/** A token with some life left, for connections that can't simply ask again. */
export async function freshToken(who: Who) {
  const token = tokenOf(who)
  return token && ending(token) ? renew(who, token).catch(() => token) : token
}
/** Sends a request as this person, renewing their login once if it has run out. */
export async function send(who: Who, path: string, init: RequestInit = {}) {
  const go = (token: string | null) => fetch(`/api${path}`, { ...init, headers: { ...init.headers, ...(token && { authorization: `Bearer ${token}` }) } })
  const token = tokenOf(who), res = await go(token)
  if (res.status !== 401 || !token) return res
  const next = await renew(who, token)
  return next ? go(next) : res
}
/** Ends this device's login on the server too. Without a connection, it still ends here. */
export function logOut(who: Who) {
  void send(who, '/auth/logout', { method: 'POST', keepalive: true }).catch(() => {})
  keep(who, null)
}
