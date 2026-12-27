// Asking for an ambulance without a login. Calling comes first on this page: a person answers at once, a list may not.
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api } from './api.ts'
import { SitePage } from './Site.tsx'
import { Icon, useDemo, useHospital } from './ui.tsx'
import { direction, sayIn, useNames, type Language, type Say } from './urdu.ts'
import './ambulance.css'

type Status = 'asked' | 'sent' | 'there' | 'coming' | 'arrived' | 'cancelled'
type Followed = { status: Status; at: string; dueAt: string | null; ambulance: string | null; steps: { status: Status; at: string }[] }
const KEEP = 'wayline.ambulance' // so closing the page by mistake doesn't lose the request
const STEPS: [Status, string][] = [['asked', 'We have your request'], ['sent', 'An ambulance is on its way to you'], ['there', 'The crew is with you'], ['coming', 'On the way to the hospital'], ['arrived', 'At the hospital']]
const clock = (at: string) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

function Shell({ children }: { children: (say: Say, language: Language, call: React.ReactNode) => React.ReactNode }) {
  const hospital = useHospital(), names = useNames(), demo = useDemo()
  const [language, setLanguage] = useState<Language>('en'), say = sayIn(language, names)
  useEffect(() => { document.title = 'Ambulance' }, [])
  const call = hospital?.emergency && <a className="amb-call" href={`tel:${hospital.emergency}`}><Icon name="phone" size={34} /><span>{say('Call for an ambulance')}</span><b dir="ltr">{hospital.emergency}</b></a>
  return <SitePage demo={demo}><main className="amb" {...direction(language)}>
    {hospital?.urdu && <button className="amb-language" {...direction(language === 'en' ? 'ur' : 'en')} onClick={() => setLanguage(language === 'en' ? 'ur' : 'en')}>{language === 'en' ? 'اردو' : 'English'}</button>}
    {children(say, language, call)}</main></SitePage>
}

export function CallAmbulance() {
  const go = useNavigate(), hospital = useHospital(), demo = useDemo()
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [kept, setKept] = useState(() => sessionStorage.getItem(KEEP))
  const [spot, setSpot] = useState<{ latitude: number; longitude: number } | null>(null), [finding, setFinding] = useState<'' | 'looking' | 'failed'>('')
  useEffect(() => { if (kept) api<Followed>(`/ambulance/${kept}`).then((f) => { if (f.status === 'arrived' || f.status === 'cancelled') setKept(null) }).catch(() => setKept(null)) }, [kept])
  function find() {
    setFinding('looking')
    if (!navigator.geolocation) return setFinding('failed')
    navigator.geolocation.getCurrentPosition(({ coords }) => { setSpot({ latitude: coords.latitude, longitude: coords.longitude }); setFinding('') }, () => setFinding('failed'), { enableHighAccuracy: true, timeout: 15_000 })
  }
  async function ask(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true); setError('')
    try {
      const { code } = await api<{ code: string }>('/ambulance', { problem: f.problem, place: f.place, phone: f.phone, patient: f.patient, urgent: f.urgent === 'on', at: spot })
      sessionStorage.setItem(KEEP, code); go(`/ambulance/${code}`, { replace: true })
    } catch (x) { setError((x as Error).message); setBusy(false) }
  }
  return <Shell>{(say, _language, call) => <>
    <h1>{say('Need an ambulance?')}</h1>
    <p className="amb-lead">{say('Calling is fastest. Someone answers at once and stays on the line with you.')}</p>
    {call}
    {kept && <p className="amb-kept">{say('You already asked for an ambulance.')} <Link className="button" to={`/ambulance/${kept}`}>{say('See where it is')}</Link></p>}
    {hospital && !hospital.ambulancePage ? <p>{say('This hospital doesn’t take ambulance requests online.')}</p> : <form className="amb-form" onSubmit={ask}>
      <h2>{say('Can’t call? Ask here')}</h2>
      {demo && <p className="demo-note">{say('This is a demo. No real ambulance will come. In a real emergency, call 1122.')}</p>}
      <label>{say('What happened?')}<input name="problem" required minLength={3} maxLength={300} autoComplete="off" /></label>
      <label>{say('Where are you?')}<input name="place" required minLength={3} maxLength={160} autoComplete="street-address" /><small>{say('Street, area and something nearby the driver can look for.')}</small></label>
      <div className="amb-spot">{spot ? <p role="status"><Icon name="check" size={18} />{say('Your exact place will be sent too.')} <button type="button" className="plain" onClick={() => setSpot(null)}>{say('Don’t send it')}</button></p>
        : <button type="button" disabled={finding === 'looking'} onClick={find}><Icon name="pin" size={18} />{say(finding === 'looking' ? 'Finding your place…' : 'Add my exact place')}</button>}
        {finding === 'failed' && <p role="status">{say('We couldn’t find your place. Describe it above instead.')}</p>}</div>
      <label>{say('Your phone number')}<input name="phone" type="tel" dir="ltr" required minLength={7} maxLength={30} autoComplete="tel" /><small>{say('Keep this phone free. The crew may call you.')}</small></label>
      <label>{say('Patient’s name, if you know it')}<input name="patient" maxLength={80} autoComplete="off" /></label>
      <label className="check"><input type="checkbox" name="urgent" />{say('Life may be in danger')}</label>
      {error && <p className="error" role="alert">{say(error)}</p>}
      <button className="primary big" disabled={busy}>{say(busy ? 'Sending…' : 'Ask for an ambulance')}</button>
    </form>}</>}</Shell>
}

export function FollowAmbulance() {
  const code = useParams().code!
  const [f, setF] = useState<Followed | null>(null), [error, setError] = useState(''), [offline, setOffline] = useState(false), [now, setNow] = useState(Date.now)
  const load = useCallback(() => api<Followed>(`/ambulance/${code}`).then((x) => { setF(x); setOffline(false); setNow(Date.now()) }).catch((e) => { setF((old) => { if (old) setOffline(true); else setError(e.message); return old }) }), [code])
  const over = f?.status === 'arrived' || f?.status === 'cancelled'
  useEffect(() => { void load(); if (over) return; const t = setInterval(load, 5000); return () => clearInterval(t) }, [load, over])
  const at = STEPS.findIndex(([s]) => s === f?.status), waited = f ? (now - Date.parse(f.at)) / 60_000 : 0
  return <Shell>{(say, _language, call) => <>
    {!f ? error ? <><h1>{say('We can’t show this request')}</h1><p className="error" role="alert">{say(error)}</p>{call}</> : <p>{say('Loading…')}</p> : <>
      <h1 aria-live="polite">{say(f.status === 'cancelled' ? 'This request was cancelled' : STEPS[at][1])}</h1>
      <p className="amb-lead">{f.status === 'asked' ? say('Stay where you are and keep your phone free. This page updates by itself.') : f.status === 'sent' ? say('Send someone to the street to wave the driver in, if you can.') : f.status === 'coming' && f.dueAt ? say('About {n} min to the hospital.', { n: Math.max(1, Math.round((Date.parse(f.dueAt) - now) / 60_000)) }) : ''}</p>
      {offline && <p className="offline" role="alert">{say('Connection lost. This may be out of date.')}</p>}
      {f.status === 'asked' && waited >= 2 && <p className="amb-kept" role="alert">{say('No ambulance has been sent yet. Please call now.')}</p>}
      {(f.status === 'asked' || f.status === 'cancelled') && call}
      {f.status !== 'cancelled' && <ol className="amb-steps">{STEPS.map(([s, name], i) => { const step = f.steps.find((x) => x.status === s); return <li key={s} className={i < at ? 'past' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}><strong>{say(name)}</strong><span>{s === 'sent' && f.ambulance && i <= at ? `${f.ambulance}, ` : ''}{step && i <= at ? <time dir="ltr">{clock(step.at)}</time> : ''}</span></li> })}</ol>}
      {error && <p className="error" role="alert">{say(error)}</p>}
      {f.status === 'asked' && <button onClick={() => { setError(''); api(`/ambulance/${code}/cancel`, {}).then(() => { sessionStorage.removeItem(KEEP); void load() }).catch((e) => { setError(e.message); void load() }) }}>{say('I don’t need it any more')}</button>}
    </>}</>}</Shell>
}
