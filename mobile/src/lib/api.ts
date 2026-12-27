import { APP, loadRenewal, loadToken, saveRenewal, saveToken } from './storage'
import Constants from 'expo-constants'
import { Platform } from 'react-native'
import { t } from './language'

// In development the API runs on the computer that serves the app, so a phone
// on the same Wi-Fi reaches it at that computer's address.
const host = Constants.expoConfig?.hostUri?.split(':')[0] ?? 'localhost'
// The published web version is hosted by the API itself.
const fallback = Platform.OS === 'web' && !__DEV__ ? globalThis.location?.origin : `http://${host}:4000`
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? fallback

export type User = { id: number; name: string; email: string; role: string; clerk?: boolean }
export type Wait = { low: number; high: number }
export type Stop = { queueId: number; queue: string; department: string; location: string; color: string }
export type Arrival = { arrived: boolean; lateMinutes: number; opens: string | null; closes: string | null }
export type Step = Stop & {
  arrival: Arrival | null
  id: number; token: string; status: 'waiting' | 'called' | 'serving' | 'skipped' | 'done' | 'no_show' | 'cancelled'
  advice: string | null; checkedIn: boolean; queueStatus: string; room: string | null; ahead: number | null; wait: Wait | null
  emergency: boolean // the sickest go first, so there's no place in line to show
  byVideo: boolean
  slot: string | null; early: boolean // booked for this time, and whether it's still to come
}
export type Visit = { id: number; code: string; rating: number | null; steps: Step[]; active: Step | null; planned: Stop[] }
export type Department = {
  id: number; name: string; location: string; color: string; selfJoin: boolean; branchId: number
  queues: { id: number; name: string; detail: string; status: string; full: boolean; waiting: number; wait: Wait; hours: 'open' | 'off' | 'finished'; arrival: Arrival | null; nextSlot: Slot | null; video: boolean }[]
}
export type Slot = { day: string; time: string; today: boolean }
export type FreeDay = { day: string; times: string[] }
export type Appointment = Stop & { id: number; day: string; time: string; today: boolean; lateMinutes: number; lapsed: boolean; calendar: string; byVideo: boolean }
export type PastVisit = { id: number; day: string; person: string | null; steps: { department: string; queue: string; color: string; status: string; advice: string | null }[] }
/** Someone this account looks after. The account's owner has no id. */
export type Person = { id: number | null; name: string; token: string | null }
export type HospitalInfo = { name: string; address: string; phone: string; emergency: string; notice: string; urdu: boolean; ambulancePage: boolean; branches: { id: number; name: string; address: string }[] }

export type HealthNote = { id: number; kind: 'allergy' | 'condition' | 'medicine'; name: string; detail: string; mine: boolean }
export type Health = {
  patient: { id: number; number: string; name: string; born: string | null; age: number | null; sex: string | null; bloodGroup: string | null }
  notes: HealthNote[]
  vitals: { id: number; day: string; temperature: number | null; systolic: number | null; diastolic: number | null; pulse: number | null; oxygen: number | null; weight: number | null }[]
  diagnoses: { id: number; day: string; queue: string; diagnosis: string }[]
  prescriptions: { id: number; day: string; today: boolean; medicine: string; dose: string; howOften: string; days: number | null; note: string; status: 'ordered' | 'given' | 'not_given'; handledNote: string }[]
  orders: { id: number; day: string; today: boolean; name: string; results: { name: string; value: string; unit: string; usual: string; outside: boolean }[] | null; note: string; corrected: boolean }[]
  opened: { name: string; at: string; times: number }[]
  stays: { id: number; from: string; to: string; diagnosis: string; treatment: string; medicines: string; advice: string; doctor: string }[]
}
export type Scan = { id: number; name: string; at: string; status: 'ordered' | 'done'; findings: string; conclusion: string; doneAt: string | null; corrected: boolean; reportedBy: string | null; images: number[]; sample: boolean }
/** A letter that sends this person to another hospital. */
export type Referral = { id: number; at: string; hospital: string; department: string; urgency: 'now' | 'week' | 'routine'; reason: string; openUntil: string; reply: string | null; repliedBy: string | null; stopped: boolean; expired: boolean; doctor: string }
/** Staying on a ward now, or waiting for a bed. */
export type Stay = { status: 'waiting' | 'in'; ward: string; location: string; bed: string | null; visitFrom: string; visitTo: string; visitors: number }

export type Bill = {
  id: number; day: string; stillHere: boolean; payer: string | null; payerPercent: number | null; total: number; discount: number; unpriced: number; payerShare: number; paid: number; due: number
  charges: { id: number; name: string; quantity: number; unitPrice: number | null }[]
  payments: { id: number; kind: 'payment' | 'refund'; method: 'cash' | 'card' | 'online'; amount: number; at: string }[]
}
const SYMBOLS: Record<string, string> = { USD: '$', EUR: '€', GBP: '£', PKR: 'Rs. ', INR: '₹', BDT: '৳', CAD: '$', AUD: '$' }
/** Written out by hand because phones differ in the currencies they can format. */
export const moneyText = (cents: number, currency: string) =>
  // Rupees are written without ".00", as on every price in Pakistan.
  `${cents < 0 ? '−' : ''}${SYMBOLS[currency] ?? `${currency} `}${Math.floor(Math.abs(cents) / 100).toString().replace(/\B(?=(\d{3})+$)/g, ',')}${currency === 'PKR' && cents % 100 === 0 ? '' : `.${String(Math.abs(cents) % 100).padStart(2, '0')}`}`

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

// The newest token. Screens may still hold the one before it.
const login = { token: null as string | null }
export async function keepLogin(token: string | null, renewal?: string) {
  login.token = token
  await saveToken(token)
  if (!token || renewal) await saveRenewal(token ? renewal! : null)
}
let asking: Promise<string | null> | null = null
/** The next token, or null when the login is over. Throws without a signal, which ends nothing. */
const renew = (old: string) => asking ??= (async () => {
  const now = await loadToken()
  if (now && now !== old) return login.token = now // another tab has just done it
  try {
    const next = await request<{ token: string; renew?: string }>(null, '/auth/renew', { who: 'patient', renew: await loadRenewal() ?? undefined })
    await keepLogin(next.token, next.renew)
    return next.token
  } catch (e) { if (e instanceof ApiError && e.status === 401) return null; throw e }
})().finally(() => { asking = null })
/** A token with some life left, for a live connection that can't simply ask again. */
export async function freshToken(held: string) {
  const token = login.token ?? held
  let old = true
  try { old = (JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp: number }).exp * 1000 < Date.now() + 60_000 } catch { /* renew it */ }
  return old ? await renew(token).catch(() => token) ?? token : token
}

export async function request<T>(held: string | null, path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const token = held && (login.token ?? held)
  try { return await ask<T>(token, path, body, method) }
  catch (e) {
    if (!token || !(e instanceof ApiError) || e.status !== 401) throw e
    const next = await renew(token)
    if (!next) throw e
    return ask<T>(next, path, body, method)
  }
}
async function ask<T>(token: string | null, path: string, body: unknown, method: string): Promise<T> {
  // A weak signal can leave a request hanging for minutes.
  const slow = new AbortController(), timer = setTimeout(() => slow.abort(), 15_000)
  const res = await fetch(`${API_URL}/api${path}`, {
    method, signal: slow.signal,
    headers: { 'content-type': 'application/json', ...APP, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => { clearTimeout(timer); throw new ApiError(t('Can’t reach the hospital. Check your connection.'), 0) })
  const data = await res.json().catch(() => null)
  clearTimeout(timer)
  if (slow.signal.aborted) throw new ApiError(t('Can’t reach the hospital. Check your connection.'), 0)
  if (!res.ok) throw new ApiError(t(data?.error ?? 'Something went wrong. Try again.'), res.status)
  return data
}

/** A picture, which only the patient's own login may fetch. */
export async function picture(path: string): Promise<Blob> {
  const load = async () => fetch(`${API_URL}/api${path}`, { headers: { ...APP, authorization: `Bearer ${await freshToken(login.token ?? '')}` } })
  const res = await load().catch(() => null)
  if (!res?.ok) throw new ApiError(t('The picture didn’t load. Try again later.'), res?.status ?? 0)
  return res.blob()
}

/** What to tell patients about the doctor, or null for a lab or pharmacy. */
export function arrivalText(a: Arrival | null): string | null {
  if (!a) return null
  if (a.arrived) return t('The doctor is here')
  if (a.lateMinutes) return t('The doctor is running about {n} min late', { n: a.lateMinutes })
  return a.opens ? t('The doctor isn’t here yet. Hours today: {a} to {b}', { a: a.opens, b: a.closes! }) : t('The doctor isn’t here yet')
}

export const waitText = ({ low, high }: Wait) => low < 5 ? t('Up to {n} min', { n: high }) : low >= high ? t('About {n} min', { n: high }) : t('About {a} to {b} min', { a: low, b: high })
