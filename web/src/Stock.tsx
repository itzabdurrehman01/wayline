/** @jsxImportSource ./say/page */
import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { api, dayName, HOUSE, useLive, type User } from './api.ts'
import { Confirm } from './Console.tsx'
import { useDemo, useHospital } from './ui.tsx'
import { Dialog, useSend } from './Wards.tsx'

type Batch = { id: number; number: string; expires: string; packs: number; expired: boolean; soon: boolean }
type Medicine = { kept: boolean; elsewhere: { branch: string; packs: number }[]; id: number; name: string; supplierId: number | null; supplier: string | null; reorderAt: number; reorderTo: number; packs: number; coming: number; batches: Batch[] }
type Order = { id: number; number: string; supplier: string; at: string; by: string; lines: number; packs: number; received: number; status: 'ordered' | 'received' | 'closed'; sentAt: string | null; answeredAt: string | null; expectedOn: string | null }
type Move = { id: number; at: string; change: number; kind: keyof typeof KINDS; note: string; medicine: string; number: string; by: string }
type Supplier = { id: number; name: string; phone: string; email: string }
type Line = { medicineId: number; name: string; supplierId: number | null; packs: number }
type StockData = { branch: number; branches: { id: number; name: string }[]; medicines: Medicine[]; orders: Order[]; moves: Move[]; suppliers: Supplier[]; suggestions: Line[] }

const KINDS = { received: 'Received', given: 'Given to a patient', counted: 'Counted', thrown: 'Thrown away', moved: 'Moved between branches' }
const STATUS = { ordered: 'Waiting for delivery', received: 'All here', closed: 'Closed, not all came' }
const packs = (n: number) => `${n} ${n === 1 ? 'pack' : 'packs'}`
const longDay = (day: string) => dayName(day, { day: 'numeric', month: 'short', year: 'numeric' })
const when = (at: string) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** How full the shelf is. The tick is the level to reorder at. */
const Shelf = ({ m }: { m: Medicine }) => <span className={`shelf${m.packs <= m.reorderAt ? ' low' : ''}`} aria-hidden="true"><b style={{ width: `${Math.min(100, m.packs / m.reorderTo * 100)}%` }} /><i style={{ left: `${m.reorderAt / m.reorderTo * 100}%` }} /></span>

export function StockRoom({ user }: { user: User }) {
  const [search, setSearch] = useSearchParams(), wanted = Number(search.get('branch')) || null
  const { data, error, reload } = useLive<StockData>(`/stock${wanted ? `?branch=${wanted}` : ''}`, [HOUSE])
  const { problem, send } = useSend(reload)
  const [moving, setMoving] = useState<{ m: Medicine; b: Batch } | null>(null)
  const [counting, setCounting] = useState<{ m: Medicine; b: Batch } | null>(null)
  const go = useNavigate()
  if (!data) return <p>{error || 'Loading…'}</p>
  const mine = user.role === 'staff' && user.can.includes('stock')
  const all = data.medicines.flatMap((m) => m.batches.map((b) => ({ m, b })))
  const attention = all.filter(({ b }) => b.expired || b.soon).sort((a, b) => a.b.expires.localeCompare(b.b.expires))
  const low = data.medicines.filter((m) => m.kept && m.packs <= m.reorderAt)
  const open = data.orders.filter((o) => o.status === 'ordered'), ended = data.orders.filter((o) => o.status !== 'ordered')
  return (
    <div className="wards stock">
      <div className="title"><div><h1>Medicine stock</h1><p>{data.medicines.length} medicines, {low.length} low, {all.filter(({ b }) => b.expired).length} expired. The batch that expires first is always given first.</p></div>
        {data.branches.length > 1 && <label>Branch<select value={data.branch} onChange={(e) => setSearch({ branch: e.target.value }, { replace: true })}>{data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}</div>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <div className="pair">
        <section><h2>To order</h2>
          {!data.suggestions.length && <p>Nothing needs ordering. Anything low is already on its way.</p>}
          {[...new Set(data.suggestions.map((s) => s.supplierId))].map((id) => {
            const supplier = data.suppliers.find((s) => s.id === id), lines = data.suggestions.filter((s) => s.supplierId === id)
            return <form key={id ?? 0} className="order" onSubmit={async (e) => {
              e.preventDefault()
              const f = new FormData(e.currentTarget)
              const made = await send('/stock/orders', { supplierId: id, branchId: data.branch, lines: lines.map((l) => ({ medicineId: l.medicineId, packs: Number(f.get(`m${l.medicineId}`)) })).filter((l) => l.packs > 0) })
              if (made) go(`/stock/orders/${made.id}`)
            }}>
              <h3>{supplier?.name ?? 'No supplier yet'}</h3>
              {lines.map((l) => { const m = data.medicines.find((m) => m.id === l.medicineId)!; return <label key={l.medicineId}><span><strong>{l.name}</strong><small>{m.packs ? `${packs(m.packs)} left` : 'None left'}</small></span><span className="row"><input name={`m${l.medicineId}`} type="number" min={0} max={10000} defaultValue={l.packs} disabled={!mine || !supplier} />packs</span></label> })}
              {!supplier ? <p>An administrator can choose who supplies these.</p> : mine && <button className="primary">Create order</button>}
            </form>
          })}
        </section>
        <section><h2>Expired or expiring soon</h2>
          {attention.length ? <ul className="rows">{attention.map(({ m, b }) => <li key={b.id}><span><strong>{m.name}</strong><small>{packs(b.packs)}, batch {b.number}</small>{b.expired ? <em>Expired {longDay(b.expires)}</em> : `Expires ${longDay(b.expires)}`}</span>
            {mine && b.expired && <button aria-label={`Throw away ${m.name}, batch ${b.number}`} onClick={() => send(`/stock/batches/${b.id}/throw`, { reason: 'Expired' })}>Thrown away</button>}</li>)}</ul> : <p>Nothing expires in the next 60 days.</p>}
          <h2 className="next">Orders on their way</h2>
          {open.length ? <ul className="rows">{open.map((o) => <li key={o.id}><span><strong>{o.number}, {o.supplier}</strong><small>{o.received} of {packs(o.packs)} here. Ordered {when(o.at)}</small>{o.expectedOn ? <small>Expected {longDay(o.expectedOn)}</small> : o.answeredAt ? <small className="error">The supplier can’t deliver it</small> : o.sentAt ? <small>Sent, no answer yet</small> : <small>Not sent yet</small>}</span><Link className="button" aria-label={`Open ${o.number}`} to={`/stock/orders/${o.id}`}>{mine ? 'Receive' : 'Open'}</Link></li>)}</ul> : <p>No orders are open.</p>}
          {ended.length > 0 && <details><summary>Finished in the last two weeks ({ended.length})</summary><ul className="rows">{ended.map((o) => <li key={o.id}><span><strong>{o.number}, {o.supplier}</strong><small>{STATUS[o.status]}</small></span><Link className="button" aria-label={`Open ${o.number}`} to={`/stock/orders/${o.id}`}>Open</Link></li>)}</ul></details>}
        </section>
      </div>
      <section><h2>All medicines</h2><div className="scroll"><table><thead><tr><th>Medicine</th><th>Can be given</th><th /><th>On its way</th><th>Batches</th></tr></thead>
        <tbody>{data.medicines.map((m) => <tr key={m.id}><th scope="row">{m.name}<small>{m.supplier ?? 'No supplier'}</small></th><td>{packs(m.packs)}{m.kept && m.packs <= m.reorderAt && <em>Low</em>}{m.elsewhere.map((x) => <small key={x.branch}>{packs(x.packs)} at {x.branch}</small>)}</td><td><Shelf m={m} /></td><td>{m.coming || 'None'}</td>
          <td><ul className="batches">{m.batches.map((b) => <li key={b.id}>{mine ? <button className="plain" aria-label={`Count batch ${b.number} of ${m.name}`} onClick={() => setCounting({ m, b })}>{b.number}</button> : b.number}<span>{b.packs}, {b.expired ? <em>expired</em> : longDay(b.expires)}</span>{mine && data.branches.length > 1 && !b.expired && <button className="plain" aria-label={`Move batch ${b.number} of ${m.name} to another branch`} onClick={() => setMoving({ m, b })}>Move</button>}</li>)}</ul></td></tr>)}</tbody></table></div></section>
      <details><summary>Latest changes</summary><div className="scroll"><table><thead><tr><th>Medicine</th><th>Change</th><th>Why</th><th>Who</th></tr></thead>
        <tbody>{data.moves.map((v) => <tr key={v.id}><th scope="row">{v.medicine}<small>Batch {v.number}, {when(v.at)}</small></th><td>{v.change > 0 ? `+${v.change}` : `−${-v.change}`}</td><td>{KINDS[v.kind]}{v.note && `: ${v.note}`}</td><td>{v.by}</td></tr>)}</tbody></table></div></details>
      {moving && <Dialog title={`Move ${moving.m.name}`} action="Move to the other shelf" onClose={() => setMoving(null)} onSend={async (f) => {
        try { await api(`/stock/batches/${moving.b.id}/move`, { packs: Number(f.packs), branchId: Number(f.branchId) }); void reload(); return null } catch (e) { return (e as Error).message }
      }}>
        <p>Batch {moving.b.number}, expires {longDay(moving.b.expires)}. {packs(moving.b.packs)} here.</p>
        <label>To<select name="branchId" required>{data.branches.filter((b) => b.id !== data.branch).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <label>Packs<input name="packs" type="number" min={1} max={moving.b.packs} required /></label>
      </Dialog>}
      {counting && <Dialog title={`Count ${counting.m.name}`} action="Save count" onClose={() => setCounting(null)} onSend={async (f) => {
        try { await api(`/stock/batches/${counting.b.id}/count`, { packs: Number(f.packs), reason: f.reason }); void reload(); return null } catch (e) { return (e as Error).message }
      }}>
        <p>Batch {counting.b.number}, expires {longDay(counting.b.expires)}. Wayline says {packs(counting.b.packs)}.</p>
        <label>Packs on the shelf<input name="packs" type="number" min={0} max={10000} required autoFocus /></label>
        <label>Why is it different?<input name="reason" required minLength={3} maxLength={200} placeholder="One box was damaged" autoComplete="off" /></label>
      </Dialog>}
    </div>
  )
}

type FullOrder = Order & { canSend: boolean; sentTo: string | null; answer: string;  branchId: number; branch: string; branchAddress: string; branchPhone: string; phone: string; email: string; lines: { medicineId: number; name: string; packs: number; received: number }[]; arrived: { id: number; at: string; packs: number; name: string; number: string; expires: string; by: string }[] }
/** The page to send to the supplier, and where a delivery is checked in. */
export function StockOrder({ user }: { user: User }) {
  const { id } = useParams()
  const { data: o, error, reload } = useLive<FullOrder>(`/stock/orders/${id}`, [HOUSE])
  const { problem, send } = useSend(reload)
  const [line, setLine] = useState<FullOrder['lines'][number] | null>(null)
  const [closing, setClosing] = useState(false), [link, setLink] = useState(''), [sending, setSending] = useState(false)
  const hospital = useHospital(), demo = useDemo()
  if (!o) return <p>{error || 'Loading…'}</p>
  const open = o.status === 'ordered', mine = user.role === 'staff' && user.can.includes('stock')
  return (
    <article className="summary">
      <div className="no-print actions"><Link className="button" to={`/stock?branch=${o.branchId}`}>Back to stock</Link>{open && mine && o.email && o.canSend && <button className={o.sentAt ? '' : 'primary'} disabled={sending} onClick={async () => { setSending(true); const made = await send(`/stock/orders/${o.id}/send`, {}); if (made?.link) setLink(made.link); setSending(false) }}>{sending ? 'Sending…' : o.sentAt ? 'Send again' : 'Send to supplier'}</button>}<button onClick={() => print()}>Print order</button>{open && mine && <button onClick={() => setClosing(true)}>The rest isn’t coming</button>}</div>
      <header><h1>Order {o.number}</h1><p>{[hospital?.name, hospital?.address, hospital?.phone].filter(Boolean).join(', ')}</p></header>
      <p>To <strong>{o.supplier}</strong><br />{[o.phone, o.email].filter(Boolean).join(', ')}</p><p>Deliver to <strong>{o.branch}</strong>{[o.branchAddress, o.branchPhone].filter(Boolean).map((x) => `, ${x}`)}</p><p>Ordered {when(o.at)} by {o.by}. {STATUS[o.status]}.</p>
      {(problem || error) && <p className="error no-print" role="alert">{problem || error}</p>}
      <table><thead><tr><th>Medicine</th><th>Ordered</th><th>Here</th><th className="no-print" /></tr></thead>
        <tbody>{o.lines.map((l) => <tr key={l.medicineId}><th scope="row">{l.name}</th><td>{l.packs}</td><td>{l.received}</td><td className="no-print">{open && mine && l.received < l.packs && <button aria-label={`Receive ${l.name}`} onClick={() => setLine(l)}>Receive</button>}</td></tr>)}</tbody></table>
      {o.arrived.length > 0 && <div className="no-print"><h2>Deliveries</h2><ul className="earlier">{o.arrived.map((a) => <li key={a.id}>{when(a.at)}: {packs(a.packs)} of {a.name}, batch {a.number}, expires {longDay(a.expires)}. {a.by}</li>)}</ul></div>}
      <div className="no-print order-post">
        {o.answeredAt ? <p><strong>{o.expectedOn ? `${o.supplier} will deliver it on ${longDay(o.expectedOn)}.` : `${o.supplier} can’t deliver this order.`}</strong>{o.answer && <><br />{o.answer}</>}</p>
          : o.sentAt ? <p>{demo ? `This is a demo, so no email went to ${o.sentTo}.` : `Sent to ${o.sentTo} on ${when(o.sentAt)}. No answer yet.`}</p>
          : open && <p>{!o.email ? 'This supplier has no email address. Print the order, or ask an administrator to add one.' : !o.canSend ? 'Email isn’t set up at this hospital. Print the order instead.' : 'Not sent yet. The supplier gets the list by email and can answer with a delivery day.'}</p>}
        {link && <p><a href={link} target="_blank" rel="noreferrer">See what the supplier sees</a></p>}</div>
      {closing && <Confirm title="Close this order?" text="What hasn’t come is no longer expected, so Wayline will suggest ordering it again." yes="Close order" no="Keep it open" onClose={() => setClosing(false)} onYes={async () => { await send(`/stock/orders/${o.id}/close`, {}); setClosing(false) }} />}
      {line && <Dialog title={`Receive ${line.name}`} action="Put in stock" onClose={() => setLine(null)} onSend={async (f) => {
        try { await api(`/stock/orders/${o.id}/receive`, { medicineId: line.medicineId, number: f.number, expires: f.expires, packs: Number(f.packs) }); void reload(); return null } catch (e) { return (e as Error).message }
      }}>
        <p>{packs(line.packs - line.received)} still to come. Both details are printed on the box.</p>
        <label>Batch number<input name="number" required maxLength={40} autoComplete="off" autoFocus /></label>
        <div className="row-form"><label>Expires<input name="expires" type="date" required /></label><label>Packs<input name="packs" type="number" min={1} max={line.packs - line.received} required defaultValue={line.packs - line.received} /></label></div>
      </Dialog>}
    </article>
  )
}
