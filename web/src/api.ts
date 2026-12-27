import { keepWritten } from './say/own.ts'
import { keep, send, tokenOf } from './login.ts'
import { useCallback, useEffect, useState } from 'react'
import { io } from 'socket.io-client'

export type User = { id: number; name: string; role: 'patient' | 'reception' | 'nurse' | 'cashier' | 'staff' | 'support' | 'admin'; can: Permission[]; mustSetUp: boolean; portal: 'patient' | 'reception' | 'nurse' | 'doctor' | 'emergency' | 'lab' | 'imaging' | 'pharmacy' | 'cashier' | 'support' | 'admin'; email: string; phone: string | null }
export type Permission = 'refund' | 'discount' | 'stock' | 'rota' | 'insights' | 'money'
export type QueueRef = { id: number; name: string; prefix: string; departmentId: number; department: string; color: string; branchId: number }
export type Ticket = {
  id: number; token: string; status: 'waiting' | 'called' | 'serving' | 'skipped'; counterId: number | null
  priority: boolean; priorityReason: string | null; checkedIn: boolean; joinedAt: string; startedAt: string | null
  patientName: string; fileId: number | null; phone: string | null; route: number[]; code: string; slot: string | null; level: number | null; byVideo: boolean
}
export type Kind = 'clinic' | 'lab' | 'pharmacy' | 'imaging'
export type Arrival = { arrived: boolean; lateMinutes: number; opens: string | null; closes: string | null }
export type Appointment = { id: number; day: string; time: string; lateMinutes: number; lapsed: boolean; today: boolean; byVideo: boolean; patientName: string; phone: string | null }
export type Board = {
  kind: Kind; emergency: boolean; bookable: boolean; appointments: Appointment[]; moveTo: { id: number; name: string; waiting: number }[]
  arrival: Arrival | null
  id: number; name: string; detail: string; status: 'open' | 'paused' | 'closed'; dailyLimit: number
  department: string; location: string; color: string; counters: { id: number; name: string }[]; tickets: Ticket[]
  today: { served: number; noShows: number; averageWait: number | null }
}
export type Found = { kind: 'ticket' | 'appointment'; id: number; queueId: number; name: string; phone: string | null; status: string; label: string; day: string | null; queue: string; color: string }
export type Department = {
  id: number; name: string; location: string; color: string; selfJoin: boolean; kind: Kind; emergency: boolean; branchId: number
  queues: {
    id: number; name: string; detail: string; status: string; waiting: number; full: boolean; hours: 'open' | 'off' | 'finished'
    wait: { low: number; high: number }; arrival: Arrival | null; video: boolean; nextSlot: { day: string; time: string; today: boolean } | null
  }[]
}
export type Display = {
  id: number; name: string; location: string; color: string; next: string[]
  rooms: { id: number; room: string; queueId: number; queue: string; status: string; token: string | null; ticketStatus: string | null; calledAt: string | null }[]
}

export type Note = { id: number; kind: 'allergy' | 'condition' | 'medicine'; name: string; detail: string; by: string | null }
export type Vitals = { id: number; at: string; day: string; temperature: number | null; systolic: number | null; diastolic: number | null; pulse: number | null; oxygen: number | null; weight: number | null; by: string | null }
export type HomeReading = { id: number; at: string; day: string; systolic: number | null; diastolic: number | null; pulse: number | null; sugar: number | null; fasting: boolean | null; weight: number | null }
export type Consultation = { id: number; visitId: number; day: string; complaint: string; notes: string; diagnosis: string; advice: string | null; queue: string; department: string }
export type Prescription = {
  id: number; visitId: number; ticketId: number; day: string; today: boolean; medicine: string; dose: string; howOften: string; days: number | null; note: string
  allergyReason: string | null; status: 'ordered' | 'given' | 'not_given'; handledNote: string; queue: string
  packs: number; inStock: number | null // packs left, or null when this medicine isn't counted
}
export type Result = { name: string; value: string; unit: string; usual: string; outside: boolean }
export type Order = { id: number; visitId: number; ticketId: number | null; stayId: number | null; day: string; today: boolean; test: string; name: string; status: 'ordered' | 'done'; results: Result[] | null; note: string; corrected: boolean; queue: string }
/** Parts the reader may not see are null. */
export type PatientFile = {
  patient: { id: number; number: string; name: string; born: string | null; age: number | null; sex: string | null; bloodGroup: string | null }
  stayId: number | null; triage: { level: number; reason: string; at: string; by: string } | null
  can: (Kind | 'nurse')[]; ticketId: number | null; notes: Note[]
  vitals: Vitals[] | null; home: HomeReading[] | null; consultations: Consultation[] | null; prescriptions: Prescription[] | null; orders: Order[] | null
}
export type TestInfo = { key: string; name: string; lines: { name: string; unit?: string; low?: number; high?: number; options?: string[] }[] }
export type Identity = { id: number; number: string; name: string; phone: string | null; born: string | null; sex: string | null; hasApp: boolean; lastVisit?: string | null }

/** The live channel for wards and theatres. No queue has this number. */
export const WARDS = 0
/** The live channel for stock, the rota, equipment, blood and ambulances. */
export const HOUSE = -1
/** The live channel for bedside monitors. */
export const MONITORS = -2

export const getToken = () => tokenOf('staff')
export const setToken = (token: string | null) => keep('staff', token)

export async function api<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const token = getToken()
  const res = await send('staff', path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => { throw new Error('Can’t reach the hospital server. Check the connection.') })
  const data = await res.json().catch(() => null)
  if (!/^\/my\/(day|items)/.test(path)) keepWritten(data) // before it can be drawn. Those two are written by Wayline itself.
  if (res.status === 401 && token) { setToken(null); window.dispatchEvent(new Event('logged-out')) }
  if (!res.ok) throw Object.assign(new Error(data?.error ?? 'Can’t reach the hospital server. Check the connection.'), { data })
  return data
}

const socket = io()

export function useOnline() {
  const [online, setOnline] = useState(true)
  useEffect(() => {
    const up = () => setOnline(true), down = () => setOnline(false)
    socket.on('connect', up); socket.on('disconnect', down); socket.on('connect_error', down)
    return () => { socket.off('connect', up); socket.off('disconnect', down); socket.off('connect_error', down) }
  }, [])
  return online
}

/** Loads `path`, then reloads whenever one of the queues changes or the connection returns. */
export function useLive<T>(path: string | null, queueIds: number[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const watching = queueIds.join()
  const reload = useCallback(async () => {
    if (!path) return
    try { setData(await api<T>(path)); setError('') } catch (e) { setError((e as Error).message) }
  }, [path])
  useEffect(() => { setData(null); void reload() }, [reload])
  useEffect(() => {
    const ids = watching ? watching.split(',').map(Number) : []
    const watch = () => { socket.emit('watch', ids); void reload() }
    const changed = (e: { queueId: number }) => { if (ids.includes(e.queueId)) void reload() }
    if (socket.connected) socket.emit('watch', ids)
    socket.on('connect', watch); socket.on('queue:changed', changed)
    return () => { socket.off('connect', watch); socket.off('queue:changed', changed) }
  }, [watching, reload])
  return { data, setData, error, reload }
}

/** A calendar day such as "Mon 4 Jan", without shifting it to another time zone. */
export const dayName = (day: string, options: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Date(`${day}T12:00`).toLocaleDateString('en-GB', options)
