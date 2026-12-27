// The door to each portal: who it's for, and one way in. The server checks that the account belongs to it.
import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { api, getToken, setToken, type User } from './api.ts'
import { SitePage } from './Site.tsx'
import { Brand, Icon, lineStyle, portalOf, PORTALS, ThemeButton, useConfig, useHospital, useNames, type PortalInfo } from './ui.tsx'

const ClerkEntry = lazy(() => import('./ClerkEntry.tsx'))
const PATIENT = 'wayline.patient-token' // where the patient app, on this same site, looks for its login

export function PortalList() {
  const config = useConfig(), { state } = useLocation()
  return (
    <SitePage demo={!!config?.demo}>
      <main className="portal-list">
        <h1>Which door is yours?</h1>
        <p>Each part of the hospital has its own portal. Your account opens the one you work in, and nobody else’s.</p>
        <ul>{PORTALS.map((p) => (
          <li key={p.key} className={p.key === 'patient' ? 'wide' : ''}>
            <Link to={`/portal/${p.key}`} state={state} style={lineStyle(p.color)} onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); e.currentTarget.style.setProperty('--x', `${e.clientX - r.left}px`); e.currentTarget.style.setProperty('--y', `${e.clientY - r.top}px`) }}>
              <Icon name={p.icon} size={p.key === 'patient' ? 40 : 28} />
              <span><strong>{p.name}</strong><span lang="ur" dir="rtl">{p.urdu}</span></span><small>{p.does}</small>
            </Link>
          </li>))}</ul>
      </main>
    </SitePage>
  )
}

type Mode = 'login' | 'code' | 'new' | 'forgot' | 'reset'
type Entry = { token: string; user: User; needsCode?: string }
const TITLE: Record<Mode, string> = { login: 'Log in', code: 'Enter your code', new: 'Make your account', forgot: 'Forgot your password?', reset: 'Set a new password' }

function Entrance({ portal, onIn }: { portal: PortalInfo; onIn: (e: Entry) => void }) {
  const patient = portal.key === 'patient'
  const [mode, setMode] = useState<Mode>('login')
  const [ticket, setTicket] = useState('')
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [other, setOther] = useState<PortalInfo | undefined>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const go = (next: Mode, message = '') => { setMode(next); setError(''); setOther(undefined); setNotice(message) }
  const enter = (res: Entry) => { if (res.needsCode) { setTicket(res.needsCode); go('code') } else onIn(res) }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true); setError(''); setOther(undefined)
    try {
      if (mode === 'login') enter(await api<Entry>('/auth/login', { email, portal: portal.key, ...form }))
      else if (mode === 'code') enter(await api<Entry>('/auth/code', { ticket, ...form }))
      else if (mode === 'new') enter(await api<Entry>('/auth/register', { email, ...form }))
      else if (mode === 'forgot') { await api('/auth/forgot', { email }); go('reset', `If ${email} has an account, a code is on its way. It works for 15 minutes.`) }
      else { await api('/auth/reset', { email, ...form }); go('login', 'Password changed. Log in with your new one.') }
    } catch (err) { setError((err as Error).message); setOther(portalOf((err as { data?: { portal?: string } }).data?.portal)) }
    setBusy(false)
  }
  const says = notice || { login: patient ? 'Use the email you registered with.' : 'Use your hospital staff account.', code: 'Open the authenticator app on your phone and type the code for Wayline. If you don’t have your phone, type a recovery code.', new: 'It takes a minute. We use your number only to tell you about your turn.', forgot: 'Type your email and we’ll send you a code.', reset: '' }[mode]
  return (
    <form onSubmit={submit} key={mode}>
      <h2>{TITLE[mode]}</h2>
      {says && <p role="status">{says}</p>}
      {mode === 'new' && <><label>Full name<input name="name" autoComplete="name" required minLength={2} autoFocus /></label><label>Mobile number (optional)<input name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="0300 1234567" /></label></>}
      {['login', 'new', 'forgot'].includes(mode) && <label>Email<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>}
      {mode === 'login' && <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>}
      {mode === 'new' && <label>Password<input name="password" type="password" autoComplete="new-password" minLength={8} required /><small>At least 8 characters</small></label>}
      {mode === 'code' && <label>Code<input name="code" autoComplete="one-time-code" minLength={6} maxLength={20} required autoFocus /></label>}
      {mode === 'reset' && <><label>8-digit code<input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\s*[0-9]{8}\s*" required autoFocus /></label><label>New password<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label></>}
      {error && <p className="error" role="alert">{error}</p>}
      {other && <Link className="button" to={`/portal/${other.key}`}>Go to {other.name}</Link>}
      <button className="primary big" disabled={busy}>{busy ? 'One moment…' : { login: 'Log in', code: 'Log in', new: 'Make my account', forgot: 'Send code', reset: 'Set new password' }[mode]}</button>
      {mode === 'login' && <button type="button" className="plain" onClick={() => go('forgot')}>Forgot password</button>}
      {mode === 'login' && patient && <button type="button" onClick={() => go('new')}>Make a new account</button>}
      {mode === 'login' && !patient && <p className="muted">New here? An administrator makes staff accounts.</p>}
      {mode === 'reset' && <button type="button" onClick={() => go('forgot')}>Send another code</button>}
      {mode !== 'login' && <button type="button" className="plain" onClick={() => go('login')}>Back to log in</button>}
    </form>
  )
}

export function PortalPage() {
  const portal = portalOf(useParams().key)
  const config = useConfig(), hospital = useHospital(), names = useNames(), navigate = useNavigate(), location_ = useLocation()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [register, setRegister] = useState(false)
  const [usePassword, setUsePassword] = useState(false)
  const [ticket, setTicket] = useState('')
  const [here, setHere] = useState<User | null>(null)
  useEffect(() => { if (getToken()) api<User>('/auth/me').then(setHere).catch(() => {}) }, [])
  if (!portal) return <Navigate to="/portals" replace />
  const patient = portal.key === 'patient', from = (location_.state as { from?: string } | null)?.from

  const onIn = ({ token, user }: Entry) => {
    if (user.role === 'patient') { localStorage.setItem(PATIENT, token); return void navigate('/my', { replace: true }) }
    setToken(token)
    navigate(from ?? '/home', { replace: true })
  }
  const demo = async () => {
    setBusy(true); setError('')
    try { onIn(await api<Entry>('/auth/demo', { role: portal.key })) } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  const clerk = async (token: string) => {
    const res = await api<Entry>('/auth/clerk', { token, portal: portal.key })
    if (res.needsCode) setTicket(res.needsCode); else onIn(res)
  }
  return (
    <div className="portal" style={lineStyle(portal.color)}>
      <section className="portal-side">
        <header><Link to="/" aria-label="Wayline home"><Brand /></Link></header>
        <div>
          <Icon name={portal.icon} size={54} />
          <p>{patient ? 'Patient' : portal.name} portal <span lang="ur" dir="rtl">{portal.urdu}</span></p>
          <h1>{portal.hello}</h1>
          <ul>{portal.can.map((c) => <li key={c}><Icon name="check" size={18} />{c}</li>)}</ul>
        </div>
        <footer>{hospital?.name}{hospital && names[hospital.name] && <span lang="ur" dir="rtl">{names[hospital.name]}</span>}</footer>
      </section>
      <main className="portal-entry">
        <div className="portal-tools"><Link to="/portals" className="button plain"><Icon name="left" size={16} />All portals</Link><ThemeButton /></div>
        <div className="entry">
          {here && here.portal !== 'patient' && <p className="known-user">You’re logged in as {here.name}. <Link to="/home">Open your desk</Link></p>}
          {patient && localStorage.getItem(PATIENT) && <p className="known-user">You’re already logged in on this browser. <Link to="/my">Open your pages</Link></p>}
          {!config ? <p>Loading…</p>
            : ticket ? <SecondStep ticket={ticket} onIn={onIn} />
            : <>
              {config.demo && <section className="demo-entry">
                <h2>{patient ? 'Try it as a patient' : `Step in as ${portal.key === 'admin' ? 'the administrator' : 'a member of this team'}`}</h2>
                <p>This hospital is a public demo with invented people, so there’s no password.{patient && ' You get your own sample patient.'}</p>
                <button className="primary big" disabled={busy} onClick={() => void demo()}>{busy ? 'Opening…' : 'Enter the demo'}</button>
                {error && <p className="error" role="alert">{error}</p>}
              </section>}
              {config.clerk && !usePassword ? <section className="clerk-entry">
                {config.demo && <h2>Or use an account</h2>}
                {patient && <div className="segments" role="group" aria-label="Account"><button aria-pressed={!register} onClick={() => setRegister(false)}>I have an account</button><button aria-pressed={register} onClick={() => setRegister(true)}>I’m new here</button></div>}
                <Suspense fallback={<p>Loading the login…</p>}><ClerkEntry key={String(register)} publishableKey={config.clerk} register={register && patient} color={portal.color} onToken={clerk} /></Suspense>
                {!patient && <p className="muted">An administrator has to make your staff account first, with the same email.</p>}
                {!config.demo && <button className="plain" onClick={() => setUsePassword(true)}>Use a Wayline password instead</button>}
              </section> : !config.demo && <Entrance portal={portal} onIn={onIn} />}
            </>}
        </div>
      </main>
    </div>
  )
}

function SecondStep({ ticket, onIn }: { ticket: string; onIn: (e: Entry) => void }) {
  const [error, setError] = useState('')
  return (
    <form onSubmit={async (e) => { e.preventDefault(); const form = Object.fromEntries(new FormData(e.currentTarget)); setError(''); try { onIn(await api<Entry>('/auth/code', { ticket, ...form })) } catch (err) { setError((err as Error).message) } }}>
      <h2>{TITLE.code}</h2><p>Open the authenticator app on your phone and type the code for Wayline. If you don’t have your phone, type a recovery code.</p>
      <label>Code<input name="code" autoComplete="one-time-code" minLength={6} maxLength={20} required autoFocus /></label>{error && <p className="error" role="alert">{error}</p>}<button className="primary big">Log in</button>
    </form>
  )
}
