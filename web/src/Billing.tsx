/** @jsxImportSource ./say/page */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { api, dayName, useLive, type Permission } from './api.ts'
import { useHospital } from './ui.tsx'

/** "Rs. 1,000", or "Rs. 1,000.50" when there are paisas. Other currencies keep their usual symbol and decimals. */
export function moneyText(cents: number, code: string) {
  if (code !== 'PKR') return new Intl.NumberFormat('en-US', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).format(cents / 100)
  const digits = cents % 100 ? 2 : 0
  return `${cents < 0 ? '-' : ''}Rs. ${new Intl.NumberFormat('en-PK', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Math.abs(cents) / 100)}`
}
let currency: Promise<string> | undefined
/** Shows cents as money in the hospital's currency. */
export function useMoney() {
  const [code, setCode] = useState('PKR')
  useEffect(() => { (currency ??= api<{ currency: string }>('/currency').then((c) => c.currency)).then(setCode).catch(() => { currency = undefined }) }, [])
  return (cents: number) => moneyText(cents, code)
}
/** "12.5" to 1250 without rounding surprises, or null if it isn't an amount. */
export function cents(text: string): number | null {
  const m = text.trim().replace(/,/g, '').match(/^(\d{1,7})(?:\.(\d{1,2}))?$/)
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null
}
const plain = (c: number) => (c / 100).toFixed(2)
const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
const clock = (at: string) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const billNumber = (id: number) => String(id).padStart(6, '0')
const METHODS = { cash: 'Cash', card: 'Card', online: 'Online (test)', transfer: 'Transfer' }
const Money = (p: { name: string; label: ReactNode; start?: string; autoFocus?: boolean; onType?: (v: string) => void }) => (
  <label>{p.label}<input name={p.name} inputMode="decimal" required autoComplete="off" pattern="[\d,]+(\.\d{1,2})?" title="An amount like 12.50" defaultValue={p.start} autoFocus={p.autoFocus} onChange={(e) => p.onType?.(e.target.value)} /></label>
)

type Row = { id: number; day: string; name: string; number: string | null; total: number; due: number; unpriced: number; stillHere: boolean }
type Bill = Row & {
  payerId: number | null; payer: string | null; payerPercent: number | null; policy: string; discount: number; payerShare: number; payerPaid: number; payerDue: number; paid: number
  charges: { id: number; kind: string; name: string; quantity: number; unitPrice: number | null; cancelled: boolean; cancelReason: string | null; cancelledBy: string | null }[]
  discounts: { id: number; amount: number; reason: string; by: string; cancelled: boolean }[]
  payments: { id: number; kind: 'payment' | 'refund'; payer: boolean; method: keyof typeof METHODS; amount: number; reason: string; by: string | null; at: string }[]
}
type Choices = { services: { id: number; kind: string; name: string; price: number }[]; payers: { id: number; name: string; percent: number }[] }
type Shift = { branches: { id: number; name: string }[]; open: { branch: string; id: number; openedAt: string; startCash: number } | null; last: { branchId: number; closedAt: string; expected: number; counted: number; note: string } | null }

const state = (b: Row, money: (c: number) => string) => b.unpriced ? 'Needs a price' : b.due > 0 ? `${money(b.due)} to pay` : b.due < 0 ? `${money(-b.due)} to give back` : 'Paid'

export function Cashier({ watch }: { watch: number[] }) {
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => { const t = setTimeout(() => setQuery(text.trim()), 250); return () => clearTimeout(t) }, [text])
  const { data, error } = useLive<Row[]>(`/billing/bills?q=${encodeURIComponent(query)}`, watch)
  const money = useMoney()
  const open = data?.filter((b) => b.due !== 0 || b.unpriced) ?? [], settled = data?.filter((b) => b.due === 0 && !b.unpriced) ?? []
  const row = (b: Row) => (
    <li key={b.id}><Link to={`/cashier/${b.id}`}><span><strong>{b.name}</strong><small>Bill {billNumber(b.id)}, {dayName(b.day)}{b.stillHere && ', visit not finished'}</small></span><b className={b.due || b.unpriced ? 'owing' : ''}>{state(b, money)}</b></Link></li>
  )
  return (
    <div className="cashier"><h1>Cashier</h1>
      <Drawer />
      <label>Find a bill<input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Name, hospital number or bill number" /></label>
      {error && <p className="error" role="alert">{error}</p>}
      {data && <><h2>To pay</h2>{open.length ? <ul className="bills">{open.map(row)}</ul> : <p>{query ? 'No unpaid bills match.' : 'Everyone has paid.'}</p>}
        {settled.length > 0 && <><h2>Paid</h2><ul className="bills">{settled.map(row)}</ul></>}</>}
    </div>
  )
}

function Drawer() {
  const { data, setData, reload } = useLive<Shift>('/billing/shift', [])
  const money = useMoney()
  const [closing, setClosing] = useState(false)
  const [expected, setExpected] = useState<number | null>(null)
  const [error, setError] = useState('')
  if (!data) return null
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    const value = cents(f.cash)
    if (value === null) return setError('Enter an amount like 12.50.')
    try {
      if (!closing) setData(await api<Shift>('/billing/shift', { startCash: value, ...(f.branchId && { branchId: Number(f.branchId) }) }))
      else {
        const r = await api<{ closed: boolean; expected: number }>('/billing/shift/close', { counted: value, note: f.note ?? '' })
        if (!r.closed) { setError(''); return setExpected(r.expected) }
        setClosing(false); setExpected(null); await reload()
      }
      setError('')
    } catch (err) { setError((err as Error).message) }
  }
  return (
    <section className="drawer" aria-label="Cash drawer">
      {data.open && !closing ? <><p><strong>Your cash drawer is open.</strong> Started {clock(data.open.openedAt)} with {money(data.open.startCash)}{data.branches.length > 1 && ` at ${data.open.branch}`}.</p><button onClick={() => { setClosing(true); setError('') }}>Close and count</button></>
        : <form key={String(closing)} onSubmit={submit}>
          <p><strong>{closing ? 'Count all the cash in the drawer.' : 'Open your cash drawer to take cash.'}</strong>{!closing && data.last && ` Last closed ${clock(data.last.closedAt)}${data.last.counted === data.last.expected ? ', and it matched.' : `, ${money(Math.abs(data.last.counted - data.last.expected))} ${data.last.counted < data.last.expected ? 'short' : 'over'}.`}`}</p>
          {!closing && data.branches.length > 1 && <label>Branch<select name="branchId" defaultValue={data.last?.branchId}>{data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
          <Money name="cash" label={closing ? 'Cash counted' : 'Cash in the drawer now'} onType={() => setExpected(null)} />
          {expected !== null && <div className="warning" role="alert"><strong>There should be {money(expected)}.</strong><label>Count again, or say why it’s different<input name="note" required maxLength={200} autoFocus /></label></div>}
          <div className="actions"><button className="primary">{closing ? 'Close drawer' : 'Open drawer'}</button>{closing && <button type="button" onClick={() => { setClosing(false); setExpected(null) }}>Cancel</button>}</div>
        </form>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}

/** A dialog that asks for a few details, then changes the bill. Stays open and explains if it can't. */
function Ask({ title, action, onClose, onSend, children }: { title: string; action: string; onClose: () => void; onSend: (f: Record<string, string>) => Promise<void>; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    try { await onSend(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>); onClose() } catch (err) { setError((err as Error).message); setBusy(false) }
  }
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="ask-title"><form onSubmit={submit}><h2 id="ask-title">{title}</h2>{children}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="button" onClick={() => dialog.current?.close()}>Cancel</button><button className="primary" disabled={busy}>{action}</button></div></form></dialog>
  )
}
const need = (text: string) => { const c = cents(text); if (c === null) throw new Error('Enter an amount like 12.50.'); return c }

type Asking = { what: 'item' | 'discount' | 'payer' | 'refund' | 'insurer' } | { what: 'price' | 'cancel'; id: number; name: string }
export function BillPage({ watch, can }: { watch: number[]; can: Permission[] }) {
  const mayChange = can.includes('discount')
  const id = Number(useParams().id)
  const { data: bill, setData, error } = useLive<Bill>(`/billing/bills/${id}`, watch)
  const [choices, setChoices] = useState<Choices | null>(null)
  const [asking, setAsking] = useState<Asking | null>(null)
  const key = useRef(newKey())
  const money = useMoney()
  useEffect(() => { api<Choices>('/billing/choices').then(setChoices).catch(() => {}) }, [])
  const [problem, setProblem] = useState('')
  if (!bill) return <p>{error || 'Loading…'}</p>
  const send = async (path: string, body?: unknown, method = 'POST') => { setData(await api<Bill>(`/billing/bills/${id}${path}`, body, method)); key.current = newKey(); setProblem('') }
  const live = bill.charges.filter((c) => !c.cancelled), gone = bill.charges.filter((c) => c.cancelled)
  const ways = (['cash', 'card', 'online'] as const).map((m) => [m, bill.payments.filter((p) => p.method === m).reduce((s, p) => s + (p.kind === 'payment' ? p.amount : -p.amount), 0)] as const).filter(([, left]) => left > 0)
  const close = () => setAsking(null)
  return (
    <div className="bill-page">
      <Link to="/cashier" className="back">Back to all bills</Link>
      <div className="title"><div><h1>{bill.name}</h1><p>Bill {billNumber(bill.id)}, visit on {dayName(bill.day)}{bill.number && `, ${bill.number}`}</p></div><Link className="button" to={`/cashier/${bill.id}/print`}>Print bill</Link></div>
      {bill.stillHere && <p>This visit isn’t finished, so more may be added.</p>}
      {(error || problem) && <p className="error" role="alert">{error || problem}</p>}
      <div className="columns">
        <section>
          <table className="lines"><thead><tr><th>Item</th><th>Amount</th><th><span className="sr">Change</span></th></tr></thead><tbody>
            {live.map((c) => <tr key={c.id}><th scope="row">{c.name}{c.quantity > 1 && ` × ${c.quantity}`}</th><td>{c.unitPrice === null ? !mayChange ? 'No price yet' : <button onClick={() => setAsking({ what: 'price', id: c.id, name: c.name })}>Set price</button> : money(c.unitPrice * c.quantity)}</td><td><button className="plain" aria-label={`Take off ${c.name}`} onClick={() => setAsking({ what: 'cancel', id: c.id, name: c.name })}>Take off</button></td></tr>)}
            {bill.discounts.filter((d) => !d.cancelled).map((d) => <tr key={`d${d.id}`}><th scope="row">Discount<small>{d.reason}, by {d.by}</small></th><td>−{money(d.amount)}</td><td>{mayChange && <button className="plain" aria-label={`Remove the discount for ${d.reason}`} onClick={() => send(`/discounts/${d.id}`, undefined, 'DELETE').catch((e) => setProblem(e.message))}>Take off</button>}</td></tr>)}
          </tbody></table>
          <div className="actions"><button onClick={() => setAsking({ what: 'item' })}>Add an item</button>{mayChange && <button onClick={() => setAsking({ what: 'discount' })}>Give a discount</button>}<button onClick={() => setAsking({ what: 'insurer' })} disabled={bill.payerPaid > 0}>{bill.payer ? 'Change insurer' : 'Add an insurer'}</button></div>
          {gone.length > 0 && <details><summary>Taken off ({gone.length})</summary><ul className="mini-list">{gone.map((c) => <li key={c.id}><strong>{c.name}</strong><span className="muted"> {c.cancelReason}, by {c.cancelledBy}</span></li>)}</ul></details>}
          <h2>Payments</h2>
          {!bill.payments.length ? <p>Nothing has been paid yet.</p> : <ul className="mini-list">{bill.payments.map((p) => <li key={p.id}><strong>{p.kind === 'refund' ? `Refund, −${money(p.amount)}` : money(p.amount)}</strong><span className="muted"> {METHODS[p.method]}{p.payer && ` from ${bill.payer}`}, {clock(p.at)}{p.by && `, ${p.by}`}{p.reason && `. ${p.reason}`}</span></li>)}</ul>}
          {ways.length > 0 && can.includes('refund') && <button onClick={() => setAsking({ what: 'refund' })}>Give a refund</button>}
        </section>
        <aside>
          <dl>
            <div><dt>Items</dt><dd>{money(bill.total)}</dd></div>
            {bill.discount > 0 && <div><dt>Discount</dt><dd>−{money(bill.discount)}</dd></div>}
            {bill.payer && <div><dt>{bill.payer}, {bill.payerPercent}%</dt><dd>−{money(bill.payerShare)}</dd></div>}
            {bill.paid !== 0 && <div><dt>Paid by patient</dt><dd>−{money(bill.paid)}</dd></div>}
          </dl>
          <p className="due"><span>{bill.due < 0 ? 'Give back' : 'Left to pay'}</span><strong>{money(Math.abs(bill.due))}</strong></p>
          {bill.unpriced > 0 && <p className="error">Set a price for {bill.unpriced === 1 ? 'one item' : `${bill.unpriced} items`} first.</p>}
          {bill.due > 0 && !bill.unpriced && <Pay key={`${bill.due}`} due={bill.due} onPay={(amount, method) => send('/payments', { amount, method, key: key.current })} />}
          {bill.payerDue > 0 && <div className="payer-due"><p>{bill.payer} still owes {money(bill.payerDue)}.</p><button onClick={() => setAsking({ what: 'payer' })}>Record their payment</button></div>}
        </aside>
      </div>
      {asking?.what === 'item' && <Ask title="Add an item" action="Add item" onClose={close} onSend={(f) => send('/items', { serviceId: Number(f.serviceId), quantity: Number(f.quantity) })}>
        <label>Service<select name="serviceId" required>{['other', 'medicine', 'test', 'consultation', 'bed'].map((k) => <optgroup key={k} label={KINDS[k]}>{choices?.services.filter((s) => s.kind === k).map((s) => <option key={s.id} value={s.id}>{s.name}, {money(s.price)}</option>)}</optgroup>)}</select></label>
        <label>How many<input name="quantity" type="number" min={1} max={1000} defaultValue={1} required /></label></Ask>}
      {asking?.what === 'price' && <Ask title={`Price for ${asking.name}`} action="Set price" onClose={close} onSend={async (f) => send(`/items/${asking.id}`, { price: need(f.price) }, 'PUT')}><p>This isn’t on the price list.</p><Money name="price" label="Price" autoFocus /></Ask>}
      {asking?.what === 'cancel' && <Ask title={`Take off ${asking.name}?`} action="Take off" onClose={close} onSend={(f) => send(`/items/${asking.id}/cancel`, f)}><label>Reason<input name="reason" required minLength={3} maxLength={200} autoFocus /></label></Ask>}
      {asking?.what === 'discount' && <Ask title="Give a discount" action="Give discount" onClose={close} onSend={async (f) => send('/discounts', { amount: need(f.amount), reason: f.reason })}><Money name="amount" label="Amount" autoFocus /><label>Reason<input name="reason" required minLength={3} maxLength={200} /></label><small>Administrators see every discount with your name.</small></Ask>}
      {asking?.what === 'insurer' && <Ask title="Who shares this bill?" action="Save" onClose={close} onSend={(f) => send('/payer', { payerId: f.payerId ? Number(f.payerId) : null, policy: f.policy }, 'PUT')}>
        <label>Insurer or company<select name="payerId" defaultValue={bill.payerId ?? ''}><option value="">None, the patient pays it all</option>{choices?.payers.map((p) => <option key={p.id} value={p.id}>{p.name}, pays {p.percent}%</option>)}</select></label>
        <label>Policy or staff number (optional)<input name="policy" maxLength={60} defaultValue={bill.policy} autoComplete="off" /></label></Ask>}
      {asking?.what === 'payer' && <Ask title={`Payment from ${bill.payer}`} action="Record payment" onClose={close} onSend={async (f) => send('/payments', { amount: need(f.amount), method: 'transfer', key: key.current })}><Money name="amount" label="Amount received by transfer" start={plain(bill.payerDue)} /></Ask>}
      {asking?.what === 'refund' && <Ask title="Give a refund" action="Give refund" onClose={close} onSend={async (f) => send('/refunds', { amount: need(f.amount), method: f.method, reason: f.reason, key: key.current })}>
        {bill.due >= 0 && <p>The bill stays the same, so the patient will owe this again. If they shouldn’t, cancel this and take the item off or give a discount first.</p>}
        <label>Paid by<select name="method">{ways.map(([m, left]) => <option key={m} value={m}>{METHODS[m]}, up to {money(left)}</option>)}</select><small>Money goes back the way it was paid.</small></label>
        <Money name="amount" label="Amount" start={bill.due < 0 ? plain(-bill.due) : ''} /><label>Reason<input name="reason" required minLength={3} maxLength={200} /></label></Ask>}
    </div>
  )
}

function Pay({ due, onPay }: { due: number; onPay: (amount: number, method: string) => Promise<void> }) {
  const money = useMoney()
  const [method, setMethod] = useState<'cash' | 'card'>('cash')
  const [text, setText] = useState(plain(due))
  const [handed, setHanded] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const amount = cents(text), given = cents(handed)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (amount === null) return setError('Enter an amount like 12.50.')
    setBusy(true)
    try { await onPay(amount, method); setError('') } catch (err) { setError((err as Error).message) }
    setBusy(false)
  }
  return (
    <form className="stack" onSubmit={submit}>
      <div className="segmented" role="group" aria-label="How they pay">{(['cash', 'card'] as const).map((m) => <button key={m} type="button" aria-pressed={method === m} onClick={() => setMethod(m)}>{METHODS[m]}</button>)}</div>
      <label>Amount<input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} required /></label>
      {method === 'cash' ? <><label>Cash handed over (optional)<input inputMode="decimal" value={handed} onChange={(e) => setHanded(e.target.value)} /></label>{given !== null && amount !== null && <p role="status">{given >= amount ? <>Change to give: <strong>{money(given - amount)}</strong></> : `${money(amount - given)} short`}</p>}</>
        : <small>Take the payment on your card machine first, then record it here.</small>}
      <button className="primary" disabled={busy}>Record {method} payment</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

export function PrintBill() {
  const id = Number(useParams().id)
  const hospital = useHospital(), money = useMoney()
  const { data: bill, error } = useLive<Bill>(`/billing/bills/${id}`, [])
  if (!bill) return <p>{error || 'Loading…'}</p>
  const line = (name: ReactNode, value: string, k: string | number) => <tr key={k}><th scope="row">{name}</th><td>{value}</td></tr>
  return (
    <article className="summary receipt">
      <div className="no-print actions"><button className="primary" onClick={() => print()}>Print bill</button><Link className="button" to={`/cashier/${id}`}>Back to the bill</Link></div>
      <header><h1>{hospital?.name || 'Hospital bill'}</h1><p>{[hospital?.address, hospital?.phone].filter(Boolean).join(', ')}</p></header>
      <p><strong>{bill.name}</strong>{bill.number && `, ${bill.number}`}<br />Bill {billNumber(id)}, visit on {dayName(bill.day, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
      <table><tbody>
        {bill.charges.filter((c) => !c.cancelled).map((c) => line(<>{c.name}{c.quantity > 1 && ` × ${c.quantity}`}</>, c.unitPrice === null ? 'Price to follow' : money(c.unitPrice * c.quantity), c.id))}
        {bill.discount > 0 && line('Discount', `−${money(bill.discount)}`, 'd')}
        {bill.payer && line(`${bill.payer}, ${bill.payerPercent}%${bill.policy && `, ${bill.policy}`}`, `−${money(bill.payerShare)}`, 'y')}
        {bill.payments.filter((p) => !p.payer).map((p) => line(`${p.kind === 'refund' ? 'Refund' : 'Paid'}, ${METHODS[p.method].toLowerCase()}, ${clock(p.at)}`, p.kind === 'refund' ? money(p.amount) : `−${money(p.amount)}`, `p${p.id}`))}
      </tbody><tfoot>{line(bill.due < 0 ? 'To give back' : 'Left to pay', money(Math.abs(bill.due)), 't')}</tfoot></table>
      {bill.due === 0 && !bill.unpriced && <p><strong>Paid in full. Thank you.</strong></p>}
    </article>
  )
}

// ---- Administrator ----
const KINDS: Record<string, string> = { consultation: 'Consultations', test: 'Tests', medicine: 'Medicines', bed: 'A night on a ward', other: 'Other services' }
type Report = {
  bills: { count: number; total: number; discount: number; payerShare: number; paid: number; due: number; unpriced: number }
  methods: { method: keyof typeof METHODS; taken: number; refunded: number }[]
  branches: { name: string; kept: number }[]
  shifts: { id: number; branch: string; name: string; openedAt: string; closedAt: string | null; startCash: number; cash: number; expected: number | null; counted: number | null; note: string }[]
  changes: { what: 'discount' | 'refund' | 'cancelled'; billId: number; amount: number | null; reason: string; by: string; at: string }[]
  owed: { patients: number; payers: number }; payers: { name: string; due: number; bills: number }[]
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export function MoneyReport({ watch }: { watch: number[] }) {
  const [day, setDay] = useState(today())
  const { data: r, error } = useLive<Report>(day ? `/admin/money?day=${day}` : null, watch)
  const money = useMoney()
  const CHANGE = { discount: 'gave a discount of', refund: 'refunded', cancelled: 'took off an item worth' }
  return (
    <div className="admin money"><div className="title"><div><h1>Money</h1></div><label>Day<input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} /></label></div>
      {!r ? <p>{error || 'Loading…'}</p> : <>
        <h2>Bills for visits on this day</h2>
        <div className="scroll"><table><tbody>
          <tr><th scope="row">Billed, {r.bills.count} {r.bills.count === 1 ? 'visit' : 'visits'}</th><td>{money(r.bills.total)}</td></tr>
          <tr><th scope="row">Discounts</th><td>−{money(r.bills.discount)}</td></tr>
          <tr><th scope="row">Insurers’ share</th><td>−{money(r.bills.payerShare)}</td></tr>
          <tr><th scope="row">Paid by patients, less refunds</th><td>−{money(r.bills.paid)}</td></tr>
        </tbody><tfoot><tr><th scope="row">Left for patients to pay</th><td>{money(r.bills.due)}</td></tr></tfoot></table></div>
        {r.bills.unpriced > 0 && <p>{r.bills.unpriced} {r.bills.unpriced === 1 ? 'item has' : 'items have'} no price yet, so the total will rise.</p>}
        <h2>Money taken on this day</h2>
        {!r.methods.length ? <p>No payments yet.</p> : <div className="scroll"><table><thead><tr><th>How</th><th>Taken</th><th>Refunded</th><th>Kept</th></tr></thead><tbody>{r.methods.map((m) => <tr key={m.method}><th scope="row">{METHODS[m.method]}</th><td>{money(m.taken)}</td><td>{money(m.refunded)}</td><td>{money(m.taken - m.refunded)}</td></tr>)}</tbody></table></div>}
        {r.branches.length > 1 && <><h2>Money kept, by branch</h2><div className="scroll"><table><tbody>{r.branches.map((b) => <tr key={b.name}><th scope="row">{b.name}</th><td>{money(b.kept)}</td></tr>)}</tbody></table></div><p className="muted">By where each visit began.</p></>}
        <h2>Cash drawers</h2>
        {!r.shifts.length ? <p>No drawer was open.</p> : <div className="scroll"><table><thead><tr><th>Cashier</th><th>Started with</th><th>Cash taken</th><th>Expected</th><th>Counted</th><th>Difference</th></tr></thead><tbody>{r.shifts.map((s) => <tr key={s.id}>
          <th scope="row">{s.name}<small>{r.branches.length > 1 && `${s.branch}, `}{clock(s.openedAt)} {s.closedAt ? `to ${clock(s.closedAt)}` : 'and still open'}</small></th><td>{money(s.startCash)}</td><td>{money(s.cash)}</td><td>{money(s.expected ?? s.startCash + s.cash)}</td><td>{s.counted === null ? 'Not yet' : money(s.counted)}</td>
          <td className="wrap">{s.counted === null || s.expected === null ? '' : s.counted === s.expected ? 'None' : <strong className="error">{money(Math.abs(s.counted - s.expected))} {s.counted < s.expected ? 'short' : 'over'}<small>{s.note}</small></strong>}</td></tr>)}</tbody></table></div>}
        <h2>Discounts, refunds and items taken off</h2>
        {!r.changes.length ? <p>None.</p> : <ul className="mini-list">{r.changes.map((c, i) => <li key={i}><strong>{c.by}</strong> {CHANGE[c.what]} {c.amount === null ? 'an unknown amount' : money(c.amount)} on bill {billNumber(c.billId)}.<span className="muted"> {c.reason}, {clock(c.at)}</span></li>)}</ul>}
        <h2>Still owed, all days</h2>
        <p>Patients owe {money(r.owed.patients)}.</p>{r.payers.map((p) => <p key={p.name}>{p.name} owes {money(p.due)} on {p.bills} {p.bills === 1 ? 'bill' : 'bills'}.</p>)}
      </>}
    </div>
  )
}

type Price = { kind: string; ref: string; name: string; price: number | null }
type PriceList = { items: Price[]; payers: { id: number; name: string; percent: number }[]; currency: string; currencies: string[] }
export function Prices() {
  const { data, setData, error } = useLive<PriceList>('/admin/prices', [])
  const [editing, setEditing] = useState<Price | 'payer' | null>(null)
  const [problem, setProblem] = useState('')
  const money = useMoney()
  if (!data) return <p>{error || 'Loading…'}</p>
  const save = async (path: string, body?: unknown, method = 'PUT') => { setData(await api<PriceList>(`/admin/${path}`, body, method)); setProblem('') }
  const quick = (work: Promise<unknown>) => { work.catch((e) => setProblem(e.message)) }
  return (
    <div className="admin prices"><h1>Prices</h1><p>A new price counts from the next bill. Bills already made don’t change.</p>
      {problem && <p className="error" role="alert">{problem}</p>}
      {Object.entries(KINDS).map(([kind, title]) => <section key={kind}>
        <div className="heading"><h2>{title}</h2>{(kind === 'medicine' || kind === 'other') && <button onClick={() => setEditing({ kind, ref: '', name: '', price: null })}>{kind === 'medicine' ? 'Add a medicine' : 'Add a service'}</button>}</div>
        {kind === 'medicine' && <p>The price is for one full prescription. The name must match what doctors write, such as “Paracetamol 500 mg”.</p>}
        <div className="scroll"><table><tbody>{data.items.filter((i) => i.kind === kind).map((i) => <tr key={i.ref}><th scope="row">{i.name}</th><td>{i.price === null ? <span className="error">No price yet</span> : money(i.price)}</td><td><button aria-label={`Change the price of ${i.name}`} onClick={() => setEditing(i)}>Change</button></td></tr>)}</tbody></table></div>
      </section>)}
      <section><div className="heading"><h2>Insurers and companies</h2><button onClick={() => setEditing('payer')}>Add an insurer</button></div>
        <div className="scroll"><table><tbody>{data.payers.map((p) => <tr key={p.id}><th scope="row">{p.name}</th><td>Pays {p.percent}%</td><td><button aria-label={`Remove ${p.name}`} onClick={() => quick(save(`payers/${p.id}`, undefined, 'DELETE'))}>Remove</button></td></tr>)}</tbody></table></div></section>
      <section><h2>Currency</h2><label className="narrow">Used on every bill<select value={data.currency} onChange={(e) => quick(save('currency', { currency: e.target.value }).then(() => { currency = undefined }))}>{data.currencies.map((c) => <option key={c}>{c}</option>)}</select><small>This can’t change once a payment has been taken.</small></label></section>
      {editing === 'payer' && <Ask title="Add an insurer" action="Save insurer" onClose={() => setEditing(null)} onSend={(f) => save('payers', { name: f.name, percent: Number(f.percent) })}><label>Name<input name="name" required minLength={2} maxLength={80} autoFocus /></label><label>Share they pay (%)<input name="percent" type="number" min={1} max={100} required /></label></Ask>}
      {editing && editing !== 'payer' && <Ask title={editing.name || KINDS[editing.kind]} action="Save price" onClose={() => setEditing(null)} onSend={async (f) => save('prices', { kind: editing.kind, ref: editing.ref, name: f.name ?? editing.name, price: f.price.trim() ? need(f.price) : null })}>
        {!editing.ref && <label>Name<input name="name" required minLength={2} maxLength={120} autoFocus /></label>}
        <label>Price<input name="price" inputMode="decimal" autoComplete="off" required={!editing.ref} defaultValue={editing.price === null ? '' : plain(editing.price)} />{editing.ref && <small>Leave it empty to take it off the price list.</small>}</label></Ask>}
    </div>
  )
}
