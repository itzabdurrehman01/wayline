import { useEffect, useState, type FormEvent } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router'
import { Admin } from './Admin.tsx'
import { api, getToken, setToken, useOnline, type QueueRef, type User } from './api.ts'
import { Console } from './Console.tsx'
import { Display } from './Display.tsx'
import { Poster } from './Poster.tsx'

export function App() {
  return (
    <Routes>
      <Route path="/display/:id" element={<Display />} />
      <Route path="*" element={<Staff />} />
    </Routes>
  )
}

function Staff() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(!!getToken())
  const [error, setError] = useState('')
  useEffect(() => {
    if (getToken()) api<User>('/auth/me').then(setUser).catch((e) => setError(e.message)).finally(() => setLoading(false))
    const out = () => setUser(null)
    window.addEventListener('logged-out', out)
    return () => window.removeEventListener('logged-out', out)
  }, [])
  if (loading) return <p className="center">Loading…</p>
  if (!user) return <Login onLogin={setUser} initialError={getToken() ? error : ''} />
  if (user.role === 'patient') return <PatientNotice onLeave={() => { setToken(null); setUser(null) }} />
  return <Shell user={user} onLogout={() => { setToken(null); setUser(null) }} />
}

const DEMO_ROLES = [['reception', 'Reception'], ['doctor', 'Doctor'], ['lab', 'Laboratory'], ['pharmacy', 'Pharmacy'], ['admin', 'Administrator']]

function DemoRoles({ onLogin }: { onLogin: (u: User) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function enter(role: string) {
    setBusy(true); setError('')
    try {
      const res = await api<{ token: string; user: User }>('/auth/demo', { role })
      setToken(res.token)
      onLogin(res.user)
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <div className="demo">
      <h1>Wayline</h1>
      <p>A live queue for a whole hospital. This is a public demo: the people are invented, so please don’t enter real details.</p>
      <a className="button primary" href="/app" target="_blank">Open the patient app</a>
      <p>Join a queue there, then come back and call yourself in as staff:</p>
      {DEMO_ROLES.map(([role, label]) => <button key={role} disabled={busy} onClick={() => enter(role)}>{label}</button>)}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

function Login({ onLogin, initialError }: { onLogin: (u: User) => void; initialError: string }) {
  const [demo, setDemo] = useState(false)
  useEffect(() => { api<{ demo: boolean }>('/config').then((c) => setDemo(c.demo)).catch(() => {}) }, [])
  const [mode, setMode] = useState<'login' | 'forgot' | 'reset'>('login')
  const [email, setEmail] = useState('')
  const [error, setError] = useState(initialError)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const go = (next: typeof mode, message = '') => { setMode(next); setError(''); setNotice(message) }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true); setError('')
    try {
      if (mode === 'login') {
        const res = await api<{ token: string; user: User }>('/auth/login', { email, ...form })
        setToken(res.token)
        return onLogin(res.user)
      }
      if (mode === 'forgot') {
        await api('/auth/forgot', { email })
        go('reset', `If ${email} has an account, a code is on its way. It works for 15 minutes.`)
      } else {
        await api('/auth/reset', { email, ...form })
        go('login', 'Password changed. Log in with your new one.')
      }
    } catch (err) { setError((err as Error).message) }
    setBusy(false)
  }
  return (
    <main className="login">
      <div className="login-sign" aria-hidden="true">
        <svg viewBox="0 0 600 800" preserveAspectRatio="xMidYMid slice">
          <path d="M-20 640H210V300H620" stroke="#5EA0FF" /><path d="M-20 700H270V430H620" stroke="#FF7DB8" /><path d="M-20 760H330V560H620" stroke="#5CCB93" />
        </svg>
        <p>Every patient knows where to go next.</p>
      </div>
      {demo ? <DemoRoles onLogin={onLogin} /> : <form onSubmit={submit} key={mode}>
        <h1>{mode === 'login' ? 'Wayline' : 'Set a new password'}</h1>
        <p role="status">{notice || (mode === 'login' ? 'Log in with your hospital staff account.' : 'Enter your email and we’ll send you a code.')}</p>
        {mode !== 'reset' && <label>Email<input type="email" autoComplete="username" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></label>}
        {mode === 'login' && <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>}
        {mode === 'reset' && <>
          <label>8-digit code<input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\s*[0-9]{8}\s*" required autoFocus /></label>
          <label>New password<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
        </>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{mode === 'login' ? 'Log in' : mode === 'forgot' ? 'Send code' : 'Set new password'}</button>
        {mode === 'login' && <button type="button" onClick={() => go('forgot')}>Forgot password</button>}
        {mode === 'reset' && <button type="button" onClick={() => go('forgot')}>Send another code</button>}
        {mode !== 'login' && <button type="button" onClick={() => go('login')}>Back to log in</button>}
      </form>}
    </main>
  )
}

const PatientNotice = ({ onLeave }: { onLeave: () => void }) => (
  <main className="center"><div><h1>This site is for staff</h1><p>Use the Wayline app on your phone to join a queue.</p><button onClick={onLeave}>Log out</button></div></main>
)

function Shell({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [queues, setQueues] = useState<QueueRef[] | null>(null)
  const [error, setError] = useState('')
  const online = useOnline()
  const { pathname } = useLocation()
  const load = () => api<QueueRef[]>('/staff/queues').then(setQueues).catch((e) => setError(e.message))
  useEffect(() => { void load() }, [])
  if (!queues) return <p className="center">{error || 'Loading…'}</p>
  const departments = [...new Map(queues.map((q) => [q.departmentId, q])).values()]
  const home = user.role === 'admin' ? '/admin' : queues[0] ? `/queue/${queues[0].id}` : null
  return (
    <div className="shell">
      <header className="top">
        <Link to="/" className="brand">Wayline</Link>
        <span className="who">{user.name}</span>
        <button onClick={onLogout}>Log out</button>
      </header>
      <nav aria-label="Queues">
        {user.role === 'admin' && <NavLink to="/admin">Hospital overview</NavLink>}
        {departments.map((d) => (
          <section key={d.departmentId} style={{ '--line': d.color } as React.CSSProperties}>
            <h2>{d.department}</h2>
            {queues.filter((q) => q.departmentId === d.departmentId).map((q) => <NavLink key={q.id} to={`/queue/${q.id}`}>{q.name}</NavLink>)}
            <a href={`/display/${d.departmentId}`} target="_blank" className="quiet">Waiting-room screen</a>
          </section>
        ))}
      </nav>
      <main>
        {!online && <p className="offline" role="alert">Connection lost. This page may be out of date until it reconnects.</p>}
        <Routes>
          <Route path="/queue/:id" element={<Console key={pathname} user={user} />} />
          <Route path="/queue/:id/poster" element={<Poster />} />
          {user.role === 'admin' && <Route path="/admin" element={<Admin onChange={load} />} />}
          <Route path="*" element={home ? <Navigate to={home} replace /> : <p>No queues are assigned to you yet. Ask an administrator to add you to one.</p>} />
        </Routes>
      </main>
    </div>
  )
}
