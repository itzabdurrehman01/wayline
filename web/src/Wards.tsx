/** @jsxImportSource ./say/page */
import { StayMonitor } from './Monitors.tsx'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { api, dayName, useLive, WARDS, type User } from './api.ts'
import { PatientBlood } from './Blood.tsx'
import { Confirm } from './Console.tsx'
import { WardTests } from './Scans.tsx'
import { Record as PatientRecord, type Send } from './Record.tsx'
import { useDemo, useHospital } from './ui.tsx'

type Bed = { id: number; name: string; state: 'ready' | 'cleaning' | 'closed'; taken: boolean; changedAt: string; stay: { id: number; name: string; admittedAt: string; doctor: string; mine: boolean; late: number } | null }
type Ward = { id: number; name: string; location: string; visitFrom: string; visitTo: string; visitors: number; beds: Bed[] }
type Request = { id: number; name: string; number: string; reason: string; ward: string; wardId: number; askedAt: string; doctor: string; mine: boolean }
type Beds = { wards: Ward[]; waiting: Request[]; waitingCount: number }
export type Due = { kind: 'dose' | 'task'; id: number; stay: number; name: string; number: string; bed: string; what: string; note: string; dueAt: string; allergies: string[] }

const clock = (at: string) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const isToday = (at: string) => new Date(at).toDateString() === new Date().toDateString()
const when = (at: string) => isToday(at) ? clock(at) : `${new Date(at).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${clock(at)}`
const fields = (form: HTMLFormElement) => Object.fromEntries(new FormData(form)) as Record<string, string>
const lateBy = (at: string) => Math.floor((Date.now() - Date.parse(at)) / 60_000)

/** Sends a change, reloads, and keeps what went wrong for the page to show. */
export function useSend(reload: () => Promise<void>) {
  const [problem, setProblem] = useState('')
  const send: Send = async (path, body, method) => {
    setProblem('')
    try { const r = await api<any>(path, body, method); await reload(); return r ?? true } catch (e) { setProblem((e as Error).message); void reload(); return null }
  }
  return { problem, send }
}

export function Dialog({ title, action, onClose, onSend, children }: { title: string; action: string; onClose: () => void; onSend: (f: Record<string, string>, form: HTMLFormElement) => Promise<string | null>; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="dialog-title"><form onSubmit={async (e) => {
      e.preventDefault(); setBusy(true)
      const wrong = await onSend(fields(e.currentTarget), e.currentTarget)
      setBusy(false); setError(wrong ?? ''); if (wrong === null) dialog.current?.close()
    }}>
      <h2 id="dialog-title">{title}</h2>{children}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="button" onClick={() => dialog.current?.close()}>Cancel</button><button className="primary" disabled={busy}>{action}</button></div>
    </form></dialog>
  )
}

/** Inside a consultation: ask for a bed. */
export function AskForBed({ ticketId, send }: { ticketId: number; send: Send }) {
  const [wards, setWards] = useState<Ward[] | null>(null)
  return (
    <details onToggle={(e) => { if (e.currentTarget.open && !wards) api<Beds>('/care/wards').then((b) => setWards(b.wards)).catch(() => setWards([])) }}><summary>Admit to a ward</summary>
      {wards && !wards.length && <p>No wards are set up.</p>}
      {!!wards?.length && <form className="row-form" onSubmit={(e) => { e.preventDefault(); const f = fields(e.currentTarget); void send(`/care/tickets/${ticketId}/admit`, { wardId: Number(f.ward), reason: f.reason }) }}>
        <label>Ward<select name="ward">{wards.map((w) => <option key={w.id} value={w.id}>{w.name}, {w.beds.filter((b) => !b.taken && b.state === 'ready').length} free</option>)}</select></label>
        <label>Reason<input name="reason" required minLength={3} maxLength={300} autoComplete="off" /></label><button>Ask for a bed</button>
      </form>}
    </details>
  )
}

function PickBed({ who, wards, wardId, onClose, onPick }: { who: string; wards: Ward[]; wardId: number | null; onClose: () => void; onPick: (bedId: number) => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  const free = wards.map((w) => ({ ...w, beds: w.beds.filter((b) => !b.taken && b.state === 'ready') })).sort((a, b) => Number(b.id === wardId) - Number(a.id === wardId))
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="bed-title"><h2 id="bed-title">Choose a bed for {who}</h2>
      {free.map((w) => <section key={w.id} className="pick"><h3>{w.name}</h3>{w.beds.length ? <div className="tests">{w.beds.map((b) => <button key={b.id} disabled={busy} onClick={async () => { setBusy(true); await onPick(b.id) }}>{b.name}</button>)}</div> : <p>No clean bed is free.</p>}</section>)}
      <div className="dialog-actions"><button onClick={() => dialog.current?.close()}>Cancel</button></div></dialog>
  )
}

const STATE = { ready: 'Free', cleaning: 'Being cleaned', closed: 'Closed' }
export function BedMap({ user }: { user: User }) {
  const { data, error, reload } = useLive<Beds>('/care/wards', [WARDS])
  const { problem, send } = useSend(reload)
  const [placing, setPlacing] = useState<Request | null>(null)
  if (!data) return <p>{error || 'Loading…'}</p>
  const nurse = user.role === 'nurse', staff = user.role !== 'admin'
  const beds = data.wards.flatMap((w) => w.beds), free = beds.filter((b) => !b.taken && b.state === 'ready').length
  return (
    <div className="wards">
      <h1>Beds</h1><p>{beds.filter((b) => b.taken).length} of {beds.length} beds taken, {free} free now{data.waitingCount > 0 && `, ${data.waitingCount} ${data.waitingCount === 1 ? 'person' : 'people'} waiting for one`}.</p>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      {data.waiting.length > 0 && <section><h2>Waiting for a bed</h2><ul className="rows">{data.waiting.map((r) => (
        <li key={r.id}><span><strong>{nurse || r.mine ? <Link to={`/stay/${r.id}`}>{r.name}</Link> : r.name}</strong>{r.reason}<small>{r.ward}, asked by {r.doctor} at {when(r.askedAt)}</small></span>
          {nurse && <button className="primary" aria-label={`Choose a bed for ${r.name}`} onClick={() => setPlacing(r)}>Choose a bed</button>}</li>))}</ul></section>}
      {!data.wards.length && <p>No wards are set up yet.{user.role === 'admin' && <> <Link to="/admin/wards">Add a ward</Link></>}</p>}
      {data.wards.map((w) => (
        <section key={w.id}><div className="heading"><h2>{w.name}</h2><span className="muted">{w.location}, visiting {w.visitFrom} to {w.visitTo}</span>{staff && <Link className="button" to={`/wards/${w.id}`}>Work due and handover</Link>}</div>
          <ul className="beds">{w.beds.map((b) => (
            <li key={b.id} className={b.taken ? `taken${b.stay?.late ? ' late' : ''}` : b.state}>
              <b>{b.name}</b>
              {b.stay ? <>{nurse || b.stay.mine ? <Link to={`/stay/${b.stay.id}`}>{b.stay.name}</Link> : <strong>{b.stay.name}</strong>}<small>{b.stay.doctor}, since {when(b.stay.admittedAt)}</small>{b.stay.late > 0 && <em>{b.stay.late} overdue</em>}{user.role === 'staff' && !b.stay.mine && <TakeOver stay={b.stay} send={send} />}</>
                : <><span>{b.taken ? 'Taken' : STATE[b.state]}</span>{nurse && (b.state === 'ready' ? <button className="plain" aria-label={`Close ${b.name} on ${w.name}`} onClick={() => send(`/care/beds/${b.id}`, { state: 'closed' })}>Close bed</button> : <button aria-label={`Mark ${b.name} on ${w.name} as ready`} onClick={() => send(`/care/beds/${b.id}`, { state: 'ready' })}>{b.state === 'cleaning' ? 'It’s clean' : 'Open bed'}</button>)}</>}
            </li>))}</ul></section>
      ))}
      {placing && <PickBed who={placing.name} wards={data.wards} wardId={placing.wardId} onClose={() => setPlacing(null)} onPick={async (bedId) => { await send(`/care/stays/${placing.id}/bed`, { bedId }); setPlacing(null) }} />}
    </div>
  )
}

function TakeOver({ stay, send }: { stay: { id: number; name: string; doctor: string }; send: Send }) {
  const [asking, setAsking] = useState(false)
  return <><button className="plain" aria-label={`Take over ${stay.name}`} onClick={() => setAsking(true)}>Take over</button>
    {asking && <Confirm title={`Take over ${stay.name}?`} text={`You become responsible instead of ${stay.doctor}, and can open the file. This is written in the notes.`} yes="Take over" no="Go back" onClose={() => setAsking(false)} onYes={async () => { await send(`/care/stays/${stay.id}/take-over`, {}); setAsking(false) }} />}</>
}

/** One dose or task that is due. `who` is left out on the patient's own page. */
export function DueRow({ d, who, nurse, lateMinutes, send }: { d: Omit<Due, 'name' | 'number' | 'bed' | 'stay'> & Partial<Due>; who: boolean; nurse: boolean; lateMinutes: number; send: Send }) {
  const [skipping, setSkipping] = useState(false)
  const [warning, setWarning] = useState('')
  const late = lateBy(d.dueAt)
  const path = d.kind === 'dose' ? `/care/ward-medicines/${d.id}/doses` : `/care/ward-tasks/${d.id}`
  async function give(sure = false) {
    const r = await send(path, d.kind === 'dose' ? { dueAt: d.dueAt, given: true, sure } : {})
    setWarning(r?.warning ?? '')
  }
  return (
    <li className={late > lateMinutes ? 'late' : ''}><time>{when(d.dueAt)}</time>
      <span><strong>{d.what}</strong>{d.note}{who && <small><Link to={`/stay/${d.stay}`}>{d.name}</Link>, {d.number}, {d.bed}{!!d.allergies?.length && <em>Allergic to {d.allergies.join(', ')}</em>}</small>}{late > lateMinutes && <em>{late < 120 ? `${late} min` : `${Math.floor(late / 60)} hours`} late</em>}</span>
      {nurse && !skipping && !warning && <span className="acts">{d.kind === 'dose' && <button onClick={() => setSkipping(true)} aria-label={`${d.what} not given`}>Not given</button>}<button className="primary" aria-label={`${d.what} ${d.kind === 'dose' ? 'given' : 'done'}`} onClick={() => give()}>{d.kind === 'dose' ? 'Given' : 'Done'}</button></span>}
      {warning && <div className="warning" role="alert"><strong>{warning}</strong><div className="actions"><button onClick={() => setWarning('')}>Go back</button><button onClick={() => give(true)}>Record it as given</button></div></div>}
      {skipping && <form className="row-form" onSubmit={async (e) => { e.preventDefault(); if (await send(path, { dueAt: d.dueAt, given: false, ...fields(e.currentTarget) })) setSkipping(false) }}>
        <label>Why not?<input name="note" required maxLength={200} placeholder="Asleep, refused, sick" autoFocus autoComplete="off" /></label><button type="button" onClick={() => setSkipping(false)}>Cancel</button><button className="primary">Save</button></form>}
    </li>
  )
}

type Vital = { temperature: number | null; systolic: number | null; diastolic: number | null; pulse: number | null; oxygen: number | null; at: string }
type Work = { id: number; name: string; location: string; lateMinutes: number; due: Due[]; patients: { stay: number; name: string; number: string; age: number | null; bed: string; reason: string; admittedAt: string; doctor: string; late: number; allergies: string[]; note: { text: string; at: string; by: string } | null; vitals: Vital | null }[] }
export function WardPage({ user }: { user: User }) {
  const { data, error, reload } = useLive<Work>(`/care/wards/${useParams().id}`, [WARDS])
  const { problem, send } = useSend(reload)
  if (!data) return <p>{error || 'Loading…'}</p>
  const readings = (v: Vital) => [v.temperature && `${Number(v.temperature)} °C`, v.systolic && `${v.systolic}/${v.diastolic}`, v.pulse && `pulse ${v.pulse}`, v.oxygen && `oxygen ${v.oxygen}%`].filter(Boolean).join(', ')
  return (
    <div className="wards">
      <Link to="/wards" className="back no-print">All beds</Link>
      <div className="heading"><h1>{data.name}</h1><button className="no-print" onClick={() => print()}>Print handover</button></div>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <section className="no-print"><h2>Due in the next two hours</h2>
        {data.due.length ? <ul className="due-list">{data.due.map((d) => <DueRow key={`${d.kind}${d.id}${d.dueAt}`} d={d} who nurse={user.role === 'nurse'} lateMinutes={data.lateMinutes} send={send} />)}</ul> : <p>Nothing is due.</p>}</section>
      <section><h2>Handover</h2>
        {!data.patients.length && <p>Nobody is on this ward.</p>}
        <ul className="handover">{data.patients.map((p) => (
          <li key={p.stay}><div><b>{p.bed}</b><strong><Link to={`/stay/${p.stay}`}>{p.name}</Link></strong><small>{p.number}{p.age !== null && `, ${p.age} years`}, {p.doctor}</small></div>
            <div><p>{p.reason}</p>{p.allergies.length > 0 && <em>Allergic to {p.allergies.join(', ')}</em>}{p.late > 0 && <em>{p.late} overdue</em>}{p.vitals && <small>{readings(p.vitals)} at {when(p.vitals.at)}</small>}</div>
            <div>{p.note ? <><p>{p.note.text}</p><small>{p.note.by}, {when(p.note.at)}</small></> : <p className="muted">No handover note yet.</p>}</div></li>))}</ul></section>
    </div>
  )
}

type Medicine = { supply: { status: 'asked' | 'sent' | 'refused'; packs: number | null; note: string; at: string } | null; id: number; medicine: string; dose: string; times: string[]; gapHours: number | null; note: string; allergyReason: string | null; stoppedAt: string | null; by: string; lastGiven: string | null }
type Summary = { diagnosis: string; treatment: string; medicines: string; advice: string; usualDoctor: string; at: string; by: string }
type Stay = {
  id: number; fileId: number; name: string; number: string; status: 'waiting' | 'in' | 'left' | 'cancelled'; reason: string; askedAt: string; admittedAt: string | null; leftAt: string | null; doctor: string; mine: boolean
  ward: string | null; wardId: number | null; bed: string | null; allergies: string[]; medicines: Medicine[]; doses: { id: number; medicine: string; dose: string; dueAt: string | null; given: boolean; note: string; at: string; by: string }[]
  due: { medicineId: number; dueAt: string }[]; tasks: { id: number; what: string; dueAt: string; repeatHours: number | null; doneAt: string | null; doneBy: string | null }[]
  notes: { id: number; text: string; handover: boolean; at: string; by: string; role: string }[]; operations: { id: number; what: string; startsAt: string; endsAt: string; status: string; theatre: string; surgeon: string }[]; summary: Summary | null; lateMinutes: number
}

export function StayPage({ user }: { user: User }) {
  const stayId = Number(useParams().id)
  const { data: s, error, reload } = useLive<Stay>(`/care/stays/${stayId}`, [WARDS])
  const { problem, send } = useSend(reload)
  const [open, setOpen] = useState<'leave' | 'cancel' | null>(null)
  const [wards, setWards] = useState<Ward[] | null>(null)
  const demo = useDemo()
  if (!s) return <p>{error || 'Loading…'}</p>
  const nurse = user.role === 'nurse', active = s.status === 'in' || s.status === 'waiting'
  const due = [...s.due.map((d) => { const m = s.medicines.find((m) => m.id === d.medicineId)!; return { kind: 'dose' as const, id: m.id, what: `${m.medicine}, ${m.dose}`, note: m.note, dueAt: d.dueAt, allergies: [] } }),
    ...s.tasks.filter((t) => !t.doneAt).map((t) => ({ kind: 'task' as const, id: t.id, what: t.what, note: t.repeatHours ? `Every ${t.repeatHours} hours` : '', dueAt: t.dueAt, allergies: [] }))].sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))
  return (
    <div className="wards stay">
      <Link to="/wards" className="back">All beds</Link>
      <div className="title"><div><h1>{s.name}</h1><p>{s.number}, {s.status === 'waiting' ? 'waiting for a bed' : s.status === 'in' ? `${s.ward}, ${s.bed}` : s.status === 'left' ? `went home ${when(s.leftAt!)}` : 'request cancelled'}. {s.reason}. Responsible: {s.doctor}.</p></div>
        {nurse && active && <button className={s.status === 'waiting' ? 'primary' : ''} onClick={() => api<Beds>('/care/wards').then((b) => setWards(b.wards)).catch(() => void reload())}>{s.status === 'waiting' ? 'Choose a bed' : 'Move to another bed'}</button>}
        {s.mine && s.status === 'waiting' && <button onClick={() => setOpen('cancel')}>Cancel request</button>}
        {s.mine && s.status === 'in' && <button className="primary" onClick={() => setOpen('leave')}>Send home</button>}
        {s.summary && <Link className="button primary" to={`/stay/${s.id}/letter`}>Discharge letter</Link>}
      </div>
      <p className={`allergies${s.allergies.length ? ' has' : ''}`}>{s.allergies.length ? <strong>Allergic to {s.allergies.join(', ')}.</strong> : 'No allergies are recorded. Ask before giving anything new.'}</p>
      {demo && active && <p className="demo-note">This is a public demo and other visitors can open this page, so write only invented details.</p>}
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <div className="stay-parts">
        <div>
          {s.status === 'in' && <StayMonitor user={user} stayId={s.id} />}
          {active && <section><h2>To do</h2>{due.length ? <ul className="due-list">{due.map((d) => <DueRow key={`${d.kind}${d.id}${d.dueAt}`} d={d} who={false} nurse={nurse && s.status === 'in'} lateMinutes={s.lateMinutes} send={send} />)}</ul> : <p>Nothing is due.</p>}<AddTask stayId={s.id} send={send} /></section>}
          <section><h2>Ward medicines</h2>
            {!s.medicines.length && <p>None ordered.</p>}
            <ul className="items">{s.medicines.map((m) => <li key={m.id} className={m.stoppedAt ? 'stopped' : ''}><span><strong>{m.medicine}, {m.dose}</strong>{m.gapHours ? `When needed, at least ${m.gapHours} hours apart` : m.times.join(', ')}{m.note && `. ${m.note}`}{m.allergyReason && <em>Given despite an allergy: {m.allergyReason}</em>}<small>{m.stoppedAt ? `Stopped ${when(m.stoppedAt)}` : m.lastGiven ? `Last given ${when(m.lastGiven)}` : 'Not given yet'}{!m.stoppedAt && m.supply && `. ${m.supply.status === 'asked' ? 'Pharmacy asked' : m.supply.status === 'sent' ? `${m.supply.packs} ${m.supply.packs === 1 ? 'pack' : 'packs'} sent ${when(m.supply.at)}` : `Pharmacy can’t send it: ${m.supply.note}`}`}</small></span>
              {!m.stoppedAt && <span className="acts">{s.mine && active && <button className="plain" aria-label={`Stop ${m.medicine}`} onClick={() => send(`/care/ward-medicines/${m.id}/stop`, {})}>Stop</button>}{nurse && active && m.supply?.status !== 'asked' && <button className="plain" aria-label={`Ask the pharmacy for ${m.medicine}`} onClick={() => send(`/care/ward-medicines/${m.id}/ask`, {})}>Ask for more</button>}{nurse && m.gapHours && s.status === 'in' && <button aria-label={`Give ${m.medicine} now`} onClick={() => send(`/care/ward-medicines/${m.id}/doses`, { dueAt: null, given: true })}>Give now</button>}</span>}</li>)}</ul>
            {s.mine && active && <OrderMedicine stayId={s.id} send={send} />}
            {s.doses.length > 0 && <details><summary>Doses recorded ({s.doses.length})</summary><ul className="earlier">{s.doses.map((d) => <li key={d.id}>{when(d.at)}: {d.medicine}, {d.given ? 'given' : 'not given'}{d.dueAt && ` (due ${when(d.dueAt)})`}{d.note && `, ${d.note.toLowerCase()}`}. {d.by}</li>)}</ul></details>}
          </section>
          <WardTests fileId={s.fileId} stayId={s.id} mine={s.mine && active} />
          {(s.operations.length > 0 || s.mine) && <section><h2>Operations</h2>{s.operations.length ? <ul className="items">{s.operations.map((o) => <li key={o.id}><span><strong>{o.what}</strong>{when(o.startsAt)} to {clock(o.endsAt)}, {o.theatre}, {o.surgeon}</span><span className="muted">{o.status === 'done' ? 'Done' : 'Booked'}</span></li>)}</ul> : <p>None booked.</p>}{active && <Link className="button" to="/theatres">Open the theatre plan</Link>}</section>}
          {active && <PatientBlood fileId={s.fileId} user={user} />}
        </div>
        <section><h2>Notes</h2>
          {active && <form className="stack" onSubmit={async (e) => { e.preventDefault(); const form = e.currentTarget, f = fields(form); if (await send(`/care/stays/${s.id}/notes`, { text: f.text, handover: f.handover === 'on' })) form.reset() }}>
            <label>New note<textarea name="text" rows={3} required minLength={2} maxLength={1500} /></label><label className="check"><input type="checkbox" name="handover" />Show at the next handover</label><button>Add note</button></form>}
          <ul className="notes">{s.notes.map((n) => <li key={n.id}>{n.handover && <strong>For handover</strong>}<p>{n.text}</p><small>{n.by}, {when(n.at)}</small></li>)}</ul>
          {!s.notes.length && <p>No notes yet.</p>}</section>
      </div>
      <details className="whole-file"><summary>Patient file and readings</summary><PatientRecord fileId={s.fileId} watch={[]} onStay /></details>
      {wards && <PickBed who={s.name} wards={wards} wardId={s.wardId} onClose={() => setWards(null)} onPick={async (bedId) => { await send(`/care/stays/${s.id}/bed`, { bedId }); setWards(null) }} />}
      {open === 'cancel' && <Confirm title={`Cancel the bed for ${s.name}?`} text="They stop waiting for a bed. Medicines ordered for the ward aren’t given." yes="Cancel request" no="Keep it" onClose={() => setOpen(null)} onYes={async () => { await send(`/care/stays/${s.id}/cancel`, {}); setOpen(null) }} />}
      {open === 'leave' && <Dialog title={`Send ${s.name} home`} action="Send home" onClose={() => setOpen(null)} onSend={async (f) => { try { await api(`/care/stays/${s.id}/leave`, f); void reload(); return null } catch (e) { return (e as Error).message } }}>
        <p>This is the discharge summary. The patient can read it in their app, and you can print it for their usual doctor.</p>
        <label>Diagnosis<input name="diagnosis" required minLength={2} maxLength={300} /></label>
        <label>What was done<textarea name="treatment" rows={3} required minLength={3} maxLength={3000} /></label>
        <label>Medicines at home<textarea name="medicines" rows={2} maxLength={2000} /></label>
        <label>Advice<textarea name="advice" rows={2} maxLength={2000} /></label>
        <label>Their usual doctor (optional)<input name="usualDoctor" maxLength={160} placeholder="Name and clinic" /></label>
      </Dialog>}
    </div>
  )
}

function AddTask({ stayId, send }: { stayId: number; send: Send }) {
  return (
    <details><summary>Add a task</summary><form className="row-form" onSubmit={async (e) => { e.preventDefault(); const form = e.currentTarget, f = fields(form); if (await send(`/care/stays/${stayId}/tasks`, { what: f.what, inMinutes: Number(f.in), repeatHours: f.repeat ? Number(f.repeat) : null })) form.reset() }}>
      <label>Task<input name="what" required minLength={3} maxLength={200} placeholder="Check temperature" autoComplete="off" /></label>
      <label>When<select name="in">{[[0, 'Now'], [30, 'In 30 min'], [60, 'In 1 hour'], [120, 'In 2 hours'], [240, 'In 4 hours'], [480, 'In 8 hours'], [1440, 'Tomorrow']].map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
      <label>Repeat<select name="repeat"><option value="">Once</option>{[1, 2, 4, 6, 8, 12, 24].map((h) => <option key={h} value={h}>Every {h === 1 ? 'hour' : `${h} hours`}</option>)}</select></label>
      <button>Add task</button></form></details>
  )
}

const PLANS = [['08:00', 'Once a day, 08:00'], ['22:00', 'At night, 22:00'], ['08:00, 20:00', 'Twice a day, 08:00 and 20:00'], ['06:00, 14:00, 22:00', 'Three times a day, 06:00, 14:00 and 22:00'], ['00:00, 06:00, 12:00, 18:00', 'Every 6 hours, from 00:00']]
function OrderMedicine({ stayId, send }: { stayId: number; send: Send }) {
  const [plan, setPlan] = useState(PLANS[0][0])
  const [warning, setWarning] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget, f = fields(form)
    const times = plan === 'needed' ? [] : (plan === 'other' ? f.times : plan).split(/[\s,]+/).filter(Boolean)
    const r = await send(`/care/stays/${stayId}/medicines`, { medicine: f.medicine, dose: f.dose, note: f.note, allergyReason: f.allergyReason ?? '', times, gapHours: plan === 'needed' ? Number(f.gap) : null })
    if (r?.saved) { form.reset(); setWarning(''); setPlan(PLANS[0][0]) } else if (r) setWarning(r.warning)
  }
  return (
    <details><summary>Order a medicine</summary><form className="row-form" onSubmit={submit} onChange={(e) => { if ((e.target as unknown as HTMLInputElement).name === 'medicine') setWarning('') }}>
      <label>Medicine<input name="medicine" required minLength={2} maxLength={120} placeholder="Paracetamol 500 mg" autoComplete="off" /></label>
      <label>Dose<input name="dose" required maxLength={60} placeholder="1 tablet" autoComplete="off" /></label>
      <label>When<select value={plan} onChange={(e) => setPlan(e.target.value)}>{PLANS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}<option value="other">Other times</option><option value="needed">Only when needed</option></select></label>
      {plan === 'other' && <label>Times<input name="times" required pattern="\s*\d\d:\d\d([\s,]+\d\d:\d\d)*\s*" placeholder="07:30, 19:30" autoComplete="off" /></label>}
      {plan === 'needed' && <label>Least hours between doses<input name="gap" type="number" min={1} max={72} required defaultValue={6} /></label>}
      <label>Note (optional)<input name="note" maxLength={200} placeholder="With food" autoComplete="off" /></label>
      {warning && <div className="warning" role="alert"><strong>{warning}</strong><label>Reason to order it anyway<input name="allergyReason" required maxLength={200} autoFocus autoComplete="off" /></label></div>}
      <button>{warning ? 'Order anyway' : 'Order medicine'}</button></form></details>
  )
}

/** The page a patient takes to their usual doctor. */
export function DischargeLetter() {
  const { id } = useParams()
  const hospital = useHospital()
  const [s, setStay] = useState<Stay | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api<Stay>(`/care/stays/${id}`).then(setStay).catch((e) => setError(e.message)) }, [id])
  if (!s?.summary) return <p>{error || (s ? 'There’s no discharge summary yet.' : 'Loading…')}</p>
  const day = (at: string) => dayName(new Date(at).toLocaleDateString('en-CA'), { day: 'numeric', month: 'long', year: 'numeric' })
  const h = s.summary, done = s.operations.filter((o) => o.status === 'done')
  return (
    <article className="summary letter">
      <div className="no-print actions"><button className="primary" onClick={() => print()}>Print letter</button><Link className="button" to={`/stay/${s.id}`}>Back to the stay</Link></div>
      <header><h1>{hospital?.name || 'Discharge summary'}</h1><p>{[hospital?.address, hospital?.phone].filter(Boolean).join(', ')}</p></header>
      {h.usualDoctor && <p>To {h.usualDoctor}</p>}
      <p><strong>{s.name}</strong>, {s.number}<br />In hospital from {day(s.admittedAt!)} to {day(s.leftAt!)}</p>
      {s.allergies.length > 0 && <p><strong>Allergic to {s.allergies.join(', ')}.</strong></p>}
      <div><h2>Diagnosis</h2><p>{h.diagnosis}</p></div><div><h2>What was done</h2><p>{h.treatment}</p>{done.map((o) => <p key={o.id}>{o.what}, {day(o.startsAt)}, {o.surgeon}</p>)}</div>
      {h.medicines && <div><h2>Medicines at home</h2><p>{h.medicines}</p></div>}{h.advice && <div><h2>Advice</h2><p>{h.advice}</p></div>}
      <p className="sign-here">{h.by}</p>
    </article>
  )
}
