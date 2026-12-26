import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AppState, Vibration } from 'react-native'
import { io } from 'socket.io-client'
import { API_URL, ApiError, request, type User, type Visit } from './api'
import { getPushToken } from './push'
import { loadToken, saveToken } from './storage'

export type Alert = { title: string; body: string }
type Session = {
  ready: boolean; user: User | null; visit: Visit | null | undefined; online: boolean; alert: Alert | null; error: string
  dismissAlert: () => void
  signIn: (path: '/auth/login' | '/auth/register' | '/auth/demo', body: object) => Promise<void>
  signOut: () => Promise<void>
  refresh: () => Promise<void>
  call: <T>(path: string, body?: unknown) => Promise<T>
  change: (path: string, body: unknown) => Promise<void>
}
const Context = createContext<Session | null>(null)
export const useSession = () => {
  const session = use(Context)
  if (!session) throw new Error('useSession needs SessionProvider')
  return session
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [visit, setVisit] = useState<Visit | null>()
  const [online, setOnline] = useState(true)
  const [alert, setAlert] = useState<Alert | null>(null)
  const [error, setError] = useState('')
  const pushToken = useRef<string | null>(null)

  const clear = useCallback(async () => {
    await saveToken(null)
    setToken(null); setUser(null); setVisit(undefined); setAlert(null); setError('')
  }, [])

  const call = useCallback(async <T,>(path: string, body?: unknown) => {
    try { return await request<T>(token, path, body) }
    catch (e) { if (e instanceof ApiError && e.status === 401) await clear(); throw e }
  }, [token, clear])

  const refresh = useCallback(async () => {
    try { setVisit(await call<Visit | null>('/my/visit')); setError('') } catch (e) { setError((e as Error).message) }
  }, [call])

  // Stay signed in without a connection: only the server can end a session.
  useEffect(() => {
    void (async () => {
      const saved = await loadToken()
      if (saved) {
        setToken(saved)
        try { setUser(await request<User>(saved, '/auth/me')) }
        catch (e) {
          if (e instanceof ApiError && e.status === 401) { await saveToken(null); setToken(null) }
          else setUser({ id: 0, name: '', email: '', role: 'patient' })
        }
      }
      setReady(true)
    })()
  }, [])

  useEffect(() => {
    if (!token || !user) return
    void refresh()
    const socket = io(API_URL, { auth: { token }, transports: ['websocket'] })
    socket.on('ready', () => { setOnline(true); void refresh() })
    socket.on('disconnect', () => setOnline(false))
    socket.on('connect_error', () => setOnline(false))
    socket.on('visit:changed', refresh)
    socket.on('notify', (a: Alert) => { setAlert(a); Vibration.vibrate(400) })
    const resumed = AppState.addEventListener('change', (state) => { if (state === 'active') void refresh() })
    getPushToken().then(async (t) => {
      if (!t) return
      pushToken.current = t
      await request(token, '/my/push-token', { token: t })
    }).catch((e) => console.warn('Push alerts are off:', e.message))
    return () => { socket.off(); socket.close(); resumed.remove() }
  }, [token, user, refresh])

  const value = useMemo<Session>(() => ({
    ready, user, visit, online, alert, error, call, refresh,
    dismissAlert: () => setAlert(null),
    signIn: async (path, body) => {
      const res = await request<{ token: string; user: User }>(null, path, body)
      if (res.user.role !== 'patient') throw new Error('This app is for patients. Staff use the Wayline website.')
      await saveToken(res.token)
      setToken(res.token); setUser(res.user)
    },
    signOut: async () => {
      if (pushToken.current) await request(token, '/my/push-token', { token: pushToken.current }, 'DELETE').catch(() => {})
      await clear()
    },
    change: async (path, body) => { setVisit(await call<Visit | null>(path, body)); setError('') },
  }), [ready, user, visit, online, alert, error, call, refresh, token, clear])
  return <Context value={value}>{children}</Context>
}
