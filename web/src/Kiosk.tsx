import { useEffect, useState, type FormEvent } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { api, useLive, useOnline, type Department } from './api.ts'
import { printSlip, Slip } from './Slip.tsx'
import { Brand, closedReason, lineStyle, useHospital } from './ui.tsx'
import { direction, placeIn, sayIn, useNames, waitIn, type Language } from './urdu.ts'

type Queue = Department['queues'][number] & { department: string; location: string; color: string }
type Done = { token: string; code: string; ahead: number; wait: { low: number; high: number } | null }

/** For a touch screen at the entrance. It has no login, so nothing private can be reached from it. */
export function Kiosk() {
  const { code } = useParams()
  const branch = Number(useSearchParams()[0].get('branch'))
  const [ids, setIds] = useState<number[]>([])
  const { data } = useLive<Department[]>('/departments', ids)
  const hospital = useHospital()
  const online = useOnline()
  const [chosen, setChosen] = useState<Queue | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [touched, setTouched] = useState(0)
  useEffect(() => { if (data) setIds(data.flatMap((d) => d.queues.map((q) => q.id))) }, [data])
  const [language, setLanguage] = useState<Language>('en')
  const names = useNames(), say = sayIn(language, names)
  const [setup, setSetup] = useState({ texts: false, demo: false })
  const [number, setNumber] = useState('')
  useEffect(() => { api<typeof setup>('/config').then(setSetup).catch(() => {}) }, [])
  const restart = () => { setChosen(null); setDone(null); setError(''); setNumber(''); setLanguage('en') }
  // The next person must never see the last one's details.
  useEffect(() => {
    if (!chosen && language === 'en') return
    const timer = setTimeout(restart, done ? 25_000 : 60_000)
    return () => clearTimeout(timer)
  }, [chosen, done, touched, language])

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const { texts, ...form } = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true); setError('')
    try { setDone(await api<Done>(`/kiosk/${code}`, { queueId: chosen!.id, ...form, language, texts: !!texts })) } catch (err) { setError((err as Error).message) }
    setBusy(false)
  }
  const queues = data?.filter((d) => d.selfJoin && (!branch || d.branchId === branch)).flatMap((d) => d.queues.map((q): Queue => ({ ...q, department: d.name, location: d.location, color: d.color }))) ?? []
  return (
    <main className="kiosk" {...direction(language)} onPointerDown={() => setTouched((n) => n + 1)} onKeyDown={() => setTouched((n) => n + 1)}>
      <header><Brand /><p>{say(hospital?.name ?? '')}</p>
        {hospital?.urdu && !done && <button className="big" {...direction(language === 'en' ? 'ur' : 'en')} onClick={() => { setLanguage(language === 'en' ? 'ur' : 'en'); setError('') }}>{language === 'en' ? 'اردو' : 'English'}</button>}</header>
      {!online && <p className="offline" role="alert">{say('Connection lost. Please go to reception.')}</p>}
      {!chosen && <section>
        <h1>{say('Who are you here to see?')}</h1>
        {hospital?.notice && <p className="kiosk-notice">{say(hospital.notice)}</p>}
        <ul>{queues.map((q) => {
          const closed = closedReason(q)
          return <li key={q.id}><button style={lineStyle(q.color)} disabled={!!closed} onClick={() => setChosen(q)}>
            <strong>{say(q.name)}</strong><span>{say(q.detail)}</span><em>{closed ? say(closed) : q.waiting ? say('{n} waiting, {wait}', { n: q.waiting, wait: waitIn(say, q.wait) }) : say('No wait')}</em></button></li>
        })}</ul>
        <p>{say('For anything else, or if you have an appointment, please go to reception.')}</p>
      </section>}
      {chosen && !done && <form onSubmit={submit}>
        <h1>{say('What’s your name?')}</h1>
        <p>{say('You’re joining the line for {name}.', { name: chosen.name })}</p>
        <label>{say('Full name')}<input name="name" required minLength={2} maxLength={80} autoFocus autoComplete="off" /></label>
        <label>{say('Phone (optional)')}<input name="phone" type="tel" dir="ltr" autoComplete="off" value={number} onChange={(e) => setNumber(e.target.value)} /></label>
        {setup.texts && number.trim() && <label className="check"><input type="checkbox" name="texts" /><span>{say('Text me when it’s nearly my turn')}{setup.demo && <small>{say('This is a demo, so no text is really sent.')}</small>}</span></label>}
        {error && <p className="error" role="alert">{say(error)}</p>}
        <div className="actions"><button type="button" className="big" onClick={restart}>{say('Go back')}</button><button className="primary big" disabled={busy}>{say('Get my token')}</button></div>
      </form>}
      {chosen && done && <section className="kiosk-done" role="status">
        <div><h1>{say('You’re in line')}</h1>
          <p>{done.ahead === 0 ? say('You’re next.') : done.ahead === 1 ? say('1 person is ahead of you.') : say('{n} people are ahead of you.', { n: done.ahead })} {done.wait && say('The wait is {wait}.', { wait: waitIn(say, done.wait) })}</p>
          <p>{say('Go to {place}. Watch the screen there for your token.', { place: placeIn(say, language, chosen.department, chosen.location) })}</p>
          <div className="actions"><button className="primary big" onClick={printSlip}>{say('Print my token')}</button><button className="big" onClick={restart}>{say('Finish')}</button></div></div>
        <Slip token={done.token} code={done.code} queue={say(chosen.name)} place={placeIn(say, language, chosen.department, chosen.location)} language={language} />
      </section>}
    </main>
  )
}
