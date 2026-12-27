/** @jsxImportSource ./say */
import { useState, type FormEvent } from 'react'
import { Editor } from './Admin.tsx'
import { api, useLive, WARDS } from './api.ts'

type Bed = { id?: number; name: string }
type Branch = { id: number; name: string }
type Ward = { id: number; branchId: number; name: string; location: string; visitFrom: string; visitTo: string; visitors: number; beds: Bed[] }
type Thing = { id: number; kind: 'theatre' | 'equipment'; name: string }
const KINDS = { theatre: ['Operating theatres', 'Add a theatre'], equipment: ['Theatre equipment', 'Add equipment'] } as const

export function WardSetup() {
  const { data, error, reload } = useLive<{ wards: Ward[]; things: Thing[]; branches: Branch[] }>('/admin/wards', [WARDS])
  const [editing, setEditing] = useState<Ward | 'new' | null>(null)
  const [problem, setProblem] = useState('')
  if (!data) return <p>{error || 'Loading…'}</p>
  const run = async (work: Promise<unknown>) => { setProblem(''); try { await work; await reload(); return true } catch (e) { setProblem((e as Error).message); return false } }
  async function add(e: FormEvent<HTMLFormElement>, kind: Thing['kind']) {
    e.preventDefault()
    const form = e.currentTarget
    if (await run(api('/admin/theatre-things', { kind, name: new FormData(form).get('name') }))) form.reset()
  }
  return (
    <div className="admin">
      <h1>Wards and theatres</h1>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <div className="heading"><h2>Wards</h2><button onClick={() => setEditing('new')}>Add ward</button></div>
      {data.wards.length ? <div className="scroll"><table><thead><tr><th>Name</th><th>Beds</th><th>Visiting</th><th>Visitors at once</th><th /></tr></thead>
        <tbody>{data.wards.map((w) => <tr key={w.id}><th scope="row">{w.name}<small>{data.branches.length > 1 && `${data.branches.find((b) => b.id === w.branchId)?.name}, `}{w.location}</small></th><td>{w.beds.length}</td><td>{w.visitFrom} to {w.visitTo}</td><td>{w.visitors} for each patient</td><td><button aria-label={`Edit ${w.name}`} onClick={() => setEditing(w)}>Edit</button></td></tr>)}</tbody></table></div> : <p>No wards yet.</p>}
      <div className="pair">{(['theatre', 'equipment'] as const).map((kind) => <section key={kind}><h2>{KINDS[kind][0]}</h2>
        <ul className="rows">{data.things.filter((t) => t.kind === kind).map((t) => <li key={t.id}><strong>{t.name}</strong><button className="plain" aria-label={`Remove ${t.name}`} onClick={() => run(api(`/admin/theatre-things/${t.id}`, {}, 'DELETE'))}>Remove</button></li>)}</ul>
        <form className="row-form" onSubmit={(e) => add(e, kind)}><label>Name<input name="name" required minLength={2} maxLength={80} autoComplete="off" /></label><button>{KINDS[kind][1]}</button></form></section>)}</div>
      {editing && <WardForm branches={data.branches} item={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload() }} />}
    </div>
  )
}

function WardForm({ item, branches, onClose, onSaved }: { item?: Ward; branches: Branch[]; onClose: () => void; onSaved: () => void }) {
  const [beds, setBeds] = useState<Bed[]>(item?.beds ?? [{ name: 'Bed 1' }])
  return (
    <Editor noun="ward" name={item?.name} path="wards" id={item?.id} warning="Past stays keep its name." onClose={onClose} onSaved={onSaved}
      read={(f) => ({ name: f.get('name'), location: f.get('location'), branchId: Number(f.get('branchId')) || null, visitFrom: f.get('visitFrom'), visitTo: f.get('visitTo'), visitors: Number(f.get('visitors')), beds })}>
      <label>Name<input name="name" required minLength={2} defaultValue={item?.name} /></label>
      {branches.length > 1 && <label>Branch<select name="branchId" defaultValue={item?.branchId}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
      <label>Location<input name="location" required placeholder="Second floor" defaultValue={item?.location} /></label>
      <div className="row-form"><label>Visiting starts<input name="visitFrom" type="time" required defaultValue={item?.visitFrom ?? '14:00'} /></label><label>Visiting ends<input name="visitTo" type="time" required defaultValue={item?.visitTo ?? '20:00'} /></label><label>Visitors at once<input name="visitors" type="number" min={0} max={10} required defaultValue={item?.visitors ?? 2} /></label></div>
      <fieldset><legend>Beds</legend>
        {beds.map((b, i) => <div className="row" key={b.id ?? `new-${i}`}><input aria-label={`Name of bed ${i + 1}`} required maxLength={30} value={b.name} onChange={(e) => setBeds((all) => all.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />{beds.length > 1 && <button type="button" aria-label={`Remove ${b.name || `bed ${i + 1}`}`} onClick={() => setBeds((all) => all.filter((_, j) => j !== i))}>Remove</button>}</div>)}
        <button type="button" onClick={() => setBeds((all) => [...all, { name: `Bed ${all.length + 1}` }])}>Add bed</button></fieldset>
    </Editor>
  )
}
