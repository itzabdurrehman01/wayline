/** @jsxImportSource ./say/page */
// What a job looks back on: the cashier's books, a machine's history, what patients say, and who did what.
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, dayName, HOUSE, useLive } from './api.ts'
import { useMoney } from './Billing.tsx'
import { ago } from './Home.tsx'
import { sentence, type Activity } from './Insights.tsx'
import { lineStyle } from './ui.tsx'
import { TOPIC } from './Worklists.tsx'

const stamp = (at: string) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const date = (day: string) => dayName(day, { day: 'numeric', month: 'short', year: 'numeric' })
const Wrong = ({ children }: { children: string }) => children ? <p className="error" role="alert">{children}</p> : null
/** Saves rows as a file any spreadsheet opens. A cell that starts like a formula is made plain text. */
function saveCsv(name: string, rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => `"${String(v ?? '').replace(/^([=+\-@\t\r])(?!\d)/, '\'$1').replaceAll('"', '""')}"`
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(['\ufeff', rows.map((r) => r.map(cell).join()).join('\r\n')], { type: 'text/csv' }))
  link.download = name; link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

type Books = {
  claims: { id: number; payer: string; name: string; number: string | null; day: string; policy: string; due: number; days: number }[]
  shifts: { id: number; openedAt: string; closedAt: string | null; startCash: number; expected: number | null; counted: number | null; note: string; payments: number }[]
  today: { id: number; bill: number; name: string; kind: string; method: string; amount: number; at: string }[]
}
export function CashierBooks({ watch }: { watch: number[] }) {
  const { data, error } = useLive<Books>('/billing/books', watch), money = useMoney()
  if (!data) return <p>{error || 'Loading…'}</p>
  const payers = [...new Set(data.claims.map((c) => c.payer))].map((name) => { const list = data.claims.filter((c) => c.payer === name); return { name, list, due: list.reduce((n, c) => n + c.due, 0), old: list.filter((c) => c.days > 30).reduce((n, c) => n + c.due, 0) } })
  const sum = (kind: string, method?: string) => data.today.filter((p) => p.kind === kind && (!method || p.method === method)).reduce((n, p) => n + p.amount, 0)
  return <div className="wards"><div className="title"><div><h1>Your books</h1><p>What you took today, what insurers and companies still owe, and your past drawers.</p></div></div><Wrong>{error}</Wrong>
    <dl className="stats"><div><dt>You took today</dt><dd>{money(sum('payment') - sum('refund'))}</dd></div><div><dt>In cash</dt><dd>{money(sum('payment', 'cash') - sum('refund', 'cash'))}</dd></div><div><dt>Given back</dt><dd>{money(sum('refund'))}</dd></div><div><dt>Owed by payers</dt><dd>{money(payers.reduce((n, p) => n + p.due, 0))}</dd></div></dl>
    <section><h2>Claims to send</h2>{!payers.length && <p>No insurer or company owes anything.</p>}
      {payers.map((p) => <details key={p.name} className="claims"><summary><strong>{p.name}</strong><span>{p.list.length} {p.list.length === 1 ? 'bill' : 'bills'}{p.old > 0 && <em>, {money(p.old)} older than 30 days</em>}</span><b>{money(p.due)}</b></summary>
        <button onClick={() => saveCsv(`claims-${p.name.toLowerCase().replace(/[^a-z]+/g, '-')}.csv`, [['Bill', 'Patient', 'Hospital number', 'Visit', 'Policy', 'Amount'], ...p.list.map((c) => [c.id, c.name, c.number, c.day, c.policy, (c.due / 100).toFixed(2)])])}>Download for {p.name}</button>
        <div className="scroll"><table><thead><tr><th>Patient</th><th>Visit</th><th>Policy</th><th>Waiting</th><th>Amount</th></tr></thead><tbody>{p.list.map((c) => <tr key={c.id}><th scope="row"><Link to={`/cashier/${c.id}`}>{c.name}</Link><small>{c.number}</small></th><td>{date(c.day)}</td><td>{c.policy || 'Not written'}</td><td>{c.days ? `${c.days} ${c.days === 1 ? 'day' : 'days'}` : 'Since today'}</td><td>{money(c.due)}</td></tr>)}</tbody></table></div></details>)}</section>
    <section><h2>Your payments today</h2>{data.today.length ? <div className="scroll"><table><thead><tr><th>Time</th><th>Patient</th><th>How</th><th>Amount</th></tr></thead><tbody>{data.today.map((p) => <tr key={p.id}><td>{stamp(p.at).split(', ').at(-1)}</td><th scope="row"><Link to={`/cashier/${p.bill}`}>{p.name}</Link></th><td>{p.kind === 'refund' ? `Refund, ${p.method}` : p.method[0].toUpperCase() + p.method.slice(1)}</td><td>{money(p.kind === 'refund' ? -p.amount : p.amount)}</td></tr>)}</tbody></table></div> : <p>You haven’t taken a payment today.</p>}</section>
    <section><h2>Your drawers</h2>{data.shifts.length ? <div className="scroll"><table><thead><tr><th>Opened</th><th>Closed</th><th>Payments</th><th>Should hold</th><th>Counted</th><th>Difference</th></tr></thead><tbody>{data.shifts.map((s) => { const gap = s.counted === null || s.expected === null ? null : s.counted - s.expected; return <tr key={s.id}><th scope="row">{stamp(s.openedAt)}</th><td>{s.closedAt ? stamp(s.closedAt) : 'Open now'}</td><td>{s.payments}</td><td>{s.expected === null ? '' : money(s.expected)}</td><td>{s.counted === null ? '' : money(s.counted)}</td><td>{gap === null ? '' : gap ? <em>{money(gap)}</em> : 'None'}{s.note && <small>{s.note}</small>}</td></tr> })}</tbody></table></div> : <p>You haven’t opened a drawer yet.</p>}</section></div>
}

type Machine = { id: number; name: string; place: string; working: boolean; problem: string; serviceDue: string | null; overdue: boolean | null; repairs: number; serviced: string | null; hours: number; history: { id: number; kind: string; what: string; status: string; at: string; doneAt: string | null; note: string; by: string | null }[] }
export function Machines() {
  const { data, error } = useLive<{ machines: Machine[]; week: { kind: string; done: number; open: number; minutes: number | null }[] }>('/upkeep/machines', [HOUSE])
  if (!data) return <p>{error || 'Loading…'}</p>
  const long = (m: number | null) => m === null ? '–' : m < 90 ? `${m} min` : `${Math.round(m / 60)} h`
  const state = (m: Machine) => !m.working ? <em>Out of order</em> : m.overdue ? <em>Service overdue</em> : 'Working'
  return <div className="wards"><div className="title"><div><h1>Machine history</h1><p>The last year for each machine. Those that break most are at the top, so you know what to replace.</p></div></div><Wrong>{error}</Wrong>
    <dl className="stats"><div><dt>Out of order</dt><dd>{data.machines.filter((m) => !m.working).length}<small> of {data.machines.length}</small></dd></div><div><dt>Services overdue</dt><dd>{data.machines.filter((m) => m.overdue).length}</dd></div>{['cleaning', 'repair'].map((k) => { const w = data.week.find((x) => x.kind === k); return <div key={k}><dt>{k === 'cleaning' ? 'Usual time to clean' : 'Usual time to repair'}</dt><dd>{long(w?.minutes ?? null)}</dd><small>{w?.done ?? 0} done this week</small></div> })}</dl>
    <ul className="machines">{data.machines.map((m) => <li key={m.id}><details><summary><span><strong>{m.name}</strong><small>{m.place}</small></span><span>{state(m)}</span><span>{m.repairs} {m.repairs === 1 ? 'repair' : 'repairs'}{m.hours > 0 && <small>{m.hours} h waiting for them</small>}</span><span>{m.serviceDue ? <>Service {date(m.serviceDue)}</> : 'No service planned'}</span></summary>
      {m.history.length ? <ol>{m.history.map((h) => <li key={h.id}><time>{stamp(h.at)}</time><span><strong>{h.kind === 'service' ? 'Serviced' : h.what}</strong>{h.status === 'done' ? `${h.by ?? 'Someone'} finished it${h.doneAt && h.kind !== 'service' ? ` after ${long(Math.round((Date.parse(h.doneAt) - Date.parse(h.at)) / 60_000))}` : ''}.${h.note ? ` ${h.note}` : ''}` : h.status === 'taken' ? 'Being worked on.' : 'Waiting for someone.'}</span></li>)}</ol> : <p>No repairs or services in the last year.</p>}</details></li>)}</ul></div>
}

type Voice = { departments: { id: number; name: string; color: string; n: number; average: number; low: number }[]; weeks: { week: string; average: number; n: number }[]; topics: { topic: string; n: number; open: number }[]; answers: { open: number; late: number; minutes: number | null }; questions: { id: number; topic: string; text: string; at: string; answer: string | null }[] }
export function PatientVoice() {
  const { data, error } = useLive<Voice>('/admin/voice', [HOUSE])
  if (!data) return <p>{error || 'Loading…'}</p>
  const n = data.weeks.reduce((s, w) => s + w.n, 0), m = data.answers.minutes
  return <div className="wards"><div className="title"><div><h1>What patients say</h1><p>Scores after a visit and messages to the hospital. Names aren’t shown, so people can be honest.</p></div><Link className="button primary" to="/questions">Answer questions</Link></div><Wrong>{error}</Wrong>
    <dl className="stats"><div><dt>Average score, 12 weeks</dt><dd>{n ? (data.weeks.reduce((s, w) => s + Number(w.average) * w.n, 0) / n).toFixed(1) : '–'}<small> of 5</small></dd></div><div><dt>People who scored</dt><dd>{n.toLocaleString('en-PK')}</dd></div><div><dt>Questions waiting</dt><dd>{data.answers.open}</dd>{data.answers.late > 0 && <small>{data.answers.late} for more than a day</small>}</div><div><dt>Usual time to answer</dt><dd>{m === null ? '–' : m < 90 ? `${m} min` : `${Math.round(m / 60)} h`}</dd></div></dl>
    <div className="pair"><section><h2>Score by department, last 30 days</h2>{data.departments.length ? <ul className="scores">{data.departments.map((d) => <li key={d.id}><span>{d.name}<small>{d.n} {d.n === 1 ? 'score' : 'scores'}{d.low > 0 && `, ${d.low} of them low`}</small></span><i><b style={{ width: `${Number(d.average) / 5 * 100}%` }} /></i><strong>{Number(d.average).toFixed(1)}</strong></li>)}</ul> : <p>Nobody has given a score yet.</p>}</section>
      <section><h2>Score by week</h2>{data.weeks.length ? <ul className="scores">{data.weeks.map((w) => <li key={w.week}><span>{dayName(w.week, { day: 'numeric', month: 'short' })}<small>{w.n} {w.n === 1 ? 'score' : 'scores'}</small></span><i><b style={{ width: `${Number(w.average) / 5 * 100}%` }} /></i><strong>{Number(w.average).toFixed(1)}</strong></li>)}</ul> : <p>Nobody has given a score yet.</p>}</section></div>
    <section><h2>What they write about, last 30 days</h2>{data.topics.length ? <div className="scroll"><table><thead><tr><th>About</th><th>Messages</th><th>Not answered</th></tr></thead><tbody>{data.topics.map((t) => <tr key={t.topic}><th scope="row">{TOPIC[t.topic]}</th><td>{t.n}</td><td>{t.open}</td></tr>)}</tbody></table></div> : <p>No messages yet.</p>}</section>
    <section><h2>Complaints and thanks</h2>{data.questions.length ? <ul className="letters">{data.questions.map((q) => <li key={q.id} className={q.topic === 'complaint' ? 'urgent' : ''}><header><strong>{TOPIC[q.topic]}</strong><small>{ago(q.at)}{!q.answer && ', not answered yet'}</small></header><p dir="auto">{q.text}</p>{q.answer && <blockquote dir="auto">{q.answer}</blockquote>}</li>)}</ul> : <p>None yet.</p>}</section></div>
}

type Trail = { entries: Omit<Activity, 'byPatient'>[]; people: { id: number; name: string }[]; actions: string[] }
const ACTION: Record<string, string> = { joined: 'Joined a queue', walk_in: 'Added a walk-in', kiosk: 'Took a token at the kiosk', moved: 'Moved a patient', called: 'Called a patient', 'check-in': 'Checked in', recall: 'Called again', start: 'Started', complete: 'Finished', skip: 'Skipped', restore: 'Put back', 'no-show': 'Marked as missed', leave: 'Left the queue', referred: 'Sent on', booked: 'Booked', booking_cancelled: 'Cancelled a booking', booking_moved: 'Moved a booking', booking_late: 'Running late', booking_arrived: 'Checked in a booking', day_changed: 'Changed hours', status: 'Opened, paused or closed', arrival: 'Doctor’s arrival', triage: 'Assessed in Emergency' }
const named = (a: string) => ACTION[a] ?? a[0].toUpperCase() + a.slice(1).replace(/[_-]/g, ' ')
export function AuditTrail() {
  const [f, setF] = useState({ actor: '', action: '', from: '', to: '' }), [limit, setLimit] = useState(100)
  const [data, setData] = useState<Trail | null>(null), [error, setError] = useState(''), [saving, setSaving] = useState(false)
  const query = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString()
  useEffect(() => { let current = true; api<Trail>(`/admin/audit?${query}&limit=${limit}`).then((d) => { if (current) { setData(d); setError('') } }).catch((e) => { if (current) setError(e.message) }); return () => { current = false } }, [query, limit])
  const say = (a: Trail['entries'][number]) => sentence({ ...a, byPatient: a.actor === 'A patient' })
  async function download() {
    setSaving(true)
    try { const all = await api<Trail>(`/admin/audit?${query}&limit=5000`); saveCsv('activity.csv', [['When', 'Who', 'What', 'Token', 'Queue', 'Detail'], ...all.entries.map((a) => [new Date(a.at).toISOString(), a.actor, named(a.action), a.token, a.queue, a.detail])]) } catch (e) { setError((e as Error).message) }
    setSaving(false)
  }
  return <div className="wards"><div className="title"><div><h1>Who did what</h1><p>Every change to a queue, kept so questions can be settled. Patients appear as tokens, never by name.</p></div><button disabled={saving || !data?.entries.length} onClick={() => void download()}>{saving ? 'Preparing…' : 'Download as CSV'}</button></div><Wrong>{error}</Wrong>
    <div className="trail-tools"><label>Person<select value={f.actor} onChange={(e) => setF({ ...f, actor: e.target.value })}><option value="">Everyone</option>{data?.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>Action<select value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })}><option value="">Everything</option>{data?.actions.map((a) => <option key={a} value={a}>{named(a)}</option>)}</select></label>
      <label>From<input type="date" value={f.from} max={f.to || undefined} onChange={(e) => setF({ ...f, from: e.target.value })} /></label><label>To<input type="date" value={f.to} min={f.from || undefined} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>{query && <button className="plain" onClick={() => setF({ actor: '', action: '', from: '', to: '' })}>Clear</button>}</div>
    {!data ? !error && <p>Loading…</p> : data.entries.length ? <><div className="scroll"><table><thead><tr><th>When</th><th>What happened</th><th>Queue</th></tr></thead><tbody>{data.entries.map((a) => <tr key={a.id} style={lineStyle(a.color)}><th scope="row">{stamp(a.at)}</th><td className="wrap">{say(a)}</td><td>{a.queue}</td></tr>)}</tbody></table></div>
      {data.entries.length === limit && limit < 1000 && <p className="next"><button onClick={() => setLimit(limit + 200)}>Show more</button></p>}</> : <p>Nothing matches. Choose other dates or clear the filters.</p>}</div>
}
