import { useEffect, useState, type CSSProperties, type RefObject } from 'react'
import { api, type User, setToken } from './api.ts'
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
  { role: 'reception', name: 'Reception', button: 'Work reception', does: 'Add walk-ins, check people in, and see every queue' },
  { role: 'doctor', name: 'Doctor', button: 'See patients', does: 'Call the next patient, then send them to the lab or pharmacy' },
  { role: 'lab', name: 'Laboratory', button: 'Run the lab', does: 'Run two booths and receive patients sent by doctors' },
  { role: 'pharmacy', name: 'Pharmacy', button: 'Run the pharmacy', does: 'Serve two windows at the last stop' },
  { role: 'admin', name: 'Administrator', button: 'Run the hospital', does: 'Watch the whole hospital, study waits, and manage staff' },
]

export const waitText = (w: { low: number; high: number }) => w.low < 5 ? `up to ${w.high} min` : `${w.low} to ${w.high} min`
