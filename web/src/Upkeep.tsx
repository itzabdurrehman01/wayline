/** @jsxImportSource ./say/page */
import { useState } from 'react'
import { api, dayName, HOUSE, useLive, WARDS, type User } from './api.ts'
import { Dialog, useSend } from './Wards.tsx'

export type Equipment = { id: number; name: string; place: string; working: boolean; problem: string; serviceMonths: number | null; serviceDue: string | null; overdue: boolean | null; soon: boolean | null; tests: string[]; testNames: string[]; thingId: number | null; serviced: string | null }
type Job = { id: number; kind: 'repair' | 'cleaning'; what: string; place: string; equipment: string | null; bed: boolean; urgent: boolean; status: 'open' | 'taken' | 'done'; at: string; by: string | null; mine: boolean; takenBy: string | null; takenByMe: boolean; doneBy: string | null; doneAt: string | null; note: string }
const ago = (at: string) => { const m = Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 60_000)); return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} days ago` }

/** The support team's list, and where everyone else asks for something. */
export function Upkeep({ user }: { user: User }) {
  const { data, error, reload } = useLive<{ equipment: Equipment[]; jobs: Job[] }>('/upkeep', [HOUSE, WARDS])
  const { problem, send } = useSend(reload)
  const [asking, setAsking] = useState<{ kind: 'repair' | 'cleaning'; equipment?: Equipment } | null>(null)
  const [ending, setEnding] = useState<Job | null>(null)
  if (!data) return <p>{error || 'Loading…'}</p>
  const support = user.role === 'support', open = data.jobs.filter((j) => j.status !== 'done'), done = data.jobs.filter((j) => j.status === 'done')
  const row = (j: Job) => <li key={j.id} className={j.urgent ? 'urgent' : ''}><span><strong>{j.equipment ? `${j.equipment}: ${j.what.toLowerCase()}` : j.what}</strong><small>{j.place}. {j.by ? `Asked by ${j.by}, ` : 'Empty bed, '}{ago(j.at)}</small>{j.urgent && <em>Urgent</em>}{j.takenBy && ` ${j.takenByMe ? 'You are' : `${j.takenBy} is`} on it`}</span>
    <span className="acts">{!j.bed && (support || j.mine || user.role === 'admin') && <button className="plain" aria-label={`Cancel ${j.what}`} onClick={() => send(`/upkeep/jobs/${j.id}/cancel`, {})}>Cancel</button>}
      {support && j.status === 'open' && <button aria-label={`Take ${j.what}, ${j.place}`} onClick={() => send(`/upkeep/jobs/${j.id}/take`, {})}>I’ll do it</button>}
      {support && <button className={j.takenByMe ? 'primary' : ''} aria-label={`${j.what}, ${j.place} is done`} onClick={() => j.bed ? send(`/upkeep/jobs/${j.id}/done`, {}) : setEnding(j)}>Done</button>}</span></li>
  const part = (title: string, list: Job[], none: string) => <section><h2>{title} ({list.length})</h2>{list.length ? <ul className="rows jobs">{list.map(row)}</ul> : <p>{none}</p>}</section>
  return (
    <div className="wards">
      <div className="title"><div><h1>Repairs and cleaning</h1><p>{support ? 'Urgent work first, then the oldest. A bed can be used again as soon as you mark it done.' : 'Ask the support team for a repair or cleaning, and see how far they are.'}</p></div>
        <button onClick={() => setAsking({ kind: 'cleaning' })}>Ask for cleaning</button><button className={support ? '' : 'primary'} onClick={() => setAsking({ kind: 'repair' })}>Report a problem</button></div>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <div className="pair">{part('Cleaning', open.filter((j) => j.kind === 'cleaning'), 'Nothing needs cleaning.')}{part('Repairs', open.filter((j) => j.kind === 'repair'), 'Nothing is waiting to be repaired.')}</div>
      <section><h2>Equipment</h2>{data.equipment.length ? <div className="scroll"><table><thead><tr><th>Name</th><th>State</th><th>Next service</th><th /></tr></thead>
        <tbody>{data.equipment.map((e) => <tr key={e.id}><th scope="row">{e.name}<small>{e.place}{e.testNames.length > 0 && `. Needed for ${e.testNames.length} ${e.testNames.length === 1 ? 'test' : 'tests'}`}</small></th>
          <td className="wrap">{e.working ? 'Working' : <><em>Out of order</em> {e.problem}</>}</td>
          <td>{e.serviceDue ? <>{dayName(e.serviceDue, { day: 'numeric', month: 'short', year: 'numeric' })}{e.overdue ? <em>Overdue</em> : e.soon && <small>Within two weeks</small>}</> : 'None planned'}</td>
          <td><span className="acts">{support && e.serviceDue && <button aria-label={`${e.name} was serviced today`} onClick={() => send(`/upkeep/equipment/${e.id}/serviced`, {})}>Serviced today</button>}<button className="plain" aria-label={`Report a problem with ${e.name}`} onClick={() => setAsking({ kind: 'repair', equipment: e })}>Report a problem</button></span></td></tr>)}</tbody></table></div> : <p>No equipment is listed yet. An administrator can add it.</p>}</section>
      {done.length > 0 && <details><summary>Finished in the last 24 hours ({done.length})</summary><ul className="rows">{done.map((j) => <li key={j.id}><span><strong>{j.equipment ? `${j.equipment}: ${j.what.toLowerCase()}` : j.what}</strong><small>{j.place}. {j.doneBy ? `${j.doneBy}, ` : ''}{j.doneAt && ago(j.doneAt)}{j.note && `. ${j.note}`}</small></span></li>)}</ul></details>}
      {asking && <Dialog title={asking.kind === 'cleaning' ? 'Ask for cleaning' : asking.equipment ? `Report a problem with ${asking.equipment.name}` : 'Report a problem'} action="Send to the support team" onClose={() => setAsking(null)} onSend={async (f) => {
        const equipmentId = asking.equipment?.id ?? (Number(f.equipment) || null)
        try { await api('/upkeep/jobs', { kind: asking.kind, what: f.what, place: f.place ?? '', equipmentId, urgent: f.urgent === 'on', broken: !!equipmentId && f.broken === 'on' }); void reload(); return null } catch (e) { return (e as Error).message }
      }}><AskFields kind={asking.kind} fixed={asking.equipment} equipment={data.equipment} /></Dialog>}
      {ending && <Dialog title={ending.what} action="It’s done" onClose={() => setEnding(null)} onSend={async (f) => { try { await api(`/upkeep/jobs/${ending.id}/done`, { note: f.note }); void reload(); return null } catch (e) { return (e as Error).message } }}>
        {ending.equipment && <p>{ending.equipment} can be used again once every repair for it is done.</p>}
        <label>What did you do? (optional)<input name="note" maxLength={200} autoComplete="off" autoFocus /></label></Dialog>}
    </div>
  )
}

function AskFields({ kind, fixed, equipment }: { kind: string; fixed?: Equipment; equipment: Equipment[] }) {
  const [chosen, setChosen] = useState(fixed?.id ?? 0)
  return <>
    {kind === 'repair' && !fixed && <label>Equipment<select name="equipment" value={chosen} onChange={(e) => setChosen(Number(e.target.value))}><option value={0}>Something else</option>{equipment.map((e) => <option key={e.id} value={e.id}>{e.name}, {e.place}</option>)}</select></label>}
    <label>{kind === 'cleaning' ? 'What needs cleaning?' : 'What’s wrong?'}<input name="what" required minLength={3} maxLength={200} autoComplete="off" autoFocus /></label>
    {!chosen && <label>Where is it?<input name="place" required maxLength={80} placeholder="Room 2" autoComplete="off" /></label>}
    {!!chosen && <label className="check"><input type="checkbox" name="broken" defaultChecked /><span>It can’t be used<small>Doctors are told until it’s repaired.</small></span></label>}
    <label className="check"><input type="checkbox" name="urgent" />Urgent</label>
  </>
}

/** Machines that are out of order, for whoever is about to rely on one. */
export const useOutages = () => useLive<{ id: number; name: string; problem: string; tests: string[] }[]>('/outages', [HOUSE]).data ?? []
