/** @jsxImportSource ./say/page */
import { useState, type FormEvent } from 'react'
import { api, useLive, WARDS } from './api.ts'

type Patient = { id: number; name: string; ward: string; bed: string; visitFrom: string; visitTo: string; open: boolean; most: number; here: number }
type Pass = { id: number; number: string; name: string; reason: string; at: string; until: string; patient: string; ward: string | null; location: string; bed: string; over: boolean }
const clock = (at: string) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** Reception sees who is on which ward, and nothing about their health. */
export function Visitors() {
  const { data, error, reload } = useLive<{ patients: Patient[]; passes: Pass[] }>('/staff/visitors', [WARDS])
  const [text, setText] = useState('')
  const [chosen, setChosen] = useState<number | null>(null)
  const [given, setGiven] = useState<Pass | null>(null)
  const [problem, setProblem] = useState('')
  if (!data) return <p>{error || 'Loading…'}</p>
  const p = data.patients.find((x) => x.id === chosen)
  const found = data.patients.filter((x) => `${x.name} ${x.ward}`.toLowerCase().includes(text.trim().toLowerCase()))
  async function give(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setProblem('')
    try { setGiven(await api<Pass>('/staff/visitors', { stayId: p!.id, ...Object.fromEntries(new FormData(e.currentTarget)) })); setChosen(null); setText(''); await reload() } catch (err) { setProblem((err as Error).message) }
  }
  async function back(id: number) {
    setProblem('')
    try { await api(`/staff/visitors/${id}/back`, {}) } catch (err) { setProblem((err as Error).message) }
    if (given?.id === id) setGiven(null)
    await reload()
  }
  return (
    <div className="wards visitors">
      <h1 className="no-print">Visitor passes</h1>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <div className="pair">
        <section className="no-print"><h2>Give a pass</h2>
          {p ? <form className="stack" onSubmit={give}>
            <p className="known"><span><strong>{p.name}</strong>{p.ward}, {p.bed}</span><button type="button" className="plain" onClick={() => { setChosen(null); setProblem('') }}>Change</button></p>
            <p>{p.here} of {p.most} visitors here now. Visiting hours are {p.visitFrom} to {p.visitTo}.</p>
            <label>Visitor’s name<input name="name" required minLength={2} maxLength={80} autoComplete="off" autoFocus /></label>
            {!p.open && <label>Reason for visiting outside hours<input name="reason" required maxLength={200} autoComplete="off" /><small>The pass lasts one hour.</small></label>}
            <button className="primary" disabled={p.here >= p.most}>{p.here >= p.most ? 'No more visitors now' : 'Give pass'}</button>
          </form> : <>
            <label>Who are they visiting?<input value={text} onChange={(e) => setText(e.target.value)} placeholder="Patient name or ward" autoComplete="off" /></label>
            <ul className="rows">{found.map((x) => <li key={x.id}><span><strong>{x.name}</strong><small>{x.ward}, {x.bed}. {x.here} of {x.most} visitors here</small></span><button aria-label={`Give a pass for ${x.name}`} onClick={() => { setChosen(x.id); setGiven(null) }}>Give pass</button></li>)}</ul>
            {!found.length && <p>{data.patients.length ? 'Nobody on a ward matches.' : 'Nobody is staying on a ward.'}</p>}</>}
        </section>
        <section>
          {given && <><div className="slip pass"><small>Visitor pass</small><strong>{given.number}</strong><p><b>{given.name}</b><br />visiting {given.patient}<br />{given.ward}, {given.location.toLowerCase()}, {given.bed}</p><p>Until {clock(given.until)}</p></div><button className="no-print" onClick={() => print()}>Print pass</button></>}
          <div className="no-print"><h2>Passes not back yet ({data.passes.length})</h2>
            {data.passes.length ? <ul className="rows">{data.passes.map((v) => <li key={v.id}><span><strong>{v.name}</strong><small>{v.number}, visiting {v.patient}{v.ward && `, ${v.ward}`}. {v.over ? 'Time was up at' : 'Until'} {clock(v.until)}{v.reason && `. ${v.reason}`}</small>{v.over && <em className="error">Should have left</em>}</span><button aria-label={`${v.name} has left`} onClick={() => back(v.id)}>Pass back</button></li>)}</ul> : <p>No passes are out.</p>}</div>
        </section>
      </div>
    </div>
  )
}
