// The patient's login, whose pages are on screen, and the live connection behind them.
import { freshToken, keep, logOut, send, tokenOf } from '../login.ts'
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { io } from 'socket.io-client'
import { alertsOn, turnOff } from './alerts.ts'
import { speech, t, type Language } from '../../../mobile/src/lib/language.ts'

export type Me = { id: number; name: string; email: string; role: string; phone: string | null; clerk?: boolean }
export type Wait = { low: number; high: number }
export type Stop = { queueId: number; queue: string; department: string; location: string; color: string }
export type Arrival = { arrived: boolean; lateMinutes: number; opens: string | null; closes: string | null }
export type Step = Stop & {
  arrival: Arrival | null; id: number; token: string; status: 'waiting' | 'called' | 'serving' | 'skipped' | 'done' | 'no_show' | 'cancelled'
  advice: string | null; checkedIn: boolean; queueStatus: string; room: string | null; ahead: number | null; wait: Wait | null; emergency: boolean; slot: string | null; early: boolean; byVideo: boolean
}
export type Visit = { id: number; code: string; rating: number | null; steps: Step[]; active: Step | null; planned: Stop[] }
/** Someone this account looks after. The account's owner has no id. */
export type Person = { id: number | null; name: string; token: string | null }
export type Appointment = Stop & { id: number; day: string; time: string; today: boolean; lateMinutes: number; lapsed: boolean; calendar: string; byVideo: boolean; wantsEarlier: boolean; earlier: { day: string; time: string } | null }
export type HealthNote = { id: number; kind: 'allergy' | 'condition' | 'medicine'; name: string; detail: string; mine: boolean }
export type TestLine = { name: string; value: string; unit: string; usual: string; outside: boolean }
export type Health = {
  patient: { id: number; number: string; name: string; born: string | null; age: number | null; sex: string | null; bloodGroup: string | null }
  notes: HealthNote[]
  vitals: { id: number; day: string; temperature: number | null; systolic: number | null; diastolic: number | null; pulse: number | null; oxygen: number | null; weight: number | null }[]
  diagnoses: { id: number; day: string; queue: string; diagnosis: string }[]
  prescriptions: { id: number; day: string; today: boolean; medicine: string; dose: string; howOften: string; days: number | null; note: string; status: 'ordered' | 'given' | 'not_given'; handledNote: string }[]
  orders: { id: number; day: string; today: boolean; name: string; results: TestLine[] | null; note: string; corrected: boolean }[]
  opened: { name: string; at: string; times: number }[]
  stays: { id: number; from: string; to: string; diagnosis: string; treatment: string; medicines: string; advice: string; doctor: string }[]
}
export type Stay = { status: 'waiting' | 'in'; ward: string; location: string; bed: string | null; visitFrom: string; visitTo: string; visitors: number }
export type Bill = {
  id: number; day: string; stillHere: boolean; payer: string | null; payerPercent: number | null; total: number; discount: number; unpriced: number; payerShare: number; paid: number; due: number
  charges: { id: number; name: string; quantity: number; unitPrice: number | null }[]
  payments: { id: number; kind: 'payment' | 'refund'; method: 'cash' | 'card' | 'online'; amount: number; at: string }[]
}
export type Repeat = { id: number; prescriptionId: number; medicine: string; dose: string; howOften: string; note: string; at: string; status: 'asked' | 'approved' | 'refused' | 'collected' | 'expired'; decidedAt: string | null; decidedBy: string | null; reply: string; queue: string }

export type Payments = 'pretend' | 'sandbox' | 'live' | null
const KEY = 'wayline.patient-token' // the phone app at /app/ uses the same login
/** Shared with the phone app at /app/, so a choice made in one holds in the other. */
const choice = (name: string) => localStorage.getItem(`wayline.app.${name}`)
const choose = (name: string, value: string) => localStorage.setItem(`wayline.app.${name}`, value)
export const patientToken = () => tokenOf('patient')

export class ApiError extends Error { constructor(message: string, readonly status: number) { super(message) } }
type Alert = { title: string; body: string; about?: string }
type Session = {
  me: Me; demo: boolean; payments: Payments; guest: boolean; online: boolean; error: string
  visit: Visit | null | undefined; people: Person[]; member: number | null; person: string
  select: (id: number | null) => void
  call: <T>(path: string, body?: unknown, method?: string) => Promise<T>
  setVisit: (v: Visit | null) => void
  refresh: () => Promise<void>
  tick: number // grows whenever the hospital says something about this patient changed
  alert: Alert | null; dismiss: () => void
  language: Language; setLanguage: (l: Language) => void
  large: boolean; setLarge: (on: boolean) => void
  leave: () => void
}
const Context = createContext<Session | null>(null)
export const useSession = () => use(Context)!

export function SessionProvider({ onOut, children }: { onOut: () => void; children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
  const [demo, setDemo] = useState(false), [payments, setPayments] = useState<Payments>(null)
  const [visit, setVisit] = useState<Visit | null>()
  const [people, setPeople] = useState<Person[]>([])
  const [member, setMember] = useState<number | null>(null)
  const shown = useRef<number | null>(null) // read after waiting, so a slow answer never lands on another person's page
  const [online, setOnline] = useState(true)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [alert, setAlert] = useState<Alert | null>(null)
  const [language, showLanguage] = useState<Language>('en')
  const [large, showLarge] = useState(choice('large') === 'true')

  const out = useCallback(() => { keep('patient', null); onOut() }, [onOut]), leave = useCallback(() => { void turnOff(); logOut('patient'); onOut() }, [onOut])
  const call = useCallback(async <T,>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> => {
    const lost = () => new ApiError(t('Can’t reach the hospital. Check your connection.'), 0)
    const res = await send('patient', path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).catch(() => { throw lost() })
    const data = await res.json().catch(() => null)
    if (res.status === 401) out()
    if (!res.ok) throw data?.error ? new ApiError(t(data.error), res.status) : lost()
    return data
  }, [out])

  // The words live outside React, so set them first and then redraw.
  const applyLanguage = useCallback(async (next: Language) => {
    if (next === 'ur') speech.names = await call<Record<string, string>>('/names').catch(() => ({}))
    speech.language = next
    showLanguage(next)
  }, [call])

  const refresh = useCallback(async () => {
    const id = shown.current
    try {
      const [next, everyone] = await Promise.all([call<Visit | null>(`/my/visit${id ? `?member=${id}` : ''}`), call<Person[]>('/my/people')])
      setPeople(everyone)
      if (shown.current === id) { setVisit(next); setError('') }
    } catch (e) {
      if (id && shown.current === id && (e as ApiError).status === 404) { shown.current = null; setMember(null); return void refresh() } // removed in another window
      if (shown.current === id) setError((e as Error).message)
    }
  }, [call])
  const select = useCallback((id: number | null) => { shown.current = id; setMember(id); setVisit(undefined); setError(''); void refresh() }, [refresh])

  useEffect(() => {
    void (async () => {
      if (choice('language') === 'ur') await applyLanguage('ur')
      const config = await call<{ demo: boolean; payments: Payments }>('/config').catch(() => null)
      setDemo(!!config?.demo); setPayments(config?.payments ?? null)
      try {
        const user = await call<Me>('/auth/me')
        if (user.role !== 'patient') return out()
        setMe(user)
      } catch (e) { setError((e as Error).message) }
    })()
  }, [call, applyLanguage, out])
  // Alerts and texts are written by the server, so it needs to know the language too.
  useEffect(() => { if (me) void call('/my/settings', { language }, 'PUT').catch(() => {}) }, [me, language, call])
  useEffect(() => { document.documentElement.style.fontSize = large ? '118%' : ''; return () => { document.documentElement.style.fontSize = '' } }, [large])

  useEffect(() => {
    if (!me) return
    const again = () => { void refresh(); setTick((n) => n + 1) }
    void refresh()
    const socket = io({ auth: (give) => { void freshToken('patient').then((token) => give({ token })) }, forceNew: true })
    let first = true
    socket.on('ready', () => { setOnline(true); if (!first) again(); first = false })
    socket.on('disconnect', () => setOnline(false))
    socket.on('connect_error', () => setOnline(false))
    socket.on('visit:changed', again)
    socket.on('notify', (a: Alert) => {
      setAlert(a)
      // Only what the patient turned on in Settings, and only when they can't see this page.
      if (document.hidden && 'Notification' in window && Notification.permission === 'granted') void alertsOn().then((on) => { if (!on) try { new Notification(a.title, { body: a.body }) } catch { /* some phones allow these only from an installed app */ } })
    })
    return () => { socket.off(); socket.close() }
  }, [me, refresh])

  const value = useMemo<Session | null>(() => me && ({
    me, demo, payments, guest: !!me.clerk, online, error, visit, people, member, person: people.find((p) => p.id === member)?.name ?? me.name, select, call, refresh, tick, alert, dismiss: () => setAlert(null),
    setVisit: (v) => { setVisit(v); void refresh() },
    language, setLanguage: (l) => { choose('language', l); void applyLanguage(l) }, large, setLarge: (on) => { choose('large', String(on)); showLarge(on) }, leave,
  }), [me, demo, payments, online, error, visit, people, member, select, call, refresh, tick, alert, language, applyLanguage, large, leave])
  if (!value) return <main className="center"><p role="status">{error ? <span className="error">{error}</span> : t('Loading…')}</p>{error && <p><button onClick={() => location.reload()}>{t('Try again')}</button></p>}</main>
  return <Context value={value}>{children}</Context>
}

/** Loads a page's data and keeps it fresh. `person` adds whose data it is. */
export function useMine<T>(path: string, { person = true } = {}) {
  const { call, tick, member } = useSession()
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const latest = useRef(0)
  const full = person && member ? `${path}?member=${member}` : path
  const load = useCallback(async () => {
    const mine = ++latest.current
    try { const next = await call<T>(full); if (mine === latest.current) { setData(next); setError('') } } catch (e) { if (mine === latest.current) setError((e as Error).message) }
  }, [call, full])
  useEffect(() => { void load() }, [load, tick])
  return { data, setData, error, load }
}

/** Runs one change at a time and keeps what went wrong. Returns whether it worked. */
export function useWork() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await work(); return true } catch (e) { setError((e as Error).message); return false } finally { setBusy(false) }
  }
  return { busy, error, run, setError }
}

const SYMBOLS: Record<string, string> = { USD: '$', EUR: '€', GBP: '£', PKR: 'Rs. ', INR: '₹', BDT: '৳', CAD: '$', AUD: '$' }
/** Rupees are written without ".00", as on every price in Pakistan. The marks keep the number whole in Urdu. */
export function useMoney() {
  const { call } = useSession()
  const [code, setCode] = useState('PKR')
  useEffect(() => { call<{ currency: string }>('/currency').then((c) => setCode(c.currency)).catch(() => {}) }, [call])
  return (cents: number) => `\u2066${cents < 0 ? '−' : ''}${SYMBOLS[code] ?? `${code} `}${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: code === 'PKR' && cents % 100 === 0 ? 0 : 2 })}\u2069`
}
/** Keeps numbers, ranges and phone numbers in reading order inside Urdu text. */
export const ltr = (text: string | number) => `\u2066${text}\u2069`
