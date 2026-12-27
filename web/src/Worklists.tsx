/** @jsxImportSource ./say/page */
// The page of work behind each portal: everything one job must do next, from every queue and ward.
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, dayName, HOUSE, useLive, WARDS, type Result, type User } from './api.ts'
import { ago } from './Home.tsx'
import { Picture } from './Scans.tsx'
import { TriageForm } from './Triage.tsx'
import { Icon, Level, lineStyle, overdue, type IconName } from './ui.tsx'
import { Dialog, DueRow, useSend, type Due } from './Wards.tsx'

const clock = (at: string) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const minutes = (at: string, now = Date.now()) => Math.max(0, Math.floor((now - Date.parse(at)) / 60_000))
/** Lists are also read again every half minute, because time passing changes them too. */
function useList<T>(path: string, ids: number[]) {
  const live = useLive<T>(path, ids), { reload } = live
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const t = setInterval(() => { setNow(Date.now()); void reload() }, 30_000); return () => clearInterval(t) }, [reload])
  return { ...live, now }
}
const Wrong = ({ children }: { children: string }) => children ? <p className="error" role="alert">{children}</p> : null
const Calm = ({ title, children, icon = 'check' }: { title: string; children: string; icon?: IconName }) => <div className="calm-state"><Icon name={icon} size={28} /><p><strong>{title}</strong>{children}</p></div>
const Head = ({ title, children }: { title: string; children: string }) => <div className="title"><div><h1>{title}</h1><p>{children}</p></div></div>
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// ---- Everyone who works here ----
type Shift = { id: number; name: string | null; role: string; from: string; to: string; now: boolean; place: string | null; part: string | null; color: string | null }
const ROLE: Record<string, string> = { reception: 'Reception', nurse: 'Nurse', cashier: 'Cashier', staff: 'Doctor or service desk', support: 'Support', admin: 'Administrator' }
export function OnDuty() {
  const { data, error } = useList<Shift[]>('/staff/on-duty', [HOUSE])
  const [q, setQ] = useState('')
  if (!data) return <p>{error || 'Loading…'}</p>
  const shown = data.filter((s) => `${s.name ?? 'empty'} ${s.place ?? ''} ${s.part ?? ''} ${ROLE[s.role] ?? s.role}`.toLowerCase().includes(q.trim().toLowerCase()))
  const part = (title: string, list: Shift[], none: string) => <section><h2>{title} ({list.length})</h2>{list.length ? <ul className="rows duty">{list.map((s) => <li key={s.id} style={lineStyle(s.color ?? undefined)}><span><strong>{s.name ?? 'Nobody yet'}</strong><small>{[s.place ?? ROLE[s.role], s.part].filter(Boolean).join(', ')}</small></span><span className="muted">{s.now ? `Until ${clock(s.to)}` : `From ${clock(s.from)}`}</span></li>)}</ul> : <p>{none}</p>}</section>
  return <div className="wards"><Head title="Who’s on duty">Everyone on the rota now, and who starts in the next six hours.</Head><Wrong>{error}</Wrong>
    <input type="search" className="list-search" aria-label="Find a person or place" placeholder="Find a person or place" value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="pair">{part('Here now', shown.filter((s) => s.now), 'Nobody matches.')}{part('Coming next', shown.filter((s) => !s.now), 'Nobody else starts in the next six hours.')}</div></div>
}

// ---- Reception ----
type Arrival = { id: number; queueId: number; name: string; phone: string | null; time: string; lateMinutes: number; status: 'booked' | 'arrived'; missed: boolean; queue: string; department: string; location: string; color: string }
export function Arrivals({ watch }: { watch: number[] }) {
  const { data, error, reload } = useList<Arrival[]>('/staff/arrivals', watch), { problem, send } = useSend(reload)
  const [q, setQ] = useState(''), [show, setShow] = useState<'coming' | 'arrived' | 'all'>('coming')
  if (!data) return <p>{error || 'Loading…'}</p>
  const words = q.trim().toLowerCase(), digits = words.replace(/\D/g, '')
  const found = data.filter((a) => (words ? `${a.name} ${a.queue}`.toLowerCase().includes(words) || (digits.length > 2 && !!a.phone?.replace(/\D/g, '').includes(digits)) : show === 'all' || (show === 'coming') === (a.status === 'booked')))
  const here = data.filter((a) => a.status === 'arrived').length, missed = data.filter((a) => a.missed).length
  return <div className="wards"><Head title="Today’s bookings">Every clinic in one list. Check people in as they reach the desk.</Head><Wrong>{problem || error}</Wrong>
    <dl className="stats three"><div><dt>Still to come</dt><dd>{data.length - here}</dd></div><div><dt>Checked in</dt><dd>{here}</dd></div><div><dt>Past their time</dt><dd>{missed}</dd></div></dl>
    <div className="list-tools"><input type="search" aria-label="Name, phone or clinic" placeholder="Name, phone or clinic" value={q} onChange={(e) => setQ(e.target.value)} /><div className="segments" role="group" aria-label="Show">{([['coming', 'To come'], ['arrived', 'Checked in'], ['all', 'All']] as const).map(([k, name]) => <button key={k} aria-pressed={!words && show === k} onClick={() => { setQ(''); setShow(k) }}>{name}</button>)}</div></div>
    {found.length ? <ul className="rows bookings">{found.map((a) => <li key={a.id} style={lineStyle(a.color)}><b>{a.time}</b><span><strong>{a.name}</strong><small>{a.queue}, {a.department}, {a.location.toLowerCase()}{a.phone && <>. <a href={`tel:${a.phone}`}>{a.phone}</a></>}</small>{a.missed ? <em>Past their time. They join the end of the line.</em> : a.lateMinutes > 0 && ` Told us they’re ${a.lateMinutes} min late.`}</span>
      {a.status === 'booked' ? <button className="primary" aria-label={`Check in ${a.name}`} onClick={() => send(`/staff/appointments/${a.id}/arrive`, {})}>Check in</button> : <Link className="button" to={`/queue/${a.queueId}`}>Open the queue</Link>}</li>)}</ul>
      : data.length ? <p>{words ? `Nobody booked today matches “${q}”.` : 'Nobody here. Choose another list.'}</p> : <Calm title="No bookings today." icon="calendar">When a patient books a time for today, they appear here.</Calm>}</div>
}

type Question = { id: number; topic: string; text: string; at: string; answer: string | null; answeredAt: string | null; answeredBy: string | null; name: string; phone: string | null; person: string | null }
export const TOPIC: Record<string, string> = { visit: 'A visit', bill: 'A bill', results: 'Results or medicines', complaint: 'Complaint', thanks: 'Thanks', other: 'Something else' }
const READY = ['Thank you for telling us. We’re looking into it and will write back here.', 'Please come to reception with your hospital card, and we’ll sort it out.', 'Please ask the doctor at your next visit. If you feel worse, come to Emergency at once.']
export function Questions() {
  const { data, error, reload } = useList<{ open: Question[]; answered: Question[] }>('/staff/questions', [HOUSE]), { problem, send } = useSend(reload)
  const [writing, setWriting] = useState<{ id: number; text: string } | null>(null)
  if (!data) return <p>{error || 'Loading…'}</p>
  const who = (q: Question) => <small>{q.name}{q.person && `, about ${q.person}`}{q.phone && <>, <a href={`tel:${q.phone}`}>{q.phone}</a></>}. {ago(q.at)}</small>
  return <div className="wards"><Head title="Patient questions">Complaints come first, then the oldest. The patient sees your answer at once, so leave health advice to the doctors.</Head><Wrong>{problem || error}</Wrong>
    {!data.open.length && <Calm title="Every question is answered.">New ones appear here by themselves.</Calm>}
    <ul className="letters">{data.open.map((q) => <li key={q.id} className={q.topic === 'complaint' ? 'urgent' : ''}><header><strong>{TOPIC[q.topic]}</strong>{who(q)}</header><p dir="auto">{q.text}</p>
      {writing?.id === q.id ? <form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await send(`/staff/questions/${q.id}/answer`, { answer: writing.text })) setWriting(null) }}>
        <label>Your answer<textarea rows={3} required minLength={2} maxLength={800} autoFocus dir="auto" value={writing.text} onChange={(e) => setWriting({ id: q.id, text: e.target.value })} /></label>
        <div className="ready" role="group" aria-label="Ready answers">{READY.map((r) => <button type="button" key={r} onClick={() => setWriting({ id: q.id, text: r })}>{r}</button>)}</div>
        <div className="acts"><button type="button" onClick={() => setWriting(null)}>Cancel</button><button className="primary">Send answer</button></div></form>
        : <button className="primary" onClick={() => setWriting({ id: q.id, text: '' })}>Answer</button>}</li>)}</ul>
    {data.answered.length > 0 && <details><summary>Answered in the last week ({data.answered.length})</summary><ul className="letters">{data.answered.map((q) => <li key={q.id}><header><strong>{TOPIC[q.topic]}</strong>{who(q)}</header><p dir="auto">{q.text}</p><blockquote dir="auto">{q.answer}<small>{q.answeredBy}, {ago(q.answeredAt!)}</small></blockquote></li>)}</ul></details>}</div>
}

// ---- Nursing ----
type Round = { lateMinutes: number; wards: { id: number; name: string; patients: number; due: number }[]; due: (Due & { wardId: number; ward: string })[]; readings: { stay: number; name: string; bed: string; ward: string; at: string | null }[] }
export function NursingRound() {
  const { data, error, reload } = useList<Round>('/care/round', [WARDS]), { problem, send } = useSend(reload)
  const [ward, setWard] = useState(0)
  if (!data) return <p>{error || 'Loading…'}</p>
  const due = data.due.filter((d) => !ward || d.wardId === ward), name = data.wards.find((w) => w.id === ward)?.name, readings = data.readings.filter((r) => !ward || r.ward === name)
  const late = due.filter((d) => minutes(d.dueAt) > data.lateMinutes)
  const list = (d: typeof due) => <ul className="due-list">{d.map((x) => <DueRow key={`${x.kind}${x.id}${x.dueAt}`} d={ward ? x : { ...x, bed: `${x.bed}, ${x.ward}` }} who nurse lateMinutes={data.lateMinutes} send={send} />)}</ul>
  return <div className="wards"><Head title="Your round">Medicines and tasks due in the next two hours, on every ward.</Head><Wrong>{problem || error}</Wrong>
    <div className="segments list-tools" role="group" aria-label="Ward"><button aria-pressed={!ward} onClick={() => setWard(0)}>All wards ({data.due.length})</button>{data.wards.map((w) => <button key={w.id} aria-pressed={ward === w.id} onClick={() => setWard(w.id)}>{w.name} ({w.due})</button>)}</div>
    {!due.length && <section><Calm title="Nothing is due in the next two hours.">New orders from doctors appear here by themselves.</Calm></section>}
    {late.length > 0 && <section><h2>Late ({late.length})</h2>{list(late)}</section>}{due.length > late.length && <section><h2>Coming up ({due.length - late.length})</h2>{list(due.filter((d) => !late.includes(d)))}</section>}
    <section><h2>Readings to take ({readings.length})</h2>{readings.length ? <ul className="rows">{readings.map((r) => <li key={r.stay}><span><strong>{r.name}</strong><small>{r.bed}, {r.ward}</small>{r.at ? `Last measured ${ago(r.at)}` : <em>Not measured yet</em>}</span><Link className="button" to={`/stay/${r.stay}`} aria-label={`Open ${r.name}`}>Open</Link></li>)}</ul> : <p>Everyone was measured in the last four hours.</p>}</section></div>
}

// ---- Doctors ----
type Waiting = { id: number; test: string; at: string; name: string }
type Ready = { id: number; test: string; doneAt: string; corrected: boolean; readAt: string | null; name: string; number: string; outside: boolean }
export function ResultsInbox({ watch }: { watch: number[] }) {
  const { data, error, reload } = useList<{ results: Ready[]; waiting: Waiting[]; scans: ReadyScan[] }>('/care/results', [HOUSE, WARDS, ...watch]), { problem, send } = useSend(reload)
  const [open, setOpen] = useState<{ id: number; results: Result[]; note: string } | null>(null), [failed, setFailed] = useState('')
  if (!data) return <p>{error || 'Loading…'}</p>
  const unread = data.results.filter((r) => !r.readAt), read = data.results.filter((r) => r.readAt)
  const look = async (id: number) => { setFailed(''); try { setOpen(open?.id === id ? null : await api(`/care/results/${id}`)) } catch (e) { setFailed((e as Error).message) } }
  const row = (r: Ready) => <li key={r.id} className={r.outside && !r.readAt ? 'watch' : ''}><span><strong>{r.name}</strong><small>{r.test}, {r.number}. {ago(r.doneAt)}</small>{r.corrected && <em>Corrected by the laboratory</em>}</span>{r.outside && <span className="flag">Outside the usual</span>}
    <span className="acts"><button aria-expanded={open?.id === r.id} aria-label={`${open?.id === r.id ? 'Close' : 'Open'} ${r.test} for ${r.name}`} onClick={() => void look(r.id)}>{open?.id === r.id ? 'Close' : 'Open'}</button>{!r.readAt && open?.id === r.id && <button className="primary" aria-label={`Mark ${r.test} for ${r.name} as read`} onClick={async () => { if (await send(`/care/results/${r.id}/read`, {})) setOpen(null) }}>Mark as read</button>}</span>
    {open?.id === r.id && <div className="result-values"><table><tbody>{open.results.map((x) => <tr key={x.name} className={x.outside ? 'outside' : ''}><th scope="row">{x.name}</th><td><b>{x.value} {x.unit}</b></td><td className="muted">Usual: {x.usual}</td></tr>)}</tbody></table>{open.note && <p>{open.note}</p>}</div>}</li>
  return <div className="wards"><Head title="Results to read">Tests and scans you ordered. Values outside the usual come first. Opening one is recorded in the patient’s file.</Head><Wrong>{failed || problem || error}</Wrong>
    <section><h2>New ({unread.length})</h2>{unread.length ? <ul className="rows results">{unread.map(row)}</ul> : <Calm title="You’ve read every result.">New ones appear here as soon as the laboratory saves them.</Calm>}</section>
    <ScanInbox scans={data.scans} send={send} />
    <section><h2>Not back yet ({data.waiting.length})</h2>{data.waiting.length ? <ul className="rows">{data.waiting.map((w) => <li key={w.id}><span><strong>{w.name}</strong><small>{w.test}. Ordered {ago(w.at)}</small></span></li>)}</ul> : <p>The laboratory has nothing of yours to do.</p>}</section>
    {read.length > 0 && <details><summary>Read in the last three days ({read.length})</summary><ul className="rows results">{read.map(row)}</ul></details>}</div>
}

type ReadyScan = { id: number; scan: string; at: string; doneAt: string | null; done: boolean; corrected: boolean; readAt: string | null; attention: boolean; name: string; number: string }
/** Scan reports, opened one at a time like the results. */
function ScanInbox({ scans, send }: { scans: ReadyScan[]; send: ReturnType<typeof useSend>['send'] }) {
  const [open, setOpen] = useState<{ id: number; findings: string; conclusion: string; images: number[]; file: number } | null>(null), [failed, setFailed] = useState('')
  const look = async (id: number) => { setFailed(''); try { setOpen(open?.id === id ? null : await api(`/care/reports/${id}`)) } catch (e) { setFailed((e as Error).message) } }
  const fresh = scans.filter((s) => s.done && !s.readAt), coming = scans.filter((s) => !s.done), read = scans.filter((s) => s.readAt)
  const row = (s: ReadyScan) => <li key={s.id} className={s.attention && !s.readAt ? 'watch' : ''}><span><strong>{s.name}</strong><small>{s.scan}, {s.number}. {ago(s.doneAt!)}</small>{s.corrected && <em>Corrected</em>}</span>{s.attention && <span className="flag">Read first</span>}
    <span className="acts"><button aria-expanded={open?.id === s.id} aria-label={`${open?.id === s.id ? 'Close' : 'Open'} ${s.scan} for ${s.name}`} onClick={() => void look(s.id)}>{open?.id === s.id ? 'Close' : 'Open'}</button>{!s.readAt && open?.id === s.id && <button className="primary" aria-label={`Mark ${s.scan} for ${s.name} as read`} onClick={async () => { if (await send(`/care/reports/${s.id}/read`, {})) setOpen(null) }}>Mark as read</button>}</span>
    {open?.id === s.id && <div className="result-values"><p><strong>{open.conclusion}</strong></p><p className="written">{open.findings}</p>{open.images.length > 0 && <div className="scan-pictures">{open.images.map((i) => <Picture key={i} path={`/care/scans/${s.id}/images/${i}`} name={`${s.scan}, ${s.name}`} sample={false} />)}</div>}</div>}</li>
  if (!scans.length) return null
  return <section><h2>Scan reports ({fresh.length})</h2><Wrong>{failed}</Wrong>{fresh.length ? <ul className="rows results">{fresh.map(row)}</ul> : <p>You’ve read every report.</p>}{coming.length > 0 && <p className="muted">Not reported yet: {coming.map((s) => `${s.scan} for ${s.name}`).join('; ')}.</p>}
    {read.length > 0 && <details><summary>Reports read in the last three days ({read.length})</summary><ul className="rows results">{read.map(row)}</ul></details>}</section>
}
type Repeat = { id: number; name: string; number: string; age: number | null; medicine: string; dose: string; howOften: string; days: number | null; direction: string; note: string; at: string; status: string; reply: string; decidedAt: string | null; decidedBy: string | null; queue: string; lastGiven: string; lastSeen: string | null; allergies: string[]; timesThisYear: number }
export function Repeats() {
  const { data, error, reload } = useList<{ open: Repeat[]; decided: Repeat[] }>('/care/repeats', [HOUSE]), { problem, send } = useSend(reload)
  const [refusing, setRefusing] = useState<Repeat | null>(null)
  if (!data) return <p>{error || 'Loading…'}</p>
  const what = (r: Repeat) => `${r.dose}, ${r.howOften.toLowerCase()}${r.days ? `, ${r.days} days` : ''}${r.direction ? `. ${r.direction}` : ''}`
  return <div className="wards"><Head title="Medicines asked for again">Patients of your clinic who are running low. If you approve, they take a pharmacy token, and the prescription is in your name.</Head><Wrong>{problem || error}</Wrong>
    {!data.open.length && <Calm title="No requests are waiting." icon="pill">When a patient asks for a medicine again, it appears here.</Calm>}
    <ul className="letters">{data.open.map((r) => <li key={r.id}><header><strong>{r.medicine}</strong><small>{what(r)}</small></header>
      <dl><div><dt>Patient</dt><dd>{r.name}{r.age !== null && `, ${r.age}`}<small>{r.number}</small></dd></div><div><dt>Last given</dt><dd>{dayName(r.lastGiven)}<small>{count(r.timesThisYear, 'time')} this year</small></dd></div><div><dt>Last saw a doctor</dt><dd>{r.lastSeen ? dayName(r.lastSeen) : 'No record'}</dd></div><div><dt>Allergies</dt><dd className={r.allergies.length ? 'bad' : ''}>{r.allergies.join(', ') || 'None recorded'}</dd></div></dl>
      {r.note && <blockquote dir="auto">{r.note}<small>Asked {ago(r.at)}, {r.queue}</small></blockquote>}
      <div className="acts"><button onClick={() => setRefusing(r)} aria-label={`Refuse ${r.medicine} for ${r.name}`}>Refuse</button><button className="primary" aria-label={`Approve ${r.medicine} for ${r.name}`} onClick={() => send(`/care/repeats/${r.id}`, { yes: true })}>Approve</button></div></li>)}</ul>
    {data.decided.length > 0 && <details><summary>Decided in the last week ({data.decided.length})</summary><ul className="rows">{data.decided.map((r) => <li key={r.id}><span><strong>{r.medicine}</strong><small>{r.name}, {r.number}. {r.decidedBy}, {ago(r.decidedAt!)}</small>{r.reply}</span><span className="muted">{{ approved: 'Approved', collected: 'Approved and collected', refused: 'Refused', cancelled: 'Taken back' }[r.status]}</span></li>)}</ul></details>}
    {refusing && <Dialog title={`Refuse ${refusing.medicine} for ${refusing.name}?`} action="Refuse and tell them" onClose={() => setRefusing(null)} onSend={async (f) => { try { await api(`/care/repeats/${refusing.id}`, { yes: false, reply: f.reply }); void reload(); return null } catch (e) { return (e as Error).message } }}>
      <label>What should they do instead?<textarea name="reply" rows={3} required minLength={3} maxLength={300} autoFocus defaultValue="Please come and see us before you continue this medicine." /></label></Dialog>}</div>
}

// ---- Emergency ----
type Case = { id: number; queueId: number; fileId: number; name: string; token: string; level: number | null; status: string; joinedAt: string; startedAt: string | null; room: string | null; reason: string | null }
type Board = { patients: Case[]; coming: { id: number; patient: string; problem: string; condition: string; urgent: boolean; status: string; dueAt: string | null; ambulance: string | null }[]; beds: { id: number; name: string; beds: number; free: number; cleaning: number; waiting: number }[]; today: { seen: number; serious: number; wait: number | null } }
export function EmergencyBoard({ user, watch }: { user: User; watch: number[] }) {
  const { data, error, reload, now } = useList<Board>('/care/emergency-board', [...watch, WARDS, HOUSE])
  const [assessing, setAssessing] = useState<Case | null>(null)
  if (!data) return <p>{error || 'Loading…'}</p>
  const groups = [null, 1, 2, 3, 4, 5].map((level) => ({ level, list: data.patients.filter((p) => p.level === level && p.status !== 'serving') })).filter((g) => g.list.length), seeing = data.patients.filter((p) => p.status === 'serving')
  const card = (p: Case) => { const late = p.status === 'serving' ? 0 : overdue(p.level, p.joinedAt, now); return <li key={p.id} className={late ? 'late' : ''}><header><b>{p.token}</b><time>{p.status === 'serving' && p.startedAt ? `${minutes(p.startedAt, now)} min with the doctor` : `${minutes(p.joinedAt, now)} min here`}</time></header><strong>{p.name}</strong><p>{p.reason ?? 'Nobody has assessed them yet.'}</p>
    {late > 0 && <em>{p.level ? `${late} min past the time to be seen` : 'Needs assessing now'}</em>}{p.room && <small>{p.room}</small>}
    <div className="acts">{p.status !== 'serving' && <button className={p.level ? '' : 'primary'} aria-label={`${p.level ? 'Reassess' : 'Assess'} ${p.name}`} onClick={() => setAssessing(p)}>{p.level ? 'Reassess' : 'Assess'}</button>}<Link className="button" to={`/patient/${p.fileId}`} aria-label={`Open the file of ${p.name}`}>Open file</Link>{user.role === 'staff' && <Link className="button" to={`/queue/${p.queueId}?ticket=${p.id}`} aria-label={`See ${p.name} in the queue`}>Queue</Link>}</div></li> }
  return <div className="wards er"><Head title="Emergency board">The sickest first, with the time each person has been here.</Head><Wrong>{error}</Wrong>
    <dl className="stats"><div><dt>Waiting</dt><dd>{data.patients.length - seeing.length}</dd></div><div><dt>With a doctor</dt><dd>{seeing.length}</dd></div><div><dt>Very urgent today</dt><dd>{data.today.serious}</dd></div><div><dt>Usual wait to be called</dt><dd>{data.today.wait ?? '–'}{data.today.wait !== null && <small> min</small>}</dd></div></dl>
    <div className="er-parts"><div>
      {!data.patients.length && <Calm title="Nobody is in Emergency.">New arrivals appear here by themselves.</Calm>}
      {groups.map((g) => <section key={g.level ?? 0} className="er-level"><h2><Level level={g.level} /> <span className="muted">{g.list.length}</span></h2><ul>{g.list.map(card)}</ul></section>)}
      {seeing.length > 0 && <section className="er-level"><h2>With a doctor <span className="muted">{seeing.length}</span></h2><ul>{seeing.map(card)}</ul></section>}
    </div><aside>
      <section><h2>On the way</h2>{data.coming.length ? <ul className="rows">{data.coming.map((c) => <li key={c.id} className={c.urgent ? 'urgent' : ''}><span><strong>{c.problem}</strong><small>{c.patient || 'Name not known'}{c.ambulance && `, ${c.ambulance}`}</small>{c.condition}</span><b>{c.dueAt ? `${Math.max(0, Math.ceil((Date.parse(c.dueAt) - now) / 60_000))} min` : 'With the patient'}</b></li>)}</ul> : <p>No ambulance is bringing anyone.</p>}</section>
      <section><h2>Free beds</h2><ul className="rows">{data.beds.map((b) => <li key={b.id}><span><strong>{b.name}</strong><small>{[b.cleaning && `${b.cleaning} being cleaned`, b.waiting && `${b.waiting} waiting for a bed`].filter(Boolean).join(', ') || 'Nobody waiting'}</small></span><b>{b.free} of {b.beds}</b></li>)}</ul><Link to="/wards">See every bed</Link></section>
    </aside></div>
    {assessing && <TriageForm ticket={assessing} onClose={() => setAssessing(null)} onSaved={() => { setAssessing(null); void reload() }} />}</div>
}

// ---- Laboratory and pharmacy ----
type Work = { id: number; fileId: number; name: string; at: string; doctor: string; what: string; detail?: string; inStock?: number | null; token: string | null; place: 'ward' | 'now' | 'here' | 'coming' | 'later'; bed?: string; urgent?: boolean }
type Supply = { id: number; fileId: number; name: string; at: string; who: string; what: string; detail: string; allergyReason: string | null; inStock: number | null; bed: string }
type Done = { name: string; n: number; minutes: number | null; outside?: number; inStock?: number | null }
const PLACE = { ward: ['On the wards', 'They’re in bed, so go to them.'], now: ['At the counter', 'Do these first.'], here: ['Waiting here', 'They’ve checked in.'], coming: ['On their way', 'They have a token but haven’t checked in.'], later: ['Still with a doctor or elsewhere', 'Get ready early if you have time.'] } as const
export function ServiceWork({ watch }: { watch: number[] }) {
  const { data, error, now, reload } = useList<{ kind: 'lab' | 'imaging' | 'pharmacy'; work: Work[]; done: Done[]; supplies?: Supply[] }>('/care/worklist', [...watch, WARDS, HOUSE]), { problem, send } = useSend(reload)
  const [refusing, setRefusing] = useState<Supply | null>(null)
  if (!data) return <p>{error || 'Loading…'}</p>
  const scans = data.kind === 'imaging', lab = data.kind === 'lab' || scans, none = data.work.filter((w) => w.inStock === 0)
  const patients = (list: Work[]) => [...new Map(list.map((w) => [w.fileId, list.filter((x) => x.fileId === w.fileId)])).values()]
  return <div className="wards"><Head title={scans ? 'Scans to do' : lab ? 'Tests to do' : 'Medicines to prepare'}>{lab ? 'Everything ordered, with the wards and the people who are here first.' : 'Prepare before the patient reaches you, and see at once what’s missing.'}</Head><Wrong>{problem || error}</Wrong>
    {none.length > 0 && <p className="warning"><strong>Out of stock:</strong> {[...new Set(none.map((w) => w.what.split(',')[0]))].join('; ')}. <Link to="/stock">Open the stock room</Link></p>}
    {!!data.supplies?.length && <section><h2>For the wards ({data.supplies.length})</h2><p className="muted">Packs you send leave the shelf and join the patient’s bill.</p>
      <ul className="rows">{data.supplies.map((s) => <li key={s.id}><b className="work-token" /><span><strong>{s.what}</strong><span className="work-line">{s.name}, {s.bed}. {s.detail}</span>{s.allergyReason && <em>Ordered despite an allergy: {s.allergyReason}</em>}<small>{s.who}, {minutes(s.at, now)} min ago. {s.inStock === null ? 'Not counted in stock' : s.inStock ? `${s.inStock} packs left` : 'Out of stock'}</small></span>
        <form className="send-packs" onSubmit={(e) => { e.preventDefault(); void send(`/care/ward-supplies/${s.id}`, { packs: Number(new FormData(e.currentTarget).get('packs')) }) }}><label>Packs<input name="packs" type="number" min={1} max={50} defaultValue={1} required /></label><button className="primary" disabled={s.inStock === 0} aria-label={`Send ${s.what} for ${s.name}`}>Send</button><button type="button" className="plain" onClick={() => setRefusing(s)} aria-label={`Can’t send ${s.what} for ${s.name}`}>Can’t send</button></form></li>)}</ul></section>}
    {refusing && <Dialog title={`Can’t send ${refusing.what}`} action="Tell the ward" onClose={() => setRefusing(null)} onSend={async (f) => await send(`/care/ward-supplies/${refusing.id}`, { packs: null, note: f.note }) ? null : 'That didn’t work. Try again.'}><label>Reason<input name="note" required minLength={3} maxLength={200} autoFocus autoComplete="off" placeholder="Out of stock until Monday" /></label></Dialog>}
    {!data.work.length && !data.supplies?.length && <section><Calm title={scans ? 'No scans are waiting.' : lab ? 'No tests are waiting.' : 'No medicines are waiting.'} icon={scans ? 'scan' : lab ? 'flask' : 'pill'}>What doctors order appears here at once.</Calm></section>}
    {(Object.keys(PLACE) as Work['place'][]).map((k) => { const list = patients(data.work.filter((w) => w.place === k)); return list.length > 0 && <section key={k}><h2>{PLACE[k][0]} ({list.length})</h2><p className="muted">{PLACE[k][1]}</p>
      <ul className="rows">{list.map((ws) => <li key={ws[0].fileId}><b className="work-token">{ws[0].token ?? ''}</b><span><strong>{ws[0].name}</strong>{ws.map((w) => <span key={w.id} className="work-line">{w.what}{w.detail && (scans ? `: ${w.detail}` : `, ${w.detail.toLowerCase()}`)}{w.inStock === 0 && <em>Out of stock</em>}{w.urgent && <em>Urgent</em>}</span>)}<small>{ws[0].bed && `${ws[0].bed}. `}{ws[0].doctor === 'Autopilot' ? 'Ordered' : `${ws[0].doctor},`} {minutes(ws[0].at, now)} min ago</small></span><Link className="button" to={`/patient/${ws[0].fileId}`} aria-label={`Open ${ws[0].name}`}>{scans ? 'Take and report' : lab ? 'Enter results' : 'Hand over'}</Link></li>)}</ul></section> })}
    <section><h2>{lab ? 'Finished today' : 'Given today'}</h2>{data.done.length ? <div className="scroll"><table><thead><tr><th>{scans ? 'Scan' : lab ? 'Test' : 'Medicine'}</th><th>{lab ? 'Done' : 'Given'}</th><th>Usual time from order</th><th>{scans ? 'To read first' : lab ? 'Outside the usual' : 'Packs left'}</th></tr></thead><tbody>{data.done.map((d) => <tr key={d.name}><th scope="row">{d.name}</th><td>{d.n}</td><td>{d.minutes ?? '–'} min</td><td>{lab ? d.outside : d.inStock ?? 'Not counted'}</td></tr>)}</tbody></table></div> : <p>Nothing yet today.</p>}</section></div>
}
