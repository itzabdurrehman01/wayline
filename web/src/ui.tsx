import { useEffect, useState, type CSSProperties, type RefObject } from 'react'
import { api, type Department, type User, setToken } from './api.ts'
import { useTheme } from './theme.ts'

export const lineStyle = (color?: string) => ({ '--line': color }) as CSSProperties

export function ThemeButton() {
  const { theme, toggle } = useTheme()
  return (
    <button className="icon" onClick={toggle} aria-label={theme === 'dark' ? 'Use light colours' : 'Use dark colours'}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        {theme === 'dark'
          ? <><circle cx="12" cy="12" r="4.5" fill="currentColor" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></>
          : <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" fill="currentColor" />}
      </svg>
    </button>
  )
}

export const Brand = () => (
  <span className="brand"><svg viewBox="0 0 32 24" width="32" height="24" aria-hidden="true"><path d="M2 20V12h12V4h16" fill="none" stroke="var(--mark)" strokeWidth="6" strokeLinejoin="round" /></svg>Wayline</span>
)

/** The width available to a drawing, so text in it is never scaled. */
export function useWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!ref.current) return
    const seen = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)))
    seen.observe(ref.current)
    return () => seen.disconnect()
  }, [ref])
  return width
}

export async function enterDemo(role: string): Promise<User> {
  const res = await api<{ token: string; user: User }>('/auth/demo', { role })
  setToken(res.token)
  return res.user
}

export const DEMO_ROLES = [
  { role: 'reception', name: 'Reception', does: 'Add walk-ins, find anyone, move patients between doctors', color: '#10262b' },
  { role: 'nurse', name: 'Nurse', does: 'Take readings before patients see the doctor', color: '#1a7a4c' },
  { role: 'doctor', name: 'Doctor', does: 'Open the file, prescribe, order tests', color: '#1d5fc4' },
  { role: 'lab', name: 'Laboratory', does: 'See what was ordered and enter results', color: '#b3246b' },
  { role: 'pharmacy', name: 'Pharmacy', does: 'Prepare medicines before patients arrive', color: '#1a7a4c' },
  { role: 'cashier', name: 'Cashier', does: 'Take payments, then count the drawer', color: '#b3246b' },
  { role: 'admin', name: 'Administrator', does: 'Watch the hospital, its waits and its money', color: '#10262b' },
]

export const waitText = (w: { low: number; high: number }) => w.low < 5 ? `up to ${w.high} min` : w.low >= w.high ? `${w.high} min` : `${w.low} to ${w.high} min`

/** Why nobody can join this queue now, or null if they can. */
export const closedReason = (q: Department['queues'][number]) => q.hours === 'off' ? 'Not working today' : q.hours === 'finished' ? 'Finished for today'
  : q.status === 'closed' ? 'Closed to new patients' : q.status === 'paused' ? 'Paused for now' : q.full ? 'Full for today' : null

export type Hospital = { name: string; address: string; phone: string; emergency: string; notice: string; urdu: boolean }

/** The hospital's details and notice, checked again every minute. */
export function useHospital() {
  const [hospital, setHospital] = useState<Hospital | null>(null)
  useEffect(() => {
    const load = () => { api<Hospital>('/hospital').then(setHospital).catch(() => {}) } // the next try is soon
    load()
    const timer = setInterval(load, 60_000)
    return () => clearInterval(timer)
  }, [])
  return hospital
}

export function useDemo() {
  const [demo, setDemo] = useState(false)
  useEffect(() => { api<{ demo: boolean }>('/config').then((c) => setDemo(c.demo)).catch(() => {}) }, [])
  return demo
}
