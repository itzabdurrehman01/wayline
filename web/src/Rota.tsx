/** @jsxImportSource ./say/page */
import { useState } from 'react'
import { api, dayName, HOUSE, useLive, type User } from './api.ts'
import { Confirm } from './Console.tsx'
import { CallList, type ToCall } from './ui.tsx'
import { Dialog, useSend } from './Wards.tsx'

type Shift = { id: number; userId: number | null; role: string; queueId: number | null; wardId: number | null; place: string | null; day: string; from: string; to: string; past: boolean }
type Person = { id: number; name: string; role: string; queueIds: number[]; department: string | null }
type Leave = { id: number; userId: number; name: string; from: string; to: string; reason: keyof typeof REASONS; note: string; status: 'asked' | 'approved' | 'refused'; mine: boolean; shifts: number }
type Brief = { day: string; from: string; to: string }
type Swap = { id: number; status: 'asked' | 'agreed'; from: string; to: string; mine: boolean; forMe: boolean; shift: Brief; back: Brief | null }
type Named = { id: number; name: string }
type Week = { people: Person[]; shifts: Shift[]; away: { userId: number; from: string; to: string; reason: keyof typeof REASONS | null }[]; mine: Shift[]; open: Shift[]; leave: Leave[]; swaps: Swap[]; queues: (Named & { rota: boolean })[]; wards: Named[] }
type Answer = { saved: boolean; inTheWay: number; toCall: ToCall[] }

const REASONS = { holiday: 'Holiday', sick: 'Sick', other: 'Other' }
const ROLES: Record<string, string> = { staff: 'Doctors, laboratory and pharmacy', nurse: 'Nurses', reception: 'Reception', cashier: 'Cashiers', support: 'Support team', admin: 'Administrators' }
const localDay = (d: Date) => d.toLocaleDateString('en-CA')
const move = (day: string, by: number) => { const d = new Date(`${day}T12:00`); d.setDate(d.getDate() + by); return localDay(d) }
const monday = (day: string) => move(day, -((new Date(`${day}T12:00`).getDay() + 6) % 7))
const brief = (s: Brief) => `${dayName(s.day)}, ${s.from} to ${s.to}`
const days = (l: { from: string; to: string }) => l.from === l.to ? dayName(l.from) : `${dayName(l.from)} to ${dayName(l.to)}`
/** People who can work this kind of shift. */
const able = (people: Person[], s: { role: string; queueId: number | null }) => people.filter((p) => p.role === s.role && (!s.queueId || p.queueIds.includes(s.queueId)))

export function Rota({ user }: { user: User }) {
  const today = localDay(new Date())
  const [week, setWeek] = useState(() => monday(today))
  const { data, error, reload } = useLive<Week>(`/rota?week=${week}`, [HOUSE])
  const { problem, send } = useSend(reload)
  const [adding, setAdding] = useState<{ person: Person | null; day: string } | null>(null)
  const [editing, setEditing] = useState<Shift | null>(null)
  const [leaving, setLeaving] = useState(false)
  const [swapping, setSwapping] = useState<Shift | null>(null)
  const [sure, setSure] = useState<{ path: string; body: object; count: number } | null>(null)
  const [told, setTold] = useState('')
  const [calls, setCalls] = useState<ToCall[]>([])
  const admin = user.can.includes('rota'), week7 = Array.from({ length: 7 }, (_, i) => move(week, i))

  /** Changes that may leave booked patients without a doctor are asked about first. */
  async function change(path: string, body: object, certain = false) {
    setTold('')
    const r: Answer | null = await send(path, { ...body, cancelBooked: certain })
    if (r && !r.saved) setSure({ path, body, count: r.inTheWay })
    else if (r) { setSure(null); if (r.toCall.length) setCalls(r.toCall) }
    else setSure(null)
    return !!r
  }
  const chip = (s: Shift) => {
    // A doctor's queue usually has their own name, already at the start of the row.
    const place = s.place !== data?.people.find((p) => p.id === s.userId)?.name && s.place
    const label = <><b>{s.from}–{s.to}</b>{place && <small>{place}</small>}</>
    return admin && !s.past ? <button key={s.id} className={`shift${s.userId ? '' : ' open'}`} onClick={() => setEditing(s)} aria-label={`Change shift, ${brief(s)}`}>{label}</button> : <span key={s.id} className={`shift${s.userId ? '' : ' open'}`}>{label}</span>
  }
  const uncovered = data?.shifts.filter((s) => !s.userId) ?? []
  return (
    <div className="wards rota">
      <div className="title"><div><h1>Rota</h1><p>{dayName(week, { day: 'numeric', month: 'long' })} to {dayName(week7[6], { day: 'numeric', month: 'long', year: 'numeric' })}</p></div>
        <span className="row"><button onClick={() => setWeek(move(week, -7))}>Week before</button>{week !== monday(today) && <button onClick={() => setWeek(monday(today))}>This week</button>}<button onClick={() => setWeek(move(week, 7))}>Next week</button></span>
        {admin && <button onClick={async () => { setTold(''); const r = await send('/rota/copy', { week }); if (r) { setTold(`${r.added} ${r.added === 1 ? 'shift' : 'shifts'} copied${r.skipped ? `. ${r.skipped} left out because of leave, or already planned` : ''}.`); setWeek(move(week, 7)) } }}>Copy to next week</button>}</div>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}{told && <p className="ok" role="status">{told}</p>}
      {calls.length > 0 && <section className="to-phone"><div className="heading"><h2>Phone {calls.length === 1 ? 'this patient' : `these ${calls.length} patients`}</h2><button onClick={() => setCalls([])}>I’ve phoned them</button></div><p>Their appointments are cancelled, but no message reaches them.</p><CallList people={calls} /></section>}
      {!data ? !error && <p>Loading…</p> : <>
        <Decisions data={data} admin={admin} change={change} send={send} />
        {!admin && <div className="pair">
          <section><h2>Your next shifts</h2>{data.mine.length ? <ul className="rows">{data.mine.slice(0, 6).map((s) => <li key={s.id}><span><strong>{brief(s)}</strong><small>{s.place}</small></span>{!s.past && !data.swaps.some((w) => w.mine && w.shift.day === s.day && w.shift.from === s.from) && <button aria-label={`Swap ${brief(s)}`} onClick={() => setSwapping(s)}>Swap</button>}</li>)}</ul> : <p>You have no shifts planned.</p>}
            <button className="next" onClick={() => setLeaving(true)}>Ask for leave</button></section>
          <section><h2>Shifts you could take</h2>{data.open.length ? <ul className="rows">{data.open.slice(0, 6).map((s) => <li key={s.id}><span><strong>{brief(s)}</strong><small>{s.place}</small></span><button aria-label={`Take ${brief(s)}`} onClick={() => send(`/rota/shifts/${s.id}/take`, {})}>Take it</button></li>)}</ul> : <p>Every shift you could do is covered.</p>}</section>
        </div>}
        <div className="scroll"><table className="week"><thead><tr><th>Who</th>{week7.map((d) => <th key={d} className={d === today ? 'today' : ''}>{dayName(d, { weekday: 'short', day: 'numeric' })}</th>)}</tr></thead>
          <tbody>
            {(uncovered.length > 0 || admin) && <tr className="needed"><th scope="row">Needs someone<small>{uncovered.length ? `${uncovered.length} open` : 'All covered'}</small></th>{week7.map((d) => <td key={d} className={d === today ? 'today' : ''}>{uncovered.filter((s) => s.day === d).map(chip)}{admin && d >= today && <button className="add" aria-label={`Add an open shift on ${dayName(d)}`} onClick={() => setAdding({ person: null, day: d })}>+</button>}</td>)}</tr>}
          </tbody>
          {Object.entries(ROLES).map(([role, title]) => { const people = data.people.filter((p) => p.role === role && (role !== 'admin' || data.shifts.some((s) => s.userId === p.id))); return people.length > 0 && <tbody key={role}><tr className="group"><th colSpan={8} scope="rowgroup">{title}</th></tr>
            {people.map((p) => <tr key={p.id} className={p.id === user.id ? 'you' : ''}><th scope="row">{p.name}{p.department && <small>{p.department}</small>}</th>{week7.map((d) => {
              const away = data.away.find((a) => a.userId === p.id && a.from <= d && a.to >= d)
              return <td key={d} className={d === today ? 'today' : ''}>{away && <span className="away">{away.reason ? REASONS[away.reason] : 'Away'}</span>}{data.shifts.filter((s) => s.userId === p.id && s.day === d).map(chip)}{admin && !away && d >= today && <button className="add" aria-label={`Add a shift for ${p.name} on ${dayName(d)}`} onClick={() => setAdding({ person: p, day: d })}>+</button>}</td>
            })}</tr>)}</tbody> })}
        </table></div>
        {data.queues.some((q) => q.rota) && <p className="muted next">Patients can book {data.queues.filter((q) => q.rota).map((q) => q.name).join(', ')} only while someone is on shift.</p>}
      </>}
      {adding && data && <AddShift data={data} {...adding} onClose={() => setAdding(null)} onSaved={reload} />}
      {editing && data && <Dialog title={brief(editing)} action="Save" onClose={() => setEditing(null)} onSend={async (f) => { await change(`/rota/shifts/${editing.id}/${f.who === 'remove' ? 'remove' : 'assign'}`, f.who === 'remove' ? {} : { userId: Number(f.who) || null }); return null }}>
        {editing.place && <p>{editing.place}</p>}
        <label>Who works it?<select name="who" defaultValue={editing.userId ?? ''}><option value="">Leave it open for a colleague</option>{able(data.people, editing).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="remove">Nobody. Remove this shift</option></select></label>
      </Dialog>}
      {leaving && <Dialog title="Ask for leave" action="Send request" onClose={() => setLeaving(false)} onSend={async (f) => { try { await api('/rota/leave', f); void reload(); return null } catch (e) { return (e as Error).message } }}>
        <div className="row-form"><label>First day<input name="from" type="date" min={today} required /></label><label>Last day<input name="to" type="date" min={today} required /></label></div>
        <label>Reason<select name="reason">{Object.entries(REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select><small>Only you and the administrators see this. Colleagues see that you’re away.</small></label>
        <label>Note (optional)<input name="note" maxLength={200} autoComplete="off" /></label>
      </Dialog>}
      {swapping && data && <SwapForm data={data} shift={swapping} user={user} onClose={() => setSwapping(null)} onSaved={reload} />}
      {sure && <Confirm title={`${sure.count} booked ${sure.count === 1 ? 'patient has' : 'patients have'} no doctor then`} text="Give the shift to someone else, or cancel their appointments. They’re told by app, email or text, and you’ll get a list of anyone to phone." yes={`Cancel ${sure.count} and save`} no="Go back" onClose={() => setSure(null)} onYes={async () => { await change(sure.path, sure.body, true) }} />}
    </div>
  )
}

function Decisions({ data, admin, change, send }: { data: Week; admin: boolean; change: (path: string, body: object) => Promise<boolean>; send: ReturnType<typeof useSend>['send'] }) {
  const decide = (yes: boolean, name: string, onClick: () => void) => <button className={yes ? 'primary' : ''} aria-label={`${yes ? 'Approve' : 'Refuse'} ${name}`} onClick={onClick}>{yes ? 'Approve' : 'Refuse'}</button>
  if (!data.leave.length && !data.swaps.length) return null
  return (
    <section><h2>{admin ? 'To decide' : 'Requests'}</h2><ul className="rows">
      {data.leave.map((l) => <li key={`l${l.id}`}><span><strong>{l.mine ? 'Your leave' : `${l.name} asks for leave`}, {days(l)}</strong><small>{REASONS[l.reason]}{l.note && `: ${l.note}`}. {l.status === 'asked' ? l.shifts ? `${l.shifts} ${l.shifts === 1 ? 'shift needs' : 'shifts need'} someone else` : 'No shifts on these days' : l.status === 'approved' ? 'Approved' : 'Refused'}</small></span>
        {admin && !l.mine && l.status === 'asked' ? <span className="acts">{decide(false, `leave for ${l.name}`, () => void change(`/rota/leave/${l.id}/decide`, { yes: false }))}{decide(true, `leave for ${l.name}`, () => void change(`/rota/leave/${l.id}/decide`, { yes: true }))}</span> : l.mine && l.status !== 'refused' && <button onClick={() => send(`/rota/leave/${l.id}/cancel`, {})}>Cancel leave</button>}</li>)}
      {data.swaps.map((w) => <li key={`w${w.id}`}><span><strong>{w.forMe && w.status === 'asked' ? `${w.from} asks you to work ${brief(w.shift)}` : `${w.to} works ${brief(w.shift)} instead of ${w.from}`}</strong><small>{w.back ? `${w.from} works ${brief(w.back)} in return` : 'Nothing in return'}. {w.status === 'asked' ? w.forMe ? 'An administrator decides after you agree' : `Waiting for ${w.to}` : 'Both agree, waiting for an administrator'}</small></span>
        {w.forMe && w.status === 'asked' ? <span className="acts"><button onClick={() => send(`/rota/swaps/${w.id}/answer`, { yes: false })}>Say no</button><button className="primary" onClick={() => send(`/rota/swaps/${w.id}/answer`, { yes: true })}>Agree</button></span>
          : admin && w.status === 'agreed' ? <span className="acts">{decide(false, `swap by ${w.from}`, () => void send(`/rota/swaps/${w.id}/decide`, { yes: false }))}{decide(true, `swap by ${w.from}`, () => void send(`/rota/swaps/${w.id}/decide`, { yes: true }))}</span> : w.mine && <button onClick={() => send(`/rota/swaps/${w.id}/cancel`, {})}>Cancel request</button>}</li>)}
    </ul></section>
  )
}

function AddShift({ data, person, day, onClose, onSaved }: { data: Week; person: Person | null; day: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const [role, setRole] = useState(person?.role ?? 'nurse')
  const queues = data.queues.filter((q) => !person || person.queueIds.includes(q.id)), start = monday(day), today = localDay(new Date())
  return (
    <Dialog title={person ? `Add a shift for ${person.name}` : 'Add an open shift'} action="Add shift" onClose={onClose} onSend={async (f, form) => {
      try { await api('/rota/shifts', { userId: person?.id ?? null, role, queueId: Number(f.queue) || null, wardId: Number(f.ward) || null, days: new FormData(form).getAll('day'), from: f.from, to: f.to }); void onSaved(); return null } catch (e) { return (e as Error).message }
    }}>
      {!person && <label>For<select value={role} onChange={(e) => setRole(e.target.value)}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
      {role === 'staff' && <label>Queue<select name="queue" required>{queues.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}</select></label>}
      {role === 'nurse' && <label>Ward<select name="ward"><option value="">Any, or the nurse station</option>{data.wards.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>}
      <div className="row-form"><label>Starts<input name="from" type="time" required defaultValue="08:00" /></label><label>Ends<input name="to" type="time" required defaultValue="16:00" /></label></div><small>If it ends earlier than it starts, it runs into the next morning.</small>
      <fieldset className="day-ticks"><legend>Days</legend>{Array.from({ length: 7 }, (_, i) => move(start, i)).filter((d) => d >= today).map((d) => <label key={d} className="check"><input type="checkbox" name="day" value={d} defaultChecked={d === day} />{dayName(d, { weekday: 'short', day: 'numeric' })}</label>)}</fieldset>
    </Dialog>
  )
}

function SwapForm({ data, shift, user, onClose, onSaved }: { data: Week; shift: Shift; user: User; onClose: () => void; onSaved: () => Promise<void> }) {
  const others = able(data.people, shift).filter((p) => p.id !== user.id)
  const [to, setTo] = useState(others[0]?.id ?? 0)
  const theirs = data.shifts.filter((s) => s.userId === to && !s.past)
  return (
    <Dialog title={`Swap ${brief(shift)}`} action="Ask" onClose={onClose} onSend={async (f) => {
      if (!to) return 'Nobody else does this work yet.'
      try { await api('/rota/swaps', { shiftId: shift.id, toId: to, returnId: Number(f.back) || null }); void onSaved(); return null } catch (e) { return (e as Error).message }
    }}>
      {others.length ? <><label>Colleague<select value={to} onChange={(e) => setTo(Number(e.target.value))}>{others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>You work in return<select name="back"><option value="">Nothing</option>{theirs.map((s) => <option key={s.id} value={s.id}>{brief(s)}</option>)}</select><small>Their shifts in the week on the page. They agree first, then an administrator.</small></label></> : <p>Nobody else does this work yet.</p>}
    </Dialog>
  )
}
