/** @jsxImportSource ./say/care */
import { useState } from 'react'
import { api, dayName, HOUSE, useLive, type User } from './api.ts'
import { Dialog, useSend } from './Wards.tsx'

export const GROUPS = ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+']
type Level = { group: string; free: number; soon: number; low: boolean }
type Ask = { id: number; bags: number; urgent: boolean; reason: string; status: 'asked' | 'ready' | 'given'; testedGroup: string | null; at: string; by: string; mine: boolean; numbers: string[] }
type Bag = { id: number; number: string; group: string; expires: string; state: 'free' | 'kept'; expired: boolean; soon: boolean }
type Bank = { levels: Level[]; requests: (Ask & { name: string; number: string; fileGroup: string | null; place: string | null })[]; bags: Bag[] }
const minus = (g: string) => g.replace('-', '−')
const bagsText = (n: number) => `${n} ${n === 1 ? 'bag' : 'bags'}`
const clock = (at: string) => new Date(at).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })

const Levels = ({ levels }: { levels: Level[] }) => <ul className="groups">{levels.map((l) => <li key={l.group} className={l.low ? 'low' : ''}><b>{minus(l.group)}</b><span>{l.free ? bagsText(l.free) : 'None'}</span>{l.low ? <em>Low</em> : l.soon > 0 && <small>{l.soon} expiring</small>}</li>)}</ul>

export function BloodBank() {
  const { data, error, reload } = useLive<Bank>('/blood', [HOUSE])
  const { problem, send } = useSend(reload)
  const [keeping, setKeeping] = useState<Bank['requests'][number] | null>(null)
  const [warning, setWarning] = useState('')
  if (!data) return <p>{error || 'Loading…'}</p>
  const asked = data.requests.filter((r) => r.status === 'asked'), ready = data.requests.filter((r) => r.status === 'ready')
  const who = (r: Bank['requests'][number]) => <span><strong>{r.name}, {r.number}</strong><small>{bagsText(r.bags)} for {r.by}{r.place && `, ${r.place}`}. {r.reason}. {clock(r.at)}</small>{r.urgent && <em>Urgent</em>}{r.numbers.length > 0 && <span>{r.numbers.map(minus).join(', ')}{!r.testedGroup && '. Not tested'}</span>}</span>
  return (
    <div className="wards blood">
      <h1>Blood bank</h1>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <section><Levels levels={data.levels} /></section>
      <div className="pair">
        <section><h2>Asked for ({asked.length})</h2>{asked.length ? <ul className="rows">{asked.map((r) => <li key={r.id}>{who(r)}<span className="acts"><button className="plain" aria-label={`Cancel blood for ${r.name}`} onClick={() => send(`/blood/requests/${r.id}/cancel`, {})}>Cancel</button><button className="primary" aria-label={`Choose bags for ${r.name}`} onClick={() => { setWarning(''); setKeeping(r) }}>Choose bags</button></span></li>)}</ul> : <p>Nobody is waiting for blood.</p>}</section>
        <section><h2>Kept for patients ({ready.length})</h2>{ready.length ? <ul className="rows">{ready.map((r) => <li key={r.id}>{who(r)}<span className="acts"><button aria-label={`Put back the bags for ${r.name}`} onClick={() => send(`/blood/requests/${r.id}/again`, {})}>Put back</button><button className="primary" aria-label={`Hand over the bags for ${r.name}`} onClick={() => send(`/blood/requests/${r.id}/hand-over`, {})}>Handed over</button></span></li>)}</ul> : <p>No bags are kept for anyone.</p>}</section>
      </div>
      <section><h2>Add a bag</h2><form className="row-form" onSubmit={async (e) => { e.preventDefault(); const form = e.currentTarget; if (await send('/blood/bags', Object.fromEntries(new FormData(form)))) { form.reset(); form.querySelector('input')?.focus() } }}>
        <label>Number on the bag<input name="number" required minLength={3} maxLength={30} autoComplete="off" /></label><label>Group<select name="group" required defaultValue=""><option value="" disabled>Choose</option>{GROUPS.map((g) => <option key={g} value={g}>{minus(g)}</option>)}</select></label><label>Expires<input name="expires" type="date" required /></label><button>Add bag</button></form></section>
      <details><summary>All bags ({data.bags.length})</summary><div className="scroll"><table><thead><tr><th>Number</th><th>Group</th><th>Expires</th><th>State</th><th /></tr></thead>
        <tbody>{data.bags.map((b) => <tr key={b.id}><th scope="row">{b.number}</th><td>{minus(b.group)}</td><td>{dayName(b.expires)}{b.expired ? <em>Expired</em> : b.soon && <small>Use first</small>}</td><td>{b.state === 'free' ? 'Free' : 'Kept'}</td><td>{b.state === 'free' && <button aria-label={`Throw away bag ${b.number}`} onClick={() => send(`/blood/bags/${b.id}/throw`, {})}>Thrown away</button>}</td></tr>)}</tbody></table></div></details>
      {keeping && <Dialog title={`Blood for ${keeping.name}`} action={warning ? 'I tested twice, keep the bags' : 'Keep the bags'} onClose={() => setKeeping(null)} onSend={async (f) => {
        try { const r = await api<{ saved: boolean; warning: string | null }>(`/blood/requests/${keeping.id}/keep`, { group: f.group === 'none' ? null : f.group, sure: !!warning }); void reload(); if (r.saved) return null; setWarning(r.warning!); return r.warning } catch (e) { setWarning(''); return (e as Error).message }
      }}>
        <p>{bagsText(keeping.bags)}. Wayline picks matching bags that expire first, and keeps them for this patient only.</p>
        <label>Group you’ve just tested<select name="group" required defaultValue="" onChange={() => setWarning('')}><option value="" disabled>Choose</option>{GROUPS.map((g) => <option key={g} value={g}>{minus(g)}</option>)}{keeping.urgent && <option value="none">No time to test. Give O−</option>}</select><small>Never copy it from the file.</small></label>
        <label className="check"><input type="checkbox" required />{keeping.urgent ? 'I’ve checked the name on the sample or request' : 'I’ve mixed samples of both, and they match'}</label>
      </Dialog>}
    </div>
  )
}

/** On a patient's page, for the doctor and nurses treating them. */
export function PatientBlood({ fileId, user }: { fileId: number; user: Pick<User, 'role'> }) {
  const { data, reload } = useLive<{ requests: Ask[]; levels: Level[] }>(`/care/files/${fileId}/blood`, [HOUSE])
  const { problem, send } = useSend(reload)
  const [asking, setAsking] = useState(false)
  if (!data) return null
  const active = data.requests.some((r) => r.status !== 'given')
  if (!data.requests.length && user.role !== 'staff') return null
  return (
    <section><h2>Blood</h2>
      {problem && <p className="error" role="alert">{problem}</p>}
      {data.requests.length > 0 && <ul className="items">{data.requests.map((r) => <li key={r.id}><span><strong>{bagsText(r.bags)}{r.urgent && ', urgent'}</strong>{r.reason}. {r.status === 'asked' ? 'The laboratory is choosing bags' : r.status === 'ready' ? `Ready to collect: ${r.numbers.map(minus).join(', ')}` : `Handed over: ${r.numbers.map(minus).join(', ')}`}</span>{r.mine && r.status !== 'given' && <button className="plain" onClick={() => send(`/blood/requests/${r.id}/cancel`, {})}>Cancel</button>}</li>)}</ul>}
      {user.role === 'staff' && !active && <button type="button" onClick={() => setAsking(true)}>Ask for blood</button>}
      {asking && <Dialog title="Ask for blood" action="Ask the laboratory" onClose={() => setAsking(false)} onSend={async (f) => { try { await api(`/care/files/${fileId}/blood`, { bags: Number(f.bags), reason: f.reason, urgent: f.urgent === 'on' }); void reload(); return null } catch (e) { return (e as Error).message } }}>
        <Levels levels={data.levels} />
        <label>Bags<input name="bags" type="number" min={1} max={10} defaultValue={2} required /></label><label>Reason<input name="reason" required minLength={3} maxLength={200} autoComplete="off" autoFocus /></label>
        <label className="check"><input type="checkbox" name="urgent" /><span>Urgent<small>If there’s no time to test, the laboratory can give O−.</small></span></label></Dialog>}
    </section>
  )
}
