import { useEffect, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { api, useLive, useOnline, type Department } from './api.ts'
import { printSlip, Slip } from './Slip.tsx'
import { Brand, closedReason, lineStyle, useHospital, waitText } from './ui.tsx'

type Queue = Department['queues'][number] & { department: string; location: string; color: string }
type Done = { token: string; code: string; ahead: number; wait: { low: number; high: number } | null }

/** For a touch screen at the entrance. It has no login, so nothing private can be reached from it. */
export function Kiosk() {
  const { code } = useParams()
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
  const restart = () => { setChosen(null); setDone(null); setError('') }
  // The next person must never see the last one's details.
  useEffect(() => {
    if (!chosen) return
    const timer = setTimeout(restart, done ? 25_000 : 60_000)
    return () => clearTimeout(timer)
  }, [chosen, done, touched])

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true); setError('')
    try { setDone(await api<Done>(`/kiosk/${code}`, { queueId: chosen!.id, ...form })) } catch (err) { setError((err as Error).message) }
    setBusy(false)
  }
  const queues = data?.filter((d) => d.selfJoin).flatMap((d) => d.queues.map((q): Queue => ({ ...q, department: d.name, location: d.location, color: d.color }))) ?? []
  return (
    <main className="kiosk" onPointerDown={() => setTouched((n) => n + 1)} onKeyDown={() => setTouched((n) => n + 1)}>
      <header><Brand /><p>{hospital?.name}</p></header>
      {!online && <p className="offline" role="alert">Connection lost. Please go to reception.</p>}
      {!chosen && <section>
        <h1>Who are you here to see?</h1>
        {hospital?.notice && <p className="kiosk-notice">{hospital.notice}</p>}
        <ul>{queues.map((q) => {
          const closed = closedReason(q)
          return <li key={q.id}><button style={lineStyle(q.color)} disabled={!!closed} onClick={() => setChosen(q)}>
            <strong>{q.name}</strong><span>{q.detail}</span><em>{closed ?? (q.waiting ? `${q.waiting} waiting, ${waitText(q.wait)}` : 'No wait')}</em></button></li>
        })}</ul>
        <p>For anything else, or if you have an appointment, please go to reception.</p>
      </section>}
      {chosen && !done && <form onSubmit={submit}>
        <h1>What’s your name?</h1>
        <p>You’re joining the line for {chosen.name}.</p>
        <label>Full name<input name="name" required minLength={2} maxLength={80} autoFocus autoComplete="off" /></label>
        <label>Phone (optional)<input name="phone" type="tel" autoComplete="off" /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" className="big" onClick={restart}>Go back</button><button className="primary big" disabled={busy}>Get my token</button></div>
      </form>}
      {chosen && done && <section className="kiosk-done" role="status">
        <div><h1>You’re in line</h1>
          <p>{done.ahead === 0 ? 'You’re next.' : done.ahead === 1 ? '1 person is ahead of you.' : `${done.ahead} people are ahead of you.`} {done.wait && `The wait is ${waitText(done.wait)}.`}</p>
          <p>Go to {chosen.department}, {chosen.location.toLowerCase()}. Watch the screen there for your token.</p>
          <div className="actions"><button className="primary big" onClick={printSlip}>Print my token</button><button className="big" onClick={restart}>Finish</button></div></div>
        <Slip token={done.token} code={done.code} queue={chosen.name} place={`${chosen.department}, ${chosen.location.toLowerCase()}`} />
      </section>}
    </main>
  )
}
