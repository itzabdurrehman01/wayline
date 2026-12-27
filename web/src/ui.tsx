/** @jsxImportSource ./say/page */
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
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
  <span className="brand"><svg viewBox="0 0 40 40" width="34" height="34" aria-hidden="true"><rect width="40" height="40" rx="11" fill="url(#brand-mark)" /><path d="M7 27h8v-9h9v-7h9" fill="none" stroke="#fff" strokeWidth="4.500" strokeLinejoin="round" strokeLinecap="round" /><circle cx="33" cy="11" r="3.600" fill="#ffc23c" /><defs><linearGradient id="brand-mark" x2="1" y2="1"><stop stopColor="#0e8a6b" /><stop offset="1" stopColor="#086070" /></linearGradient></defs></svg>Wayline</span>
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

export type PortalKey = 'patient' | 'reception' | 'nurse' | 'doctor' | 'emergency' | 'lab' | 'imaging' | 'pharmacy' | 'cashier' | 'support' | 'admin'
export type PortalInfo = { key: PortalKey; name: string; urdu: string; does: string; hello: string; can: string[]; color: string; icon: IconName }
/** Each portal's name, colour and introduction. The server decides who may open which. */
export const PORTALS: PortalInfo[] = [
  { key: 'patient', name: 'Patients', urdu: 'مریض', does: 'Take a token, book a doctor, see your results', color: '#0a6b60', icon: 'heart', hello: 'Your place in line, wherever you are.',
    can: ['Take a token before you leave home', 'Get called on your phone', 'Read your prescriptions and results', 'Look after family members too'] },
  { key: 'reception', name: 'Reception', urdu: 'استقبالیہ', does: 'Add walk-ins, find anyone, give visitor passes', color: '#3f4c9c', icon: 'desk', hello: 'Nobody stands lost at the door.',
    can: ['Give a token in a few seconds', 'Find any patient by name or phone', 'Move a whole line to another doctor', 'Give and check visitor passes'] },
  { key: 'nurse', name: 'Nursing', urdu: 'نرسنگ', does: 'Assess emergencies, run the wards, watch the monitors', color: '#1a7a4c', icon: 'pulse', hello: 'The whole ward on one page.',
    can: ['Assess who needs care first', 'See every bed and every late medicine', 'Follow the bedside monitors', 'Hand over to the next shift'] },
  { key: 'doctor', name: 'Doctors', urdu: 'ڈاکٹرز', does: 'Call patients, prescribe, admit, plan operations', color: '#1d5fc4', icon: 'stethoscope', hello: 'The next patient, with their file already open.',
    can: ['Call the next patient with one press', 'Prescribe, with allergy warnings', 'Order tests and read the results', 'Admit patients and plan operations'] },
  { key: 'emergency', name: 'Emergency', urdu: 'ایمرجنسی', does: 'See the sickest first, then find them a bed', color: '#b8430b', icon: 'siren', hello: 'The sickest are always first.',
    can: ['See patients in order of danger', 'Know when an ambulance is coming', 'Find a free bed at once', 'Open the file in an emergency'] },
  { key: 'lab', name: 'Laboratory', urdu: 'لیبارٹری', does: 'Do the tests, send results, match blood', color: '#b3246b', icon: 'flask', hello: 'Results reach the doctor the moment you save them.',
    can: ['See what was ordered, and why', 'Mark values outside the usual range', 'Match and give out blood', 'Report a broken machine'] },
  { key: 'imaging', name: 'X-ray and scans', urdu: 'ایکسرے اور اسکین', does: 'Take scans, write reports, send the pictures', color: '#00677f', icon: 'scan', hello: 'The picture and the answer, sent together.',
    can: ['See what the doctor wants to know', 'Take urgent scans first', 'Send pictures with the report', 'Be warned before X-rays in pregnancy'] },
  { key: 'pharmacy', name: 'Pharmacy', urdu: 'فارمیسی', does: 'Prepare medicines and keep the shelves full', color: '#5b6f0e', icon: 'pill', hello: 'Medicines ready before the patient arrives.',
    can: ['Prepare from the doctor’s list', 'Use the oldest packs first', 'See what is running low', 'Order from suppliers'] },
  { key: 'cashier', name: 'Billing', urdu: 'بلنگ', does: 'Take payments and count the drawer', color: '#7d4a10', icon: 'receipt', hello: 'Every rupee accounted for.',
    can: ['Bills build themselves from the visit', 'Take cash, cards and part payments', 'Split a bill with a payer', 'Close the day with a counted drawer'] },
  { key: 'support', name: 'Support services', urdu: 'معاون خدمات', does: 'Clean beds, repair machines, send ambulances', color: '#5a4f86', icon: 'wrench', hello: 'What needs doing, and where.',
    can: ['Take a job and mark it done', 'Clean beds as patients leave', 'Follow ambulance calls', 'Keep machines in service'] },
  { key: 'admin', name: 'Administration', urdu: 'انتظامیہ', does: 'Plan the rota, watch the waits and the money', color: '#17463d', icon: 'building', hello: 'The hospital at a glance.',
    can: ['See waits, beds and money live', 'Plan the rota from a forecast', 'Write the notices everyone sees', 'Decide who may do what'] },
]
export const portalOf = (key?: string) => PORTALS.find((p) => p.key === key)

const ICONS = {
  heart: 'M12 20S4 15 4 9a4.2 4.2 0 0 1 8-2 4.2 4.2 0 0 1 8 2c0 6-8 11-8 11Z', desk: 'M3 13h18M5 13v7M19 13v7M8 13V9a4 4 0 0 1 8 0v4M12 5V3', pulse: 'M2 12h5l2.5-7 5 14L17 12h5',
  stethoscope: 'M6 3v6a4 4 0 0 0 8 0V3M4.5 3H7M13 3h2.5M10 13v2a5 5 0 0 0 10 0v-1M20 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z', siren: 'M6 18v-5a6 6 0 0 1 12 0v5M4 21h16M4 18h16M12 4V2M4.5 7 3 5.8M19.5 7 21 5.800', flask: 'M9 3h6M10 3v6l-5.500 9a2 2 0 0 0 1.700 3h11.600a2 2 0 0 0 1.700-3L14 9V3M7.500 15h9',
  scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M12 6v12M8 9.500c2.500-1 5.500-1 8 0M8 13c2.500-1 5.500-1 8 0M9 16.200c2-.700 4-.700 6 0', pill: 'm10.500 20.500 10-10a4.950 4.950 0 0 0-7-7l-10 10a4.950 4.950 0 0 0 7 7ZM8.500 8.500l7 7', receipt: 'M6 2h12v20l-3-2-3 2-3-2-3 2ZM9 7h6M9 11h6M9 15h3', wrench: 'M14.500 6.500a4.500 4.500 0 0 1 6-1.200l-3 3 .5 2 2 .5 3-3a4.500 4.500 0 0 1-6.500 5.400L8 21a2.100 2.100 0 0 1-3-3l7.800-8.500a4.500 4.500 0 0 1 1.700-3Z', building: 'M4 21V5l8-3 8 3v16M2 21h20M12 7v4M10 9h4M9 21v-5h6v5',
  home: 'M3 11 12 3l9 8M5 9.500V21h14V9.500M10 21v-6h4v6', queue: 'M4 6h16M4 12h11M4 18h7M18 15v6M15 18h6', bed: 'M3 5v14M3 14h18v5M21 14v-2a3 3 0 0 0-3-3h-7v5M7 11.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3Z', scissors: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM20 4 8.100 15.900M14.500 14.500 20 20M8.100 8.100 12 12',
  calendar: 'M4 6h16v15H4ZM4 10h16M8 3v4M16 3v4', box: 'm3 7 9-4 9 4v10l-9 4-9-4ZM3 7l9 4 9-4M12 11v10', drop: 'M12 3s7 7 7 12a7 7 0 0 1-14 0c0-5 7-12 7-12Z', van: 'M2 6h12v11H2ZM14 10h4l4 4v3h-8M7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17.500 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 9v4M6 11h4', chart: 'M4 4v16h16M8 16v-4M12 16V8M16 16v-6', money: 'M2 6h20v12H2ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM5.500 12h.01M18.500 12h.01',
  chat: 'M4 4h16v12H9l-5 4Z', shield: 'M12 2 4 5v6c0 5 3.500 9 8 11 4.500-2 8-6 8-11V5Z', gear: 'M12 15.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM12 2v3M12 19v3M2 12h3M19 12h3M4.900 4.900 7 7M17 17l2.100 2.100M4.900 19.100 7 17M17 7l2.100-2.100', bell: 'M6 17V10a6 6 0 0 1 12 0v7l2 2H4ZM10 21h4', user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4 3.500-6 8-6s8 2 8 6', screen: 'M3 4h18v12H3ZM8 20h8M12 16v4', badge: 'M5 5h14v16H5ZM9 5V3h6v2M12 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8.500 18c.5-2 2-2.500 3.500-2.500s3 .5 3.500 2.500',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20.500 20.500 16 16', phone: 'M5 3h4l2 5-2.500 1.500a12 12 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2Z', pin: 'M12 22s7-7 7-12a7 7 0 0 0-14 0c0 5 7 12 7 12ZM12 12.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z', menu: 'M4 7h16M4 12h16M4 17h16', close: 'M5 5l14 14M19 5 5 19', pause: 'M8 5v14M16 5v14', play: 'M7 4v16l13-8Z', left: 'm15 5-7 7 7 7', right: 'm9 5 7 7-7 7', check: 'm4 12.500 5 5L20 6.500', out: 'M10 4H4v16h6M15 8l4 4-4 4M19 12H9', globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', megaphone: 'M4 10v4h3l8 5V5L7 10ZM18 9a4 4 0 0 1 0 6',
} as const
export type IconName = keyof typeof ICONS
export const Icon = ({ name, size = 22 }: { name: IconName; size?: number }) => <svg className="icon-mark" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"><path d={ICONS[name]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>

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

export type Hospital = { name: string; address: string; phone: string; emergency: string; notice: string; urdu: boolean; ambulancePage: boolean; careUrdu: boolean; branches: Branch[]; notices: Notice[] }
export type Notice = { id: number; text: string; level: 'info' | 'important' | 'urgent' }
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

export type Config = { demo: boolean; texts: boolean; clerk: string | null; kiosk?: string }
let config: Promise<Config> | undefined
export function useConfig() {
  const [found, setFound] = useState<Config | null>(null)
  useEffect(() => { (config ??= api<Config>('/config')).then(setFound).catch(() => { config = undefined }) }, [])
  return found
}
export const useDemo = () => useConfig()?.demo ?? false

/** Urdu for names and notices on the hospital's walls. */
let names: Promise<Record<string, string>> | undefined
export function useNames() {
  const [found, setFound] = useState<Record<string, string>>({})
  useEffect(() => { (names ??= api<Record<string, string>>('/names')).then(setFound).catch(() => { names = undefined }) }, [])
  return found
}

/** Closes a menu when someone clicks elsewhere or presses Escape. */
export function useAway(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); ref.current?.querySelector('button')?.focus() } }
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key) }
  }, [open])
  return ref
}
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
/** How strongly a grid cell is coloured. It skips the middle shades, where neither dark nor white numbers are easy to read. */
export const heatOf = (share: number) => `${Math.round(share > 0.78 ? 88 + (share - 0.78) * 54 : share * 70)}%`
