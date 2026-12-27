import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { NotoNastaliqUrdu_400Regular, NotoNastaliqUrdu_700Bold } from '@expo-google-fonts/noto-nastaliq-urdu'
import { loadAsync } from 'expo-font'
import { AppState, Vibration } from 'react-native'
import { io } from 'socket.io-client'
import { API_URL, ApiError, freshToken, keepLogin, request, type Person, type User, type Visit } from './api'
import { clearCopies, loadCopy, openWithoutConnection, saveCopy } from './copies'
import { getPushToken } from './push'
import { speech, t, type Language } from './language'
import { loadChoice, loadToken, saveChoice } from './storage'

export type Alert = { title: string; body: string }
/** A change made without a signal. All of these are safe to send twice, in case the first try did arrive. */
export type Waiting = { id: string; path: string; body: unknown; label: string; day: string }
export type Kept<T> = { data: T; at: number; old: boolean }
const DAY = 24 * 60 * 60_000
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
type Session = {
  ready: boolean; user: User | null; visit: Visit | null | undefined; online: boolean; alert: Alert | null; error: string
  dismissAlert: () => void
  signIn: (path: '/auth/login' | '/auth/register' | '/auth/demo', body: object) => Promise<void>
  signOut: () => Promise<void>
  refresh: () => Promise<void>
  call: <T>(path: string, body?: unknown, method?: string) => Promise<T>
  people: Person[]
  member: number | null // whose visit is on screen; null is the account's owner
  selectPerson: (id: number | null) => void
  change: (path: string, body: unknown) => Promise<void>
  language: Language
  setLanguage: (language: Language) => void
  large: boolean
  setLarge: (large: boolean) => void
  simple: boolean
  setSimple: (simple: boolean) => void
  updated: number | null // when the visit on screen came from the hospital
  /** Asks the hospital, or uses the last answer if there's no signal. */
  kept: <T>(name: string, path: string, goodFor?: number) => Promise<Kept<T>>
  waiting: Waiting[]
  /** Makes a change now, or as soon as there's a signal. */
  later: <T>(path: string, body: unknown, label: string) => Promise<T | 'waiting'>
  undoWaiting: (id: string) => void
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
  const [people, setPeople] = useState<Person[]>([])
  const [member, setMember] = useState<number | null>(null)
  const shown = useRef<number | null>(null) // read after waiting, so a slow answer never lands on another person's screen
  const pushToken = useRef<string | null>(null)
  const [language, showLanguage] = useState<Language>('en')
  const [large, showLarge] = useState(false)
  const [simple, showSimple] = useState(false)
  const [updated, setUpdated] = useState<number | null>(null)
  const [waiting, setWaiting] = useState<Waiting[]>([])
  const queue = useRef<Waiting[]>([]) // the same list, for reading between waits
  const sending = useRef(false)
  const keepQueue = useCallback((next: Waiting[]) => { queue.current = next; setWaiting(next); void saveCopy('waiting', JSON.stringify(next)).catch(() => {}) }, [])

  // The words live outside React, so set them first and then redraw.
  const applyLanguage = useCallback(async (next: Language) => {
    if (next === 'ur') {
      const [names] = await Promise.all([
        request<Record<string, string>>(null, '/names').catch(() => speech.names), // without a connection, names stay in English
        loadAsync({ NotoNastaliqUrdu_400Regular, NotoNastaliqUrdu_700Bold }).catch(() => {}), // the phone's own Urdu letters still work
      ])
      speech.names = names
    }
    speech.language = next
    showLanguage(next)
  }, [])
  const setLanguage = useCallback((next: Language) => { void saveChoice('language', next); void applyLanguage(next) }, [applyLanguage])
  const setLarge = useCallback((next: boolean) => { void saveChoice('large', String(next)); speech.scale = next ? 1.2 : 1; showLarge(next) }, [])
  const setSimple = useCallback((next: boolean) => { void saveChoice('simple', String(next)); showSimple(next) }, [])

  const clear = useCallback(async () => {
    await keepLogin(null)
    queue.current = []; setWaiting([]); setUpdated(null)
    await clearCopies().catch(() => {}) // the next person on this phone must not see them
    setToken(null); setUser(null); setVisit(undefined); setAlert(null); setError('')
    shown.current = null; setMember(null); setPeople([])
  }, [])

  const call = useCallback(async <T,>(path: string, body?: unknown, method?: string) => {
    try { return await request<T>(token, path, body, method) }
    catch (e) { if (e instanceof ApiError && e.status === 401) await clear(); throw e }
  }, [token, clear])

  const kept = useCallback(async <T,>(name: string, path: string, goodFor = DAY) => {
    try {
      const data = await call<T>(path), at = Date.now()
      void saveCopy(name, JSON.stringify({ data, at })).catch(() => {}) // a full phone only loses the copy
      return { data, at, old: false }
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 0) throw e
      const copy = JSON.parse(await loadCopy(name).catch(() => null) ?? 'null') as { data: T; at: number } | null
      if (!copy || Date.now() - copy.at > goodFor) throw e
      return { ...copy, old: true }
    }
  }, [call])

  const refresh = useCallback(async () => {
    const id = shown.current, name = `visit.${id ?? 'me'}`
    // Show the last known place at once. It gives way as soon as the hospital answers.
    void loadCopy(name).then((saved) => {
      const copy = JSON.parse(saved ?? 'null') as { data: Visit | null; at: number } | null
      if (!copy?.data || shown.current !== id || new Date(copy.at).toDateString() !== new Date().toDateString()) return
      setVisit((now) => { if (now !== undefined) return now; setUpdated(copy.at); return copy.data })
    }).catch(() => {})
    try {
      const [next, everyone] = await Promise.all([kept<Visit | null>(name, `/my/visit${id ? `?member=${id}` : ''}`), kept<Person[]>('people', '/my/people', 30 * DAY)])
      setPeople(everyone.data)
      if (next.old && new Date(next.at).toDateString() !== new Date().toDateString()) throw new ApiError(t('Can’t reach the hospital. Check your connection.'), 0) // yesterday's token means nothing today
      if (shown.current === id) { setVisit(next.data); setUpdated(next.at); setError('') }
    } catch (e) {
      if (id && shown.current === id && e instanceof ApiError && e.status === 404) { shown.current = null; setMember(null); return void refresh() } // removed on another phone
      if (shown.current === id) setError((e as Error).message)
    }
  }, [kept])

  /** Sends what was waiting, in order. Whatever the hospital refuses is dropped, and the patient is told. */
  const sendWaiting = useCallback(async () => {
    if (sending.current || !queue.current.length) return
    sending.current = true
    try {
      while (queue.current.length) {
        const next = queue.current[0]
        try {
          if (next.day !== today()) throw new Error(t('It was from another day.'))
          await call(next.path, next.body)
        } catch (e) {
          if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) return
          if (e instanceof ApiError && e.status === 401) return
          setAlert({ title: t('This couldn’t be done: {what}', { what: next.label }), body: (e as Error).message })
        }
        keepQueue(queue.current.filter((w) => w.id !== next.id))
      }
    } finally { sending.current = false }
    void refresh()
  }, [call, keepQueue, refresh])

  const later = useCallback(async <T,>(path: string, body: unknown, label: string) => {
    try { return await call<T>(path, body) }
    catch (e) {
      if (!(e instanceof ApiError) || e.status !== 0) throw e
      // The latest answer to the same question replaces an earlier one.
      keepQueue([...queue.current.filter((w) => w.path !== path), { id: `${Date.now()}`, path, body, label, day: today() }])
      return 'waiting' as const
    }
  }, [call, keepQueue])

  const selectPerson = useCallback((id: number | null) => {
    shown.current = id
    setMember(id); setVisit(undefined); setError('')
    void refresh()
  }, [refresh])

  // Stay signed in without a connection: only the server can end a session.
  useEffect(() => {
    openWithoutConnection()
    void (async () => {
      if (await loadChoice('simple').catch(() => null) === 'true') showSimple(true)
      if (await loadChoice('large').catch(() => null) === 'true') { speech.scale = 1.2; showLarge(true) }
      if (await loadChoice('language').catch(() => null) === 'ur') await applyLanguage('ur')
      const saved = await loadToken()
      if (saved) {
        queue.current = JSON.parse(await loadCopy('waiting').catch(() => null) ?? '[]')
        setWaiting(queue.current)
        setToken(saved)
        try { setUser(await request<User>(saved, '/auth/me')) }
        catch (e) {
          if (e instanceof ApiError && e.status === 401) { await keepLogin(null); setToken(null) }
          else setUser({ id: 0, name: '', email: '', role: 'patient' })
        }
      }
      setReady(true)
    })()
  }, [applyLanguage])

  // Alerts and texts are written by the server, so it needs to know the language too.
  useEffect(() => { if (ready && token && user) void request(token, '/my/settings', { language }, 'PUT').catch(() => {}) }, [ready, token, user, language])

  useEffect(() => {
    if (!token || !user) return
    void refresh()
    const socket = io(API_URL, { auth: (give) => { void freshToken(token).then((t) => give({ token: t })) }, transports: ['websocket'] })
    socket.on('ready', () => { setOnline(true); void refresh(); void sendWaiting() })
    socket.on('disconnect', () => setOnline(false))
    socket.on('connect_error', () => setOnline(false))
    socket.on('visit:changed', refresh)
    socket.on('notify', (a: Alert) => { setAlert(a); Vibration.vibrate(400) })
    const resumed = AppState.addEventListener('change', (state) => { if (state === 'active') { void refresh(); void sendWaiting() } })
    getPushToken().then(async (t) => {
      if (!t) return
      pushToken.current = t
      await request(token, '/my/push-token', { token: t })
    }).catch((e) => console.warn('Push alerts are off:', e.message))
    return () => { socket.off(); socket.close(); resumed.remove() }
  }, [token, user, refresh, sendWaiting])

  const value = useMemo<Session>(() => ({
    ready, user, visit, online, alert, error, call, refresh, people, member, selectPerson, language, setLanguage, large, setLarge, simple, setSimple, updated, kept, waiting, later,
    undoWaiting: (id) => keepQueue(queue.current.filter((w) => w.id !== id)),
    dismissAlert: () => setAlert(null),
    signIn: async (path, body) => {
      const res = await request<{ token: string; renew?: string; user: User }>(null, path, body)
      if (res.user.role !== 'patient') throw new Error(t('This app is for patients. Staff use the Wayline website.'))
      await clearCopies().catch(() => {})
      await keepLogin(res.token, res.renew)
      setToken(res.token); setUser(res.user)
    },
    signOut: async () => {
      if (pushToken.current) await request(token, '/my/push-token', { token: pushToken.current }, 'DELETE').catch(() => {})
      if (token) await request(token, '/auth/logout', {}).catch(() => {})
      await clear()
    },
    change: async (path, body) => {
      const id = shown.current
      const next = await call<Visit | null>(path, body)
      if (shown.current === id) { setVisit(next); setError('') }
      void refresh() // the other people's tokens may have changed too
    },
  }), [ready, user, visit, online, alert, error, call, refresh, people, member, selectPerson, token, clear, language, setLanguage, large, setLarge, simple, setSimple, updated, kept, waiting, later, keepQueue])
  return <Context value={value}>{children}</Context>
}
