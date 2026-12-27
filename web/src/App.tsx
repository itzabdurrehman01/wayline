import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router'
import { Overview, Setup } from './Admin.tsx'
import { api, dayName, getToken, setToken, useLive, useOnline, type Department, type Found, type QueueRef, type User } from './api.ts'
import { Console } from './Console.tsx'
import { Display } from './Display.tsx'
import { Insights } from './Insights.tsx'
import { Kiosk } from './Kiosk.tsx'
import { Landing } from './Landing.tsx'
import { Poster } from './Poster.tsx'
import { Ambulances } from './Ambulances.tsx'
import { BloodBank } from './Blood.tsx'
import { BillPage, Cashier, MoneyReport, Prices, PrintBill } from './Billing.tsx'
import { Reach } from './Reach.tsx'
import { NurseStation, PatientPage, PrintSummary } from './Record.tsx'
import { Security } from './Security.tsx'
import { DataPrivacy, System } from './System.tsx'
import { Rota } from './Rota.tsx'
import { StockOrder, StockRoom } from './Stock.tsx'
import { Supplies } from './Supplies.tsx'
import { DayInTheatre } from './Theatre.tsx'
import { Tour } from './Tour.tsx'
import { Track } from './Track.tsx'
import { Upkeep } from './Upkeep.tsx'
import { Visitors } from './Visitors.tsx'
import { BedMap, DischargeLetter, StayPage, WardPage } from './Wards.tsx'
import { WardSetup } from './WardSetup.tsx'
import { Brand, DEMO_ROLES, enterDemo, lineStyle, ThemeButton, useHospital } from './ui.tsx'

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/tour" element={<Tour />} />
      <Route path="/track/:code" element={<Track />} />
      <Route path="/kiosk/:code" element={<Kiosk />} />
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
  if (user.mustSetUp) return <main className="solo"><Brand /><Security onReady={() => api<User>('/auth/me').then(setUser).catch((e) => setError(e.message))} onLogout={() => { setToken(null); setUser(null) }} /></main>
  return <Shell user={user} onLogout={() => { setToken(null); setUser(null) }} />
}

function DemoRoles({ onLogin }: { onLogin: (u: User) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function enter(role: string) {
    setBusy(true); setError('')
    try { onLogin(await enterDemo(role)) } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <div className="demo">
      <h1>Who are you today?</h1>
      <p>This is a public demo with invented people, so there’s no password.</p>
      {DEMO_ROLES.map((r) => <button key={r.role} disabled={busy} onClick={() => enter(r.role)}>{r.name}</button>)}
      {error && <p className="error" role="alert">{error}</p>}
      <Link to="/">Back to the start</Link>
    </div>
  )
}

function Login({ onLogin, initialError }: { onLogin: (u: User) => void; initialError: string }) {
  const [demo, setDemo] = useState(false)
  useEffect(() => { api<{ demo: boolean }>('/config').then((c) => setDemo(c.demo)).catch(() => {}) }, [])
  const [mode, setMode] = useState<'login' | 'code' | 'forgot' | 'reset'>('login')
  const [ticket, setTicket] = useState('')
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
        const res = await api<{ token: string; user: User; needsCode?: string }>('/auth/login', { email, ...form })
        if (res.needsCode) { setTicket(res.needsCode); setBusy(false); return go('code') }
        setToken(res.token)
        return onLogin(res.user)
      }
      if (mode === 'code') {
        const res = await api<{ token: string; user: User }>('/auth/code', { ticket, ...form })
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
        <h1>{mode === 'login' ? 'Wayline' : mode === 'code' ? 'Enter your code' : 'Set a new password'}</h1>
        <p role="status">{notice || (mode === 'login' ? 'Log in with your hospital staff account.' : mode === 'code' ? 'Open the authenticator app on your phone and type the code for Wayline. If you don’t have your phone, type a recovery code.' : 'Enter your email and we’ll send you a code.')}</p>
        {(mode === 'login' || mode === 'forgot') && <label>Email<input type="email" autoComplete="username" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></label>}
        {mode === 'login' && <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>}
        {mode === 'code' && <label>Code<input name="code" autoComplete="one-time-code" minLength={6} maxLength={20} required autoFocus /></label>}
        {mode === 'reset' && <>
          <label>8-digit code<input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\s*[0-9]{8}\s*" required autoFocus /></label>
          <label>New password<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
        </>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{mode === 'login' || mode === 'code' ? 'Log in' : mode === 'forgot' ? 'Send code' : 'Set new password'}</button>
        {mode === 'login' && <button type="button" onClick={() => go('forgot')}>Forgot password</button>}
        {mode === 'reset' && <button type="button" onClick={() => go('forgot')}>Send another code</button>}
        {mode !== 'login' && <button type="button" onClick={() => go('login')}>Back to log in</button>}
      </form>}
    </main>
  )
}

const PatientNotice = ({ onLeave }: { onLeave: () => void }) => (
  <main className="center"><div><h1>This part is for staff</h1><p>Use the patient app to join a queue.</p><a className="button primary" href="/app/">Open the patient app</a> <button onClick={onLeave}>Log out</button></div></main>
)

type Jump = { to: string; name: string; group: string }

const STATE: Record<string, string> = { waiting: 'Waiting', called: 'Called now', serving: 'Being seen', skipped: 'Skipped', done: 'Finished', no_show: 'Missed', cancelled: 'Left' }
const toJump = (f: Found): Jump => ({
  to: f.kind === 'ticket' ? `/queue/${f.queueId}?ticket=${f.id}` : `/queue/${f.queueId}?booking=${f.id}`, name: f.name,
  group: `${f.kind === 'ticket' ? `${f.label}, ${STATE[f.status].toLowerCase()}` : `booked ${dayName(f.day!)} at ${f.label}`}, ${f.queue}`,
})

/** Ctrl+K: type part of a patient's name, phone or token, or of a page's name, to go straight there. */
function QuickJump({ places, onClose }: { places: Jump[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [at, setAt] = useState(0)
  useEffect(() => { dialog.current?.showModal() }, [])
  const [people, setPeople] = useState<Jump[]>([])
  const wanted = text.trim()
  useEffect(() => {
    if (wanted.length < 2) return setPeople([])
    let current = true
    const timer = setTimeout(() => { api<Found[]>(`/staff/search?q=${encodeURIComponent(wanted)}`).then((f) => { if (current) setPeople(f.map(toJump)) }).catch(() => { if (current) setPeople([]) }) }, 180)
    return () => { current = false; clearTimeout(timer) }
  }, [wanted])
  const found = [...people, ...places.filter((p) => `${p.name} ${p.group}`.toLowerCase().includes(wanted.toLowerCase()))]
  const go = (p?: Jump) => { if (p) { dialog.current?.close(); navigate(p.to) } }
  return (
    <dialog ref={dialog} className="jump" onClose={onClose} aria-label="Go to">
      <input autoFocus placeholder="Patient name, phone, token or page" role="combobox" aria-expanded="true" aria-controls="places" aria-activedescendant={found[at] && `place-${at}`} value={text}
        onChange={(e) => { setText(e.target.value); setAt(0) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (found.length) setAt((n) => (n + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length) }
          if (e.key === 'Enter') { e.preventDefault(); go(found[at]) }
        }} />
      <ul id="places" role="listbox">{found.map((p, i) => <li key={p.to} id={`place-${i}`} role="option" aria-selected={i === at} onClick={() => go(p)} onPointerMove={() => setAt(i)}><span>{p.name}</span><small>{p.group}</small></li>)}</ul>
      {!found.length && <p>Nothing matches “{text}”.</p>}
    </dialog>
  )
}

function QueuePage({ user }: { user: User }) {
  const id = Number(useParams().id)
  const [search] = useSearchParams()
  return <Console key={id} user={user} id={id} focus={Number(search.get('ticket')) || undefined} />
}

function Shell({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [queues, setQueues] = useState<QueueRef[] | null>(null)
  const branches = useHospital()?.branches ?? []
  const [error, setError] = useState('')
  const [kiosk, setKiosk] = useState('')
  const [jumping, setJumping] = useState(false)
  const online = useOnline()
  const { data: live } = useLive<Department[]>('/departments', queues?.map((q) => q.id) ?? [])
  const nurse = user.role === 'nurse', cashier = user.role === 'cashier', support = user.role === 'support'
  const everywhere = live?.flatMap((d) => d.queues.map((q) => q.id)) ?? []
  const load = async () => nurse || cashier || support ? setQueues([]) : api<QueueRef[]>('/staff/queues').then(setQueues).catch((e) => setError(e.message))
  useEffect(() => { void load() }, [])
  useEffect(() => { if (user.role === 'reception' || user.role === 'admin') api<{ code: string }>('/staff/kiosk').then((k) => setKiosk(k.code)).catch(() => {}) }, [user.role])
  useEffect(() => {
    const press = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!nurse && !cashier && !support && !document.querySelector('dialog[open]')) setJumping(true) } }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [])
  if (!queues) return <p className="center">{error || 'Loading…'}</p>
  const departments = [...new Map(queues.map((q) => [q.departmentId, q])).values()]
  const home = user.role === 'admin' ? '/admin' : nurse ? '/nurse' : cashier ? '/cashier' : support ? '/jobs' : queues[0] ? `/queue/${queues[0].id}` : null
  // Doctors see the wards. The laboratory and pharmacy don't.
  const works = (kind: string) => user.role === 'staff' && !!live?.some((d) => d.kind === kind && d.queues.some((q) => queues.some((x) => x.id === q.id)))
  const doctor = works('clinic')
  const desk = user.role === 'reception' || user.role === 'admin'
  const waiting = (id: number) => live?.flatMap((d) => d.queues).find((q) => q.id === id)?.waiting
  const may = (p: User['can'][number]) => user.can.includes(p)
  // The first branch is the usual one, so only the others are named.
  const place = (q: QueueRef) => q.branchId !== branches[0]?.id && branches.length > 1 ? `${q.department}, ${branches.find((b) => b.id === q.branchId)?.name}` : q.department
  const pages = user.role === 'admin' ? [['/admin', 'Hospital overview'], ['/admin/insights', 'Insights'], ['/admin/money', 'Money'], ['/admin/prices', 'Prices'], ['/wards', 'Beds'], ['/admin/wards', 'Wards and theatres'], ['/admin/supplies', 'Medicines and equipment'], ['/admin/messages', 'Messages and languages'], ['/admin/privacy', 'Records and privacy'], ['/admin/system', 'System health'], ['/admin/setup', 'Hospital setup']]
    : [...(may('insights') ? [['/admin/insights', 'Insights']] : []), ...(may('money') ? [['/admin/money', 'Money']] : [])]
  const wards = nurse || doctor ? [['/wards', 'Beds and patients'], ['/theatres', 'Operating theatres']] : []
  const house = [['/rota', 'Rota'], ['/jobs', 'Repairs and cleaning'], ...(user.role === 'admin' || works('pharmacy') ? [['/stock', 'Medicine stock']] : []), ...(works('lab') ? [['/blood', 'Blood bank']] : []), ...(nurse || support || user.role === 'reception' ? [['/ambulances', 'Ambulances']] : [])]
  const places = [...house.map(([to, name]) => ({ to, name, group: 'Hospital' })), ...pages.map(([to, name]) => ({ to, name, group: 'Administration' })), ...wards.map(([to, name]) => ({ to, name, group: 'Wards' })), ...(desk ? [{ to: '/visitors', name: 'Visitor passes', group: 'Entrance' }] : []), ...queues.map((q) => ({ to: `/queue/${q.id}`, name: q.name, group: place(q) })), { to: '/security', name: 'Login security', group: 'Your account' },
    ...queues.map((q) => ({ to: `/queue/${q.id}/poster`, name: `${q.name} poster`, group: 'Check-in posters' })), ...departments.map((d) => ({ to: `/display/${d.departmentId}`, name: `${place(d)} screen`, group: 'Waiting-room screens' }))]
  return (
    <div className="shell">
      <header className="top">
        <Link to="/" aria-label="Wayline home"><Brand /></Link>
        {!nurse && !cashier && !support && <button className="search" onClick={() => setJumping(true)}>Find a patient…<kbd>Ctrl K</kbd></button>}
        <NavLink className="who" to="/security" title="Login security">{user.name}</NavLink>
        <ThemeButton />
        <button onClick={onLogout}>Log out</button>
      </header>
      <nav aria-label="Queues">
        {pages.length > 0 && <section style={lineStyle('var(--ink)')}><h2>{user.role === 'admin' ? 'Administration' : 'Reports'}</h2>{pages.map(([to, name]) => <NavLink key={to} to={to} end>{name}</NavLink>)}</section>}
        {nurse && <section style={lineStyle('#1a7a4c')}><h2>Arrivals</h2><NavLink to="/nurse">Nurse station</NavLink></section>}
        {wards.length > 0 && <section style={lineStyle('#6a4bb5')}><h2>Wards</h2>{wards.map(([to, name]) => <NavLink key={to} to={to}>{name}</NavLink>)}</section>}
        {cashier && <section style={lineStyle('#b3246b')}><h2>Billing</h2><NavLink to="/cashier">All bills</NavLink></section>}
        {departments.map((d) => (
          <section key={d.departmentId} style={lineStyle(d.color)}>
            <h2>{place(d)}</h2>
            {queues.filter((q) => q.departmentId === d.departmentId).map((q) => <NavLink key={q.id} to={`/queue/${q.id}`}>{q.name}{!!waiting(q.id) && <span className="count" aria-label={`${waiting(q.id)} waiting`}>{waiting(q.id)}</span>}</NavLink>)}
            <a href={`/display/${d.departmentId}`} target="_blank" className="quiet">Waiting-room screen</a>
          </section>
        ))}
        {desk && <section style={lineStyle('var(--soft)')}><h2>Entrance</h2><NavLink to="/visitors">Visitor passes</NavLink>{kiosk && (branches.length > 1 ? branches.map((b) => <a key={b.id} href={`/kiosk/${kiosk}?branch=${b.id}`} target="_blank">Kiosk, {b.name}</a>) : <a href={`/kiosk/${kiosk}`} target="_blank">Open the kiosk</a>)}</section>}
        <section style={lineStyle('#b8860b')}><h2>Hospital</h2>{house.map(([to, name]) => <NavLink key={to} to={to}>{name}</NavLink>)}</section>
      </nav>
      <main>
        {!online && <p className="offline" role="alert">Connection lost. This page may be out of date until it reconnects.</p>}
        <Routes>
          <Route path="/queue/:id" element={<QueuePage user={user} />} />
          <Route path="/queue/:id/poster" element={<Poster />} />
          {nurse && <Route path="/nurse" element={<NurseStation departments={live} />} />}
          {(nurse || user.role === 'staff') && <>
            <Route path="/patient/:file" element={<PatientPage user={user} watch={nurse ? live?.filter((d) => d.kind === 'clinic').flatMap((d) => d.queues.map((q) => q.id)) ?? [] : queues.map((q) => q.id)} />} />
            <Route path="/patient/:file/print/:visit" element={<PrintSummary />} />
          </>}
          {(nurse || user.role === 'staff') && <>
            <Route path="/wards/:id" element={<WardPage user={user} />} />
            <Route path="/stay/:id" element={<StayPage user={user} />} />
            <Route path="/stay/:id/letter" element={<DischargeLetter />} />
            <Route path="/theatres" element={<DayInTheatre user={user} />} />
          </>}
          {(nurse || user.role === 'staff' || user.role === 'admin') && <Route path="/wards" element={<BedMap user={user} />} />}
          {desk && <Route path="/visitors" element={<Visitors />} />}
          <Route path="/rota" element={<Rota user={user} />} />
          <Route path="/jobs" element={<Upkeep user={user} />} />
          {(user.role === 'staff' || user.role === 'admin') && <><Route path="/stock" element={<StockRoom user={user} />} /><Route path="/stock/orders/:id" element={<StockOrder user={user} />} /></>}
          {user.role === 'staff' && <Route path="/blood" element={<BloodBank />} />}
          {(nurse || support || user.role === 'reception') && <Route path="/ambulances" element={<Ambulances />} />}
          {cashier && <>
            <Route path="/cashier" element={<Cashier watch={everywhere} />} />
            <Route path="/cashier/:id" element={<BillPage watch={everywhere} can={user.can} />} />
            <Route path="/cashier/:id/print" element={<PrintBill />} />
          </>}
          <Route path="/security" element={<Security />} />
          {may('insights') && <Route path="/admin/insights" element={<Insights canPlan={may('rota')} />} />}
          {may('money') && <Route path="/admin/money" element={<MoneyReport watch={everywhere} />} />}
          {user.role === 'admin' && <>
            <Route path="/admin/prices" element={<Prices />} />
            <Route path="/admin/wards" element={<WardSetup />} />
            <Route path="/admin/supplies" element={<Supplies />} />
            <Route path="/admin/messages" element={<Reach watch={everywhere} />} />
            <Route path="/admin" element={<Overview />} />
            <Route path="/admin/privacy" element={<DataPrivacy />} />
            <Route path="/admin/system" element={<System />} />
            <Route path="/admin/setup" element={<Setup onChange={load} />} />
          </>}
          <Route path="*" element={home ? <Navigate to={home} replace /> : <p>No queues are assigned to you yet. Ask an administrator to add you to one.</p>} />
        </Routes>
      </main>
      {jumping && <QuickJump places={places} onClose={() => setJumping(false)} />}
    </div>
  )
}
