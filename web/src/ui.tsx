import { useEffect, useState, type CSSProperties, type RefObject } from 'react'
import { api, dayName, type Department, type User, setToken } from './api.ts'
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
  { role: 'reception', name: 'Reception', does: 'Add walk-ins, find anyone, give visitors a pass', color: '#10262b' },
  { role: 'nurse', name: 'Nurse', does: 'Assess emergencies, run the wards and medicine rounds', color: '#1a7a4c' },
  { role: 'doctor', name: 'Doctor', does: 'Open the file, prescribe, admit, plan operations', color: '#1d5fc4' },
  { role: 'emergency', name: 'Emergency doctor', does: 'See the sickest first, then find them a bed', color: '#b8430b' },
  { role: 'lab', name: 'Laboratory', does: 'See what was ordered and enter results', color: '#b3246b' },
  { role: 'pharmacy', name: 'Pharmacy', does: 'Prepare medicines before patients arrive', color: '#1a7a4c' },
  { role: 'cashier', name: 'Cashier', does: 'Take payments, then count the drawer', color: '#b3246b' },
  { role: 'support', name: 'Support team', does: 'Clean beds, repair machines, follow ambulances', color: '#8a6100' },
  { role: 'admin', name: 'Administrator', does: 'Plan the rota, watch the waits and the money', color: '#10262b' },
]

export type ToCall = { id: number; name: string; phone: string; day: string; time: string; queue: string }
/** Cancelled patients whom only a phone call reaches. */
export const CallList = ({ people }: { people: ToCall[] }) => <ul className="call-list">{people.map((p) => <li key={p.id}><span><strong>{p.name}</strong>{dayName(p.day)} at {p.time}, {p.queue}</span>{p.phone ? <a href={`tel:${p.phone}`}>{p.phone}</a> : <em>No phone number</em>}</li>)}</ul>

export const waitText = (w: { low: number; high: number }) => w.low < 5 ? `up to ${w.high} min` : w.low >= w.high ? `${w.high} min` : `${w.low} to ${w.high} min`

/** How urgent each emergency level is, and how soon that person should be seen. */
export const LEVELS: Record<number, { name: string; within: number; hint: string }> = {
  1: { name: 'Immediate', within: 0, hint: 'Life in danger now' }, 2: { name: 'Very urgent', within: 10, hint: 'Could get worse quickly' }, 3: { name: 'Urgent', within: 30, hint: 'Needs care soon' },
  4: { name: 'Less urgent', within: 60, hint: 'Stable, needs treatment' }, 5: { name: 'Not urgent', within: 120, hint: 'Could see any doctor' },
}
export const Level = ({ level }: { level: number | null }) => <span className={`level level-${level ?? 0}`}>{level ? <><b>{level}</b>{LEVELS[level].name}</> : 'Not assessed'}</span>
/** Minutes past the time this level should have been seen. */
export const overdue = (level: number | null, joinedAt: string, now = Date.now()) => Math.max(0, Math.floor((now - Date.parse(joinedAt)) / 60_000) - (level ? LEVELS[level].within : 10))

/** Why nobody can join this queue now, or null if they can. */
export const closedReason = (q: Department['queues'][number], emergency = false) => emergency ? null : q.hours === 'off' ? 'Not working today' : q.hours === 'finished' ? 'Finished for today'
  : q.status === 'closed' ? 'Closed to new patients' : q.status === 'paused' ? 'Paused for now' : q.full ? 'Full for today' : null

export type Hospital = { name: string; address: string; phone: string; emergency: string; notice: string; urdu: boolean; branches: Branch[] }
export type Branch = { id: number; name: string; address: string; phone: string }

const BRANCH = 'wayline.branch'
/** The branch this browser last chose. Every picker on the page follows the same choice. */
export function useBranch(): { branches: Branch[]; branch: Branch | null; choose: (id: number) => void } {
  const branches = useHospital()?.branches ?? []
  const [id, setId] = useState(() => Number(localStorage.getItem(BRANCH)))
  useEffect(() => {
    const changed = () => setId(Number(localStorage.getItem(BRANCH)))
    window.addEventListener('branch', changed)
    return () => window.removeEventListener('branch', changed)
  }, [])
  return { branches, branch: branches.find((b) => b.id === id) ?? branches[0] ?? null, choose: (next) => { localStorage.setItem(BRANCH, String(next)); window.dispatchEvent(new Event('branch')) } }
}
/** Shown only when the hospital has more than one building. */
export function BranchPicker() {
  const { branches, branch, choose } = useBranch()
  return branches.length < 2 ? null : <div className="segments branches" role="group" aria-label="Branch">{branches.map((b) => <button key={b.id} aria-pressed={b.id === branch?.id} onClick={() => choose(b.id)}>{b.name}</button>)}</div>
}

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
