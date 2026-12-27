/** @jsxImportSource ./say/page */
import QRCode from 'qrcode'
import { useEffect, useState, type FormEvent } from 'react'
import { api, setToken } from './api.ts'
import { Devices } from './Devices.tsx'

const plain = (text: string, values: Record<string, unknown> = {}) => text.replace(/\{(\w+)\}/g, (_, k) => String(values[k]))

type State = { on: boolean; since: string | null; required: boolean; codesLeft: number; demo: boolean }
const Code = ({ label = '6-digit code from the app' }: { label?: string }) => <label>{label}<input name="code" inputMode="numeric" autoComplete="one-time-code" minLength={6} maxLength={20} required autoFocus /></label>

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const save = () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([`Wayline recovery codes. Each works once, if you don’t have your phone.\n\n${codes.join('\n')}\n`], { type: 'text/plain' }))
    link.download = 'wayline-recovery-codes.txt'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return (
    <section><h2>Keep these recovery codes</h2><p>If you lose your phone, each one logs you in once. They’re shown only now, so save or print them and keep them away from your phone.</p>
      <ul className="recovery">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="actions"><button onClick={save}>Save as a file</button><button className="primary" onClick={onDone}>I’ve kept them</button></div></section>
  )
}

/** Two-step login. When the hospital requires it, this is the only page someone can reach until it's on. */
export function Security({ onReady, onLogout }: { onReady?: () => void; onLogout?: () => void }) {
  const [state, setState] = useState<State | null>(null)
  const [setup, setSetup] = useState<{ secret: string; image: string } | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [asking, setAsking] = useState<'codes' | 'off' | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { api<State>('/my/security').then(setState).catch((e) => setError(e.message)) }, [])
  const reload = async () => setState(await api<State>('/my/security'))
  const submit = (work: (f: Record<string, string>) => Promise<void>) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setBusy(true); setError('')
    try { await work(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) } catch (err) { setError((err as Error).message) }
    setBusy(false)
  }
  const start = submit(async (f) => {
    const { secret, uri } = await api<{ secret: string; uri: string }>('/my/security/start', f)
    setSetup({ secret, image: await QRCode.toDataURL(uri, { margin: 1, width: 440 }) })
  })
  const confirm = submit(async (f) => {
    const done = await api<{ codes: string[]; token: string }>('/my/security/confirm', f)
    setToken(done.token); setSetup(null); setCodes(done.codes); await reload()
  })
  const change = submit(async (f) => {
    if (asking === 'codes') setCodes((await api<{ codes: string[] }>('/my/security/codes', f)).codes)
    else await api('/my/security/off', f)
    setAsking(null); await reload()
  })
  const problem = error && <p className="error" role="alert">{error}</p>
  if (!state) return <p>{error || 'Loading…'}</p>
  return (
    <div className="admin security">
      <h1>Login security</h1>
      <p>With two-step login, a stolen password isn’t enough to open a patient’s file. You also type a code from an app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.</p>
      {codes ? <RecoveryCodes codes={codes} onDone={() => { setCodes(null); onReady?.() }} /> : state.on ? <section>
        <p className="ok">Two-step login is on. {state.codesLeft === 0 ? 'You have no recovery codes left.' : `You have ${state.codesLeft} recovery ${state.codesLeft === 1 ? 'code' : 'codes'} left.`}</p>
        {asking ? <form onSubmit={change}>
          <h2>{asking === 'codes' ? 'Get new recovery codes' : 'Turn off two-step login'}</h2>
          <p>{asking === 'codes' ? 'Your old ones stop working.' : 'Your account will be protected only by its password.'}</p>
          {asking === 'off' && <label>Your password<input name="password" type="password" autoComplete="current-password" required /></label>}<Code />
          {problem}<div className="actions"><button type="button" onClick={() => { setAsking(null); setError('') }}>Cancel</button><button className="primary" disabled={busy}>{asking === 'codes' ? 'Get new codes' : 'Turn it off'}</button></div></form>
          : <div className="actions"><button onClick={() => setAsking('codes')}>Get new recovery codes</button>{!state.required && <button onClick={() => setAsking('off')}>Turn off</button>}</div>}
        {state.required && <p>This hospital asks all staff to keep it on.</p>}
      </section> : setup ? <section>
        <h2>Add Wayline to your authenticator app</h2>
        <div className="pairing"><img src={setup.image} width="220" height="220" alt="QR code for your authenticator app" /><div>
          <p>In the app, choose to add an account and scan this code. If you can’t scan it, type this key instead.</p><p className="secret">{setup.secret.match(/.{1,4}/g)!.join(' ')}</p>
          <form onSubmit={confirm}><Code />{problem}<div className="actions"><button className="primary" disabled={busy}>Turn on two-step login</button></div></form></div></div>
      </section> : <section>
        {state.required && <p className="notice-line">This hospital asks all staff to use two-step login. Turn it on to continue.</p>}
        {state.demo ? <p>It’s switched off in this public demo, because visitors share these accounts.</p> : <form onSubmit={start}><label>Your password<input name="password" type="password" autoComplete="current-password" required /><small>So nobody else can do this while you’re away from the screen.</small></label>{problem}<div className="actions"><button className="primary" disabled={busy}>Set up</button></div></form>}
      </section>}
      {!onLogout && <section><h2>Where you’re logged in</h2><p>{state.demo ? 'In this public demo you see only your own device.' : 'Log out any device you don’t recognise, then change your password.'}</p><Devices who="staff" say={plain} /></section>}
      {onLogout && <button className="plain" onClick={onLogout}>Log out</button>}
    </div>
  )
}
