/** @jsxImportSource ./say/page */
import { useState } from 'react'
import { Editor } from './Admin.tsx'
import { api, dayName, HOUSE, useLive } from './api.ts'
import type { Equipment } from './Upkeep.tsx'
import { useSend } from './Wards.tsx'

type Medicine = { id: number; name: string; supplierId: number | null; supplier: string | null; reorderAt: number; reorderTo: number; packs: number }
type Supplier = { id: number; name: string; phone: string; email: string }
type Data = { medicines: Medicine[]; suppliers: Supplier[]; equipment: Equipment[]; ambulances: { id: number; name: string }[]; tests: { key: string; name: string }[]; things: { id: number; name: string }[] }
type Editing = { kind: 'medicine'; item?: Medicine } | { kind: 'supplier'; item?: Supplier } | { kind: 'equipment'; item?: Equipment }

/** What the hospital keeps and uses. Day-to-day work with it is on the stock and repairs pages. */
export function Supplies() {
  const { data, error, reload } = useLive<Data>('/admin/supplies', [HOUSE])
  const { problem, send } = useSend(reload)
  const [editing, setEditing] = useState<Editing | null>(null)
  if (!data) return <p>{error || 'Loading…'}</p>
  const close = { onClose: () => setEditing(null), onSaved: () => { setEditing(null); void reload() } }
  const edit = (name: string, e: Editing) => <button aria-label={`Edit ${name}`} onClick={() => setEditing(e)}>Edit</button>
  return (
    <div className="admin">
      <h1>Medicines and equipment</h1>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <div className="heading"><h2>Medicines</h2><button onClick={() => setEditing({ kind: 'medicine' })}>Add medicine</button></div>
      <p>Doctors can prescribe anything. Wayline counts only the medicines listed here, when the name matches.</p>
      {data.medicines.length > 0 && <div className="scroll next"><table><thead><tr><th>Name</th><th>Supplier</th><th>Order when</th><th>Fill up to</th><th /></tr></thead><tbody>{data.medicines.map((m) => <tr key={m.id}><th scope="row">{m.name}</th><td>{m.supplier ?? 'None yet'}</td><td>{m.reorderAt} left</td><td>{m.reorderTo} packs</td><td>{edit(m.name, { kind: 'medicine', item: m })}</td></tr>)}</tbody></table></div>}
      <div className="heading"><h2>Suppliers</h2><button onClick={() => setEditing({ kind: 'supplier' })}>Add supplier</button></div>
      {data.suppliers.length ? <div className="scroll"><table><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th /></tr></thead><tbody>{data.suppliers.map((s) => <tr key={s.id}><th scope="row">{s.name}</th><td>{s.phone}</td><td>{s.email}</td><td>{edit(s.name, { kind: 'supplier', item: s })}</td></tr>)}</tbody></table></div> : <p>No suppliers yet.</p>}
      <div className="heading"><h2>Equipment</h2><button onClick={() => setEditing({ kind: 'equipment' })}>Add equipment</button></div>
      {data.equipment.length ? <div className="scroll"><table><thead><tr><th>Name</th><th>Serviced</th><th>Next service</th><th>Needed for</th><th /></tr></thead><tbody>{data.equipment.map((e) => <tr key={e.id}><th scope="row">{e.name}<small>{e.place}</small></th><td>{e.serviceMonths ? e.serviceMonths === 1 ? 'Every month' : `Every ${e.serviceMonths} months` : 'Never'}</td><td>{e.serviceDue ? dayName(e.serviceDue, { day: 'numeric', month: 'short', year: 'numeric' }) : 'None'}</td><td className="wrap">{[...e.testNames, ...(e.thingId ? ['Operations'] : [])].join(', ') || 'Nothing special'}</td><td>{edit(e.name, { kind: 'equipment', item: e })}</td></tr>)}</tbody></table></div> : <p>No equipment yet.</p>}
      <h2>Ambulances</h2>
      <ul className="rows">{data.ambulances.map((a) => <li key={a.id}><strong>{a.name}</strong><button className="plain" aria-label={`Remove ${a.name}`} onClick={() => send(`/admin/ambulances/${a.id}`, {}, 'DELETE')}>Remove</button></li>)}</ul>
      <form className="row-form next" onSubmit={async (e) => { e.preventDefault(); const form = e.currentTarget; if (await send('/admin/ambulances', { name: new FormData(form).get('name') })) form.reset() }}><label>Name<input name="name" required minLength={2} maxLength={40} autoComplete="off" /></label><button>Add ambulance</button></form>
      {editing?.kind === 'medicine' && <Editor {...close} noun="medicine" name={editing.item?.name} path="medicines" id={editing.item?.id} warning="The record of what was given is kept."
        read={(f) => ({ name: f.get('name'), supplierId: Number(f.get('supplier')) || null, reorderAt: Number(f.get('reorderAt')), reorderTo: Number(f.get('reorderTo')) })}>
        <label>Name and strength<input name="name" required minLength={2} maxLength={120} placeholder="Paracetamol 500 mg" defaultValue={editing.item?.name} /><small>Written as doctors prescribe it.</small></label>
        <label>Supplier<select name="supplier" defaultValue={editing.item?.supplierId ?? ''}><option value="">None yet</option>{data.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <div className="row-form"><label>Order when this many are left<input name="reorderAt" type="number" min={0} max={9999} required defaultValue={editing.item?.reorderAt ?? 10} /></label><label>Fill up to<input name="reorderTo" type="number" min={1} max={10000} required defaultValue={editing.item?.reorderTo ?? 40} /></label></div></Editor>}
      {editing?.kind === 'supplier' && <Editor {...close} noun="supplier" name={editing.item?.name} path="suppliers" id={editing.item?.id} warning="Their medicines will have no supplier." read={(f) => ({ name: f.get('name'), phone: f.get('phone'), email: f.get('email') })}>
        <label>Name<input name="name" required minLength={2} defaultValue={editing.item?.name} /></label><label>Phone<input name="phone" type="tel" maxLength={40} defaultValue={editing.item?.phone} /></label><label>Email<input name="email" type="email" maxLength={120} defaultValue={editing.item?.email} /></label></Editor>}
      {editing?.kind === 'equipment' && <Editor {...close} noun="equipment" name={editing.item?.name} path="equipment" id={editing.item?.id} warning="Its open repairs are cancelled."
        read={(f) => ({ name: f.get('name'), place: f.get('place'), serviceMonths: Number(f.get('serviceMonths')) || null, serviceDue: f.get('serviceDue') || null, tests: f.getAll('tests'), thingId: Number(f.get('thing')) || null })}>
        <label>Name<input name="name" required minLength={2} maxLength={80} defaultValue={editing.item?.name} /></label><label>Where it’s kept<input name="place" required minLength={2} maxLength={80} defaultValue={editing.item?.place} /></label>
        <div className="row-form"><label>Months between services<input name="serviceMonths" type="number" min={1} max={120} defaultValue={editing.item?.serviceMonths ?? ''} /></label><label>Next service<input name="serviceDue" type="date" defaultValue={editing.item?.serviceDue ?? ''} /></label></div><small>Leave both empty if it needs no service.</small>
        <label>In the theatre plan as<select name="thing" defaultValue={editing.item?.thingId ?? ''}><option value="">Not used in theatres</option>{data.things.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <details><summary>Tests that need it</summary><fieldset><legend className="sr">Tests</legend>{data.tests.map((t) => <label key={t.key} className="check"><input type="checkbox" name="tests" value={t.key} defaultChecked={editing.item?.tests.includes(t.key)} />{t.name}</label>)}</fieldset></details></Editor>}
    </div>
  )
}
