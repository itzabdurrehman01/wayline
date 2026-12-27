/** @jsxImportSource ./say */
import { useEffect, useState, type FormEvent } from 'react'
import { api, HOUSE, useLive } from './api.ts'
import { Confirm } from './Console.tsx'
import { Dialog, useSend } from './Wards.tsx'

type Status = 'asked' | 'sent' | 'there' | 'coming' | 'arrived' | 'cancelled'
type Call = { id: number; place: string; problem: string; phone: string; patient: string; urgent: boolean; status: Status; at: string; dueAt: string | null; condition: string; online: boolean; latitude: number | null; longitude: number | null; ambulance: string | null; since: string }
type Data = { calls: Call[]; ended: Call[]; ambulances: { id: number; name: string; out: boolean }[] }
const STEPS: [Status, string][] = [['asked', 'Called'], ['sent', 'Sent'], ['there', 'With the patient'], ['coming', 'Coming here'], ['arrived', 'Arrived']]
const clock = (at: string) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const useNow = () => { const [now, set] = useState(Date.now); useEffect(() => { const t = setInterval(() => set(Date.now()), 15_000); return () => clearInterval(t) }, []); return now }
const due = (at: string | null, now: number) => { if (!at) return ''; const m = Math.round((Date.parse(at) - now) / 60_000); return m > 0 ? `in ${m} min` : 'any moment now' }

export function Ambulances() {
  const { data, error, reload } = useLive<Data>('/ambulances', [HOUSE])
  const { problem, send } = useSend(reload)
  const [sending, setSending] = useState<Call | null>(null)
  const [coming, setComing] = useState<Call | null>(null)
  const [cancelling, setCancelling] = useState<Call | null>(null)
  const now = useNow()
  if (!data) return <p>{error || 'Loading…'}</p>
  const free = data.ambulances.filter((a) => !a.out)
  const step = (c: Call, body: object) => send(`/ambulances/${c.id}/step`, body)
  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget, f = Object.fromEntries(new FormData(form))
    if (await send('/ambulances', { ...f, urgent: f.urgent === 'on' })) form.reset()
  }
  return (
    <div className="wards ambulances">
      <div className="title"><div><h1>Ambulances</h1><p>{free.length ? `${free.map((a) => a.name).join(' and ')} ${free.length === 1 ? 'is' : 'are'} free` : data.ambulances.length ? 'Every ambulance is out' : 'No ambulances are set up'}. Patients who arrive join the emergency queue by themselves.</p></div></div>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <div className="calls">
        <section><h2>Now ({data.calls.length})</h2>
          {!data.calls.length && <p>Nobody is waiting for an ambulance.</p>}
          <ul>{data.calls.map((c) => { const at = STEPS.findIndex(([s]) => s === c.status); return (
            <li key={c.id} className={c.urgent ? 'call urgent' : 'call'}>
              <div className="call-head"><h3>{c.problem}</h3>{c.urgent && <em>Urgent</em>}{c.online && <span className="online">Asked on the website</span>}</div>
              <p>{c.place}{c.patient && `. ${c.patient}`}{c.phone && <>. <a href={`tel:${c.phone.replace(/\s/g, '')}`} dir="ltr">{c.phone}</a></>}{c.ambulance && `. ${c.ambulance}`}{c.status === 'coming' && <strong>. Here {due(c.dueAt, now)}</strong>}</p>{c.condition && <p>{c.condition}</p>}
              {c.online && c.status === 'asked' && <p>Call back to check before you send an ambulance.</p>}
              {c.latitude !== null && <p><a href={`https://www.google.com/maps/search/?api=1&query=${c.latitude},${c.longitude}`} target="_blank" rel="noreferrer">Open the exact place on a map</a></p>}
              <ol aria-label={`${STEPS[at][1]} since ${clock(c.since)}`}>{STEPS.map(([s, name], i) => <li key={s} className={i < at ? 'past' : i === at ? 'now' : ''}>{name}{i === at && <small>{clock(c.since)}</small>}</li>)}</ol>
              <div className="actions">
                {c.status === 'asked' && <button className="primary" disabled={!free.length} onClick={() => free.length === 1 ? step(c, { to: 'sent', ambulanceId: free[0].id }) : setSending(c)}>{free.length === 1 ? `Send ${free[0].name}` : free.length ? 'Send an ambulance' : 'No ambulance is free'}</button>}
                {c.status === 'sent' && <button className="primary" onClick={() => step(c, { to: 'there' })}>They’re with the patient</button>}
                {c.status === 'there' && <button className="primary" onClick={() => setComing(c)}>Coming to the hospital</button>}
                {c.status === 'coming' && <><button className="primary" onClick={() => step(c, { to: 'arrived' })}>Arrived</button><button onClick={() => setComing(c)}>Change the time</button></>}
                {c.status !== 'coming' && <button className="plain" onClick={() => setCancelling(c)}>Cancel</button>}
              </div></li>) })}</ul>
          {data.ended.length > 0 && <details><summary>Last 24 hours ({data.ended.length})</summary><ul className="rows">{data.ended.map((c) => <li key={c.id}><span><strong>{c.problem}</strong><small>{c.place}. {c.status === 'arrived' ? 'Arrived' : 'Cancelled'} {clock(c.since)}{c.ambulance && `, ${c.ambulance}`}</small></span></li>)}</ul></details>}
        </section>
        <section><h2>New call</h2><form className="stack" onSubmit={add}>
          <label>What happened?<input name="problem" required minLength={3} maxLength={300} autoComplete="off" /></label><label>Where are they?<input name="place" required minLength={3} maxLength={160} autoComplete="off" /></label>
          <label>Caller’s phone<input name="phone" type="tel" maxLength={30} autoComplete="off" /></label><label>Patient’s name, if known<input name="patient" maxLength={80} autoComplete="off" /></label><label className="check"><input type="checkbox" name="urgent" />Life may be in danger</label><button className="primary">Add call</button></form></section>
      </div>
      {sending && <Dialog title="Which ambulance?" action="Send it" onClose={() => setSending(null)} onSend={async (f) => { try { await api(`/ambulances/${sending.id}/step`, { to: 'sent', ambulanceId: Number(f.ambulance) }); void reload(); return null } catch (e) { return (e as Error).message } }}>
        <p>{sending.problem}, {sending.place}</p><label>Ambulance<select name="ambulance">{free.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label></Dialog>}
      {coming && <Dialog title="Coming to the hospital" action="Tell emergency" onClose={() => setComing(null)} onSend={async (f) => { try { await api(`/ambulances/${coming.id}/step`, { to: 'coming', minutes: Number(f.minutes), condition: f.condition }); void reload(); return null } catch (e) { return (e as Error).message } }}>
        <label>Minutes until they arrive<input name="minutes" type="number" min={1} max={240} required defaultValue={10} autoFocus /></label><label>How are they? (optional)<input name="condition" maxLength={300} defaultValue={coming.condition} placeholder="Awake, breathing well" autoComplete="off" /></label></Dialog>}
      {cancelling && <Confirm title="Cancel this call?" text={`${cancelling.problem}, ${cancelling.place}. ${cancelling.ambulance ? `${cancelling.ambulance} becomes free.` : 'No ambulance is sent.'}`} yes="Cancel call" no="Keep it" onClose={() => setCancelling(null)} onYes={async () => { await step(cancelling, { to: 'cancelled' }); setCancelling(null) }} />}
    </div>
  )
}

/** The emergency team sees who is being brought in, before they're in the queue. */
export function OnTheWay() {
  const { data } = useLive<Call[]>('/ambulances/coming', [HOUSE])
  const now = useNow()
  if (!data?.length) return null
  return <section className="incoming"><h2>Coming by ambulance</h2><ul>{data.map((c) => <li key={c.id}><strong>{c.status === 'coming' ? `Here ${due(c.dueAt, now)}` : 'Not on the road yet'}</strong><span>{c.problem}{c.condition && `. ${c.condition}`}<small>{[c.patient, c.ambulance].filter(Boolean).join(', ')}</small></span></li>)}</ul></section>
}
