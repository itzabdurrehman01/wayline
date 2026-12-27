// Opened by a medicine supplier from the link in their email. No login.
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { api } from './api.ts'
import { Icon, useDemo } from './ui.tsx'

type Shown = { number: string; status: 'ordered' | 'received' | 'closed'; at: string; supplier: string; branch: string; branchAddress: string; branchPhone: string; hospital: string; phone: string; lines: { name: string; packs: number; received: number }[]; answeredAt: string | null; expectedOn: string | null; answer: string }
const long = (day: string) => new Date(`${day.slice(0, 10)}T12:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function SupplierOrder() {
  const { code } = useParams(), demo = useDemo()
  const [o, setO] = useState<Shown | null>(null), [error, setError] = useState(''), [wrong, setWrong] = useState('')
  const [can, setCan] = useState(true), [changing, setChanging] = useState(false), [busy, setBusy] = useState(false)
  const load = useCallback(() => api<Shown>(`/supplier-order/${code}`).then(setO).catch((e) => setError(e.message)), [code])
  useEffect(() => { document.title = 'Order from a hospital'; void load() }, [load])
  if (!o) return <main className="center letter-page">{error ? <div className="calm-state"><Icon name="box" size={28} /><p><strong>This order can’t be opened.</strong>{error}</p></div> : <p>Opening the order…</p>}</main>
  return <main className="letter-page">{demo && <p className="demo-note">This is a public demo. The hospital and supplier are invented.</p>}
    <article className="summary"><header><h1>Order {o.number}</h1><p>{[o.hospital, o.phone].filter(Boolean).join(', ')}</p></header>
      <p>To <strong>{o.supplier}</strong></p><p>Deliver to <strong>{o.branch}</strong>{[o.branchAddress, o.branchPhone].filter(Boolean).map((x) => `, ${x}`)}</p>
      <table><thead><tr><th>Medicine</th><th>Packs ordered</th><th>Delivered</th></tr></thead><tbody>{o.lines.map((l) => <tr key={l.name}><th scope="row">{l.name}</th><td>{l.packs}</td><td>{l.received}</td></tr>)}</tbody></table>
      <div className="actions no-print"><button onClick={() => print()}>Print order</button></div></article>
    {o.answeredAt && <section className="supplier-answer" role="status"><h2>{o.expectedOn ? `You’ll deliver it on ${long(o.expectedOn)}` : 'You can’t supply this order'}</h2>{o.answer && <p>{o.answer}</p>}{o.status === 'ordered' && !changing && <button className="no-print" onClick={() => { setChanging(true); setCan(!!o.expectedOn) }}>Change your answer</button>}</section>}
    {o.status !== 'ordered' ? <p>This order is finished. Nothing more is needed.</p> : (!o.answeredAt || changing) && <form className="no-print scan-form reply" onSubmit={async (e) => {
      e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)); setBusy(true); setWrong('')
      try { await api(`/supplier-order/${code}`, can ? { can, expectedOn: f.day, note: f.note } : { can, note: f.note }); await load(); setChanging(false) } catch (x) { setWrong((x as Error).message) }
      setBusy(false)
    }}><h2>Can you supply it?</h2>
      <div className="segments" role="group" aria-label="Can you supply it?"><button type="button" aria-pressed={can} onClick={() => setCan(true)}>Yes</button><button type="button" aria-pressed={!can} onClick={() => setCan(false)}>No</button></div>
      {can && <label>Delivery day<input name="day" type="date" required min={iso(new Date())} defaultValue={o.expectedOn?.slice(0, 10)} /></label>}
      <label>{can ? 'Anything the hospital should know? (optional)' : 'Why not?'}<textarea name="note" rows={3} required={!can} minLength={can ? undefined : 3} maxLength={500} defaultValue={o.answer} /></label>
      {wrong && <p className="error" role="alert">{wrong}</p>}<button className="primary" disabled={busy}>Send answer</button></form>}
  </main>
}
