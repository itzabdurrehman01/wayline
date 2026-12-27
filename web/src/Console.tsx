/** @jsxImportSource ./say/page */
import { VideoCall } from './VideoCall.tsx'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { OnTheWay } from './Ambulances.tsx'
import { api, dayName, useLive, type Appointment, type Arrival, type Board, type Department, type Identity, type PatientFile, type Ticket, type User } from './api.ts'
import { QueueWork, Record } from './Record.tsx'
import { printSlip, Slip, type SlipData } from './Slip.tsx'
import { TriageForm } from './Triage.tsx'
import { Level, lineStyle, overdue, useHospital } from './ui.tsx'

const since = (iso: string, now: number) => Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000))

type Props = { user: User; id: number; focus?: number; embedded?: boolean }

/** `focus` marks one ticket. `embedded` leaves out what the tour doesn't need. */
export function Console({ user, id, focus, embedded }: Props) {
  const { data: board, setData, error, reload } = useLive<Board>(`/staff/queues/${id}`, [id])
  const [roomId, setRoomId] = useState<number | null>(() => Number(localStorage.getItem(`wayline.room.${id}`)) || null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState<Ticket | null>(null)
  const [assessing, setAssessing] = useState<Ticket | null>(null)
  const [identifying, setIdentifying] = useState<Ticket | null>(null)
  const [moving, setMoving] = useState<Ticket | 'all' | null>(null)
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t) }, [])

  // Arriving from a search, bring that patient into view once.
  const shown = !!board
  useEffect(() => { if (shown && focus && !embedded) document.querySelector('.line .focus')?.scrollIntoView({ block: 'center' }) }, [shown, focus, embedded])

  // N, S and F press the main button, unless someone is typing or a dialog is open.
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || document.querySelector('dialog[open]') || (e.target as HTMLElement).closest('input, select, textarea')) return
      document.querySelector<HTMLButtonElement>(`.sign-actions [data-key="${e.key.toLowerCase()}"]`)?.click()
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [])

  if (!board) return <p>{error || 'Loading…'}</p>
  const room = board.counters.find((c) => c.id === roomId) ?? board.counters[0]
  const current = board.tickets.find((t) => t.counterId === room?.id)
  const waiting = board.tickets.filter((t) => t.status === 'waiting')
  const skipped = board.tickets.filter((t) => t.status === 'skipped')
  const ready = waiting.filter((t) => t.checkedIn).length

  async function run(path: string, body: unknown = {}) {
    setBusy(true); setProblem('')
    try { setData(await api<Board>(path, body)); return true }
    catch (e) { setProblem((e as Error).message); void reload(); return false }
    finally { setBusy(false) }
  }
  const act = (t: Ticket, action: string, body?: unknown) => run(`/staff/tickets/${t.id}/${action}`, body)

  return (
    <div className={`console${embedded ? ' embedded' : ''}`} style={{ '--line': board.color } as React.CSSProperties}>
      <div className="title">
        <div>{embedded ? <h2>{board.name}</h2> : <h1>{board.name}</h1>}<p>{board.department}, {board.location.toLowerCase()}</p></div>
        {!embedded && <Link to={`/queue/${id}/poster`} className="button">Check-in poster</Link>}
        {board.emergency ? <p><strong>Always open.</strong> The sickest are seen first.</p> : <label className="inline">Queue is
          <select value={board.status} disabled={busy} onChange={(e) => run(`/staff/queues/${id}/status`, { status: e.target.value })}>
            <option value="open">Open</option><option value="paused">Paused</option><option value="closed">Closed to new patients</option>
          </select>
        </label>}
      </div>
      {board.arrival && !embedded && <Presence arrival={board.arrival} busy={busy} onSet={(body) => run(`/staff/queues/${id}/arrival`, body)} />}
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}

      {board.emergency && user.role === 'staff' && <OnTheWay />}
      <section className="sign" aria-live="polite">
        <div className="sign-room">
          {board.counters.length > 1
            ? <select aria-label="Your room" value={room?.id} onChange={(e) => { setRoomId(Number(e.target.value)); localStorage.setItem(`wayline.room.${id}`, e.target.value) }}>
                {board.counters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            : room?.name}
        </div>
        {current ? (
          <>
            <div className="sign-token" key={current.id}>{current.token}</div>
            <div className="sign-person">
              <strong>{current.patientName}</strong>
              <span>{current.status === 'called' ? current.byVideo ? 'Called, joining by video' : 'Called, on the way to you' : `With you for ${since(current.startedAt!, now)} min`}</span>
              {current.level && <span>Level {current.level}</span>}
              {current.priorityReason && <span>Priority: {current.priorityReason}</span>}
            </div>
            <div className="sign-actions">
              {current.status === 'called' ? <>
                <button className="go" disabled={busy} data-key="s" onClick={() => act(current, 'start')}>Start<kbd>S</kbd></button>
                <button disabled={busy} onClick={() => act(current, 'recall')}>Call again</button>
                <button disabled={busy} onClick={() => act(current, 'skip')}>Skip for now</button>
                <button disabled={busy} onClick={() => act(current, 'no-show')}>No-show</button>
              </> : <button className="go" disabled={busy} data-key="f" onClick={() => setSending(current)}>Finish<kbd>F</kbd></button>}
            </div>
          </>
        ) : (
          <>
            <div className="sign-person"><strong>{ready ? `${ready} ready to be seen` : 'Nobody is ready yet'}</strong>
              <span>{ready ? 'Call the next patient when your room is free.' : 'Patients appear here once they check in.'}</span></div>
            <div className="sign-actions"><button className="go" disabled={busy || !ready || !room} data-key="n" onClick={() => run(`/staff/queues/${id}/call-next`, { counterId: room.id })}>Call next patient<kbd>N</kbd></button></div>
          </>
        )}
      </section>

      {user.role === 'staff' && current?.byVideo && <VideoCall key={current.id} ticketId={current.id} who="staff" name={current.patientName} say={(words) => words} />}
      {user.role === 'staff' && !embedded && current?.status === 'serving' && current.fileId && <Record key={current.fileId} fileId={current.fileId} watch={[id]} />}

      <div className="columns">
        <section>
          {!embedded && <Appointments list={board.appointments} busy={busy} onAct={(a, action) => run(`/staff/appointments/${a.id}/${action}`)} />}
          <div className="heading"><h2>Waiting ({waiting.length})</h2>
            {!embedded && waiting.length > 1 && board.moveTo.length > 0 && <button onClick={() => setMoving('all')}>Move everyone</button>}</div>
          {waiting.length === 0 && <p>The queue is empty.</p>}
          <ol className="line">
            {waiting.map((t) => (
              <li key={t.id} className={`${t.checkedIn ? '' : 'away'}${t.id === focus ? ' focus' : ''}`}>
                <b>{t.token}</b>
                <span>{t.patientName}{t.byVideo && <small className="slot">By video</small>}{t.slot && <small className="slot">Booked for {t.slot}</small>}{t.priority && <em>Priority: {t.priorityReason}</em>}{board.emergency && <Level level={t.level} />}{board.emergency && overdue(t.level, t.joinedAt, now) > 0 && <em>{t.level ? `${overdue(t.level, t.joinedAt, now)} min past the time to be seen` : 'Needs assessing now'}</em>}</span>
                <span className="muted">{t.checkedIn ? `${since(t.joinedAt, now)} min` : 'Not here yet'}</span>
                <span className="acts">
                  {board.emergency && user.role === 'staff' && <button className={t.level ? 'plain' : ''} aria-label={`Assess ${t.patientName}`} onClick={() => setAssessing(t)}>{t.level ? 'Reassess' : 'Assess'}</button>}
                  {!embedded && user.role !== 'staff' && t.fileId && <button className="plain" aria-label={`Details of ${t.patientName}`} onClick={() => setIdentifying(t)}>Details</button>}
                  {!embedded && board.moveTo.length > 0 && <button className="plain" disabled={busy} aria-label={`Move ${t.patientName} to another queue`} onClick={() => setMoving(t)}>Move</button>}
                  {!t.checkedIn && <button disabled={busy} onClick={() => act(t, 'check-in')}>Check in</button>}
                </span>
              </li>
            ))}
          </ol>
          {skipped.length > 0 && <>
            <h2>Skipped ({skipped.length})</h2>
            <ol className="line">
              {skipped.map((t) => (
                <li key={t.id} className="away"><b>{t.token}</b><span>{t.patientName}</span>
                  <button disabled={busy} onClick={() => act(t, 'restore')}>Put back</button>
                  <button disabled={busy} onClick={() => act(t, 'no-show')}>No-show</button></li>
              ))}
            </ol>
          </>}
        </section>
        {!embedded && <aside>
          {user.role !== 'staff' && <AddPatient board={board} onAdded={setData} />}
          {user.role === 'staff' && <QueueWork queueId={id} />}
          <h2>Today</h2>
          <dl>
            <div><dt>Seen</dt><dd>{board.today.served}</dd></div>
            <div><dt>No-shows</dt><dd>{board.today.noShows}</dd></div>
            <div><dt>Average wait</dt><dd>{board.today.averageWait === null ? 'None yet' : `${board.today.averageWait} min`}</dd></div>
          </dl>
        </aside>}
      </div>
      {sending && <Finish ticket={sending} here={id} doctor={user.role === 'staff' && !embedded && board.kind === 'clinic'} onClose={() => setSending(null)}
        onFinish={async (route, advice) => { await act(sending, 'complete', { route, advice }); setSending(null) }} />}
      {assessing && <TriageForm ticket={{ id: assessing.id, name: assessing.patientName, token: assessing.token, level: assessing.level }} onClose={() => setAssessing(null)} onSaved={() => { setAssessing(null); void reload() }} />}
      {identifying && <Identify ticket={identifying} onClose={() => setIdentifying(null)} onSaved={() => { setIdentifying(null); void reload() }} />}
      {moving && <Move who={moving === 'all' ? `everyone waiting for ${board.name}` : moving.patientName} count={moving === 'all' ? waiting.length : 1} board={board} onClose={() => setMoving(null)}
        onMove={async (to) => { await run(`/staff/queues/${id}/move`, { to, ticketIds: moving === 'all' ? undefined : [moving.id] }); setMoving(null) }} />}
    </div>
  )
}

function Presence({ arrival, busy, onSet }: { arrival: Arrival; busy: boolean; onSet: (body: { arrived: boolean; lateMinutes?: number }) => void }) {
  const hours = arrival.opens ? `Hours today: ${arrival.opens} to ${arrival.closes}.` : ''
  if (arrival.arrived) return <div className="presence"><p><strong>Patients can see that the doctor is here.</strong> {hours}</p><button disabled={busy} onClick={() => onSet({ arrived: false })}>Not here</button></div>
  return (
    <div className="presence">
      <p><strong>{arrival.lateMinutes ? `Patients are told to expect a ${arrival.lateMinutes} min delay.` : 'The doctor hasn’t arrived yet.'}</strong> {hours}</p>
      <label className="inline">Delay
        <select value={arrival.lateMinutes} disabled={busy} onChange={(e) => onSet({ arrived: false, lateMinutes: Number(e.target.value) })}>
          {[...new Set([0, 15, 30, 45, 60, 90, 120, arrival.lateMinutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m ? `${m} min` : 'None'}</option>)}
        </select>
      </label>
      <button className="primary" disabled={busy} onClick={() => onSet({ arrived: true })}>Doctor is here</button>
    </div>
  )
}

function Appointments({ list, busy, onAct }: { list: Appointment[]; busy: boolean; onAct: (a: Appointment, action: 'arrive' | 'cancel') => Promise<boolean> }) {
  const [cancelling, setCancelling] = useState<Appointment | null>(null)
  if (!list.length) return null
  const row = (a: Appointment) => (
    <li key={a.id} className={a.lapsed ? 'lapsed' : ''}><b>{a.time}</b>
      <span>{a.patientName}<small>{[!a.today && dayName(a.day), a.lapsed ? 'Time has passed. They can still join the line.' : a.lateMinutes ? `Running ${a.lateMinutes} min late` : '', a.phone].filter(Boolean).join(', ')}</small></span>
      <button disabled={busy} aria-label={`Cancel ${a.patientName} at ${a.time}`} onClick={() => setCancelling(a)}>Cancel</button>
      {a.today && <button className="primary" disabled={busy} aria-label={`Check in ${a.patientName}`} onClick={() => onAct(a, 'arrive')}>Check in</button>}
    </li>
  )
  const today = list.filter((a) => a.today), later = list.filter((a) => !a.today)
  return (
    <div className="booked">
      <h2>Appointments today ({today.length})</h2>
      {today.length ? <ol>{today.slice(0, 3).map(row)}</ol> : <p>No more appointments today.</p>}
      {today.length > 3 && <details><summary>Later today ({today.length - 3})</summary><ol>{today.slice(3).map(row)}</ol></details>}
      {later.length > 0 && <details><summary>Other days ({later.length})</summary><ol>{later.map(row)}</ol></details>}
      {cancelling && <Confirm title={`Cancel ${cancelling.patientName}’s appointment?`} text={`${dayName(cancelling.day)} at ${cancelling.time}. The time opens up for someone else. ${cancelling.phone ? `Call them on ${cancelling.phone} to let them know.` : 'People who booked in the app are told straight away.'}`}
        yes="Cancel appointment" no="Keep it" onClose={() => setCancelling(null)} onYes={async () => { await onAct(cancelling, 'cancel'); setCancelling(null) }} />}
    </div>
  )
}

export function Confirm({ title, text, yes, no, onYes, onClose }: { title: string; text: string; yes: string; no: string; onYes: () => Promise<void>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="confirm-title">
      <h2 id="confirm-title">{title}</h2><p>{text}</p>
      <div className="dialog-actions"><button autoFocus onClick={() => dialog.current?.close()}>{no}</button>
        <button className="primary" disabled={busy} onClick={async () => { setBusy(true); await onYes() }}>{yes}</button></div>
    </dialog>
  )
}

function AddPatient({ board, onAdded }: { board: Board; onAdded: (b: Board) => void }) {
  const [later, setLater] = useState(false)
  return (
    <>
      <h2>Add a patient</h2>
      {board.bookable && <div className="segments" role="group" aria-label="When"><button aria-pressed={!later} onClick={() => setLater(false)}>Here now</button><button aria-pressed={later} onClick={() => setLater(true)}>Book a time</button></div>}
      {later ? <BookFor board={board} onAdded={onAdded} /> : <WalkIn board={board} onAdded={onAdded} />}
    </>
  )
}

/** A phone number and, if texts are set up, whether they agreed to get them and in which language. */
function Reach() {
  const [number, setNumber] = useState('')
  const [texts, setTexts] = useState(false)
  const [setup, setSetup] = useState({ texts: false, demo: false })
  const hospital = useHospital()
  useEffect(() => { api<typeof setup>('/config').then(setSetup).catch(() => {}) }, [])
  const offer = setup.texts && !!number.trim()
  return <>
    <label>Phone (optional)<input name="phone" type="tel" autoComplete="off" value={number} onChange={(e) => setNumber(e.target.value)} /></label>
    {offer && <label className="check"><input type="checkbox" name="texts" checked={texts} onChange={(e) => setTexts(e.target.checked)} /><span>They want text messages{setup.demo && <small>This is a demo, so no text is really sent.</small>}</span></label>}
    {offer && texts && hospital?.urdu && <label>Language of the texts<select name="language"><option value="en">English</option><option value="ur">Urdu</option></select></label>}
  </>
}
const reach = (form: HTMLFormElement) => { const { texts, ...rest } = Object.fromEntries(new FormData(form)) as Record<string, string>; return { ...rest, texts: !!texts } as Record<string, any> }

function BookFor({ board, onAdded }: { board: Board; onAdded: (b: Board) => void }) {
  const [days, setDays] = useState<{ day: string; times: string[] }[] | null>(null)
  const [day, setDay] = useState('')
  const [sent, setSent] = useState(0) // clears the phone and texts after each one
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const booked = board.appointments.map((a) => a.id).join()
  useEffect(() => { api<{ day: string; times: string[] }[]>(`/queues/${board.id}/slots`).then(setDays).catch((e) => setMessage({ ok: false, text: e.message })) }, [board.id, booked])
  const chosen = days?.find((d) => d.day === day) ?? days?.[0]
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget, body = reach(form)
    try {
      onAdded(await api<Board>(`/staff/queues/${board.id}/appointments`, body))
      setMessage({ ok: true, text: `Booked ${body.name} for ${dayName(body.day)} at ${body.time}.` })
      form.reset(); setSent((n) => n + 1)
    } catch (err) { setMessage({ ok: false, text: (err as Error).message }) }
  }
  if (days && !days.length) return <p>There are no free times in the next two weeks.</p>
  return (
    <form onSubmit={submit} className="stack">
      <label>Patient name<input name="name" required minLength={2} autoComplete="off" /></label>
      <Reach key={sent} />
      <label>Day<select name="day" value={chosen?.day ?? ''} onChange={(e) => setDay(e.target.value)}>{days?.map((d) => <option key={d.day} value={d.day}>{dayName(d.day)}</option>)}</select></label>
      <label>Time<select name="time" key={chosen?.day}>{chosen?.times.map((t) => <option key={t}>{t}</option>)}</select></label>
      <button className="primary" disabled={!chosen}>Book appointment</button>
      {message && <p className={message.ok ? 'ok' : 'error'} role="status">{message.text}</p>}
    </form>
  )
}

function WalkIn({ board: here, onAdded }: { board: Board; onAdded: (b: Board) => void }) {
  const [message, setMessage] = useState<{ ok: boolean; text: string; slip?: SlipData } | null>(null)
  const [priority, setPriority] = useState(false)
  const [sent, setSent] = useState(0)
  const [name, setName] = useState('')
  const [known, setKnown] = useState<Identity | null>(null)
  const matches = useFiles(known ? '' : name)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    try {
      const { token, code, board } = await api<{ token: string; code: string; board: Board }>(`/staff/queues/${here.id}/walk-in`, { ...reach(form), name: known?.name ?? name, fileId: known?.id })
      setMessage({ ok: true, text: `Added. Their token is ${token}.`, slip: { token, code, queue: here.name, place: `${here.department}, ${here.location.toLowerCase()}` } })
      form.reset(); setSent((n) => n + 1); setPriority(false); setName(''); setKnown(null); onAdded(board)
    } catch (err) { setMessage({ ok: false, text: (err as Error).message }) }
  }
  return (
    <form onSubmit={submit} className="stack">
      {known ? <p className="known"><span><strong>{known.name}</strong>{describe(known)}</span><button type="button" className="plain" onClick={() => setKnown(null)}>Change</button></p>
        : <label>Patient name<input name="name" required minLength={2} maxLength={80} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /></label>}
      {!known && matches.length > 0 && <div className="matches"><p>Been here before?</p>{matches.map((m) => <button key={m.id} type="button" onClick={() => setKnown(m)}><strong>{m.name}</strong><small>{describe(m)}</small></button>)}</div>}
      <Reach key={sent} />
      {!here.emergency && <label className="check"><input type="checkbox" checked={priority} onChange={(e) => setPriority(e.target.checked)} />See before others</label>}
      {priority && <label>Reason<input name="priorityReason" required placeholder="Elderly, disability, in pain" /></label>}
      <button className="primary">Add patient</button>
      {message && <p className={message.ok ? 'ok' : 'error'} role="status">{message.text}</p>}
      {message?.slip && <><Slip {...message.slip} /><button type="button" onClick={printSlip}>Print token</button></>}
    </form>
  )
}

const describe = (f: Identity) => [f.number, f.born && `born ${dayName(f.born, { day: 'numeric', month: 'short', year: 'numeric' })}`, f.phone, f.hasApp && 'uses the app'].filter(Boolean).join(', ')

/** Files that match a name, phone or hospital number as it's typed. */
function useFiles(text: string) {
  const [files, setFiles] = useState<Identity[]>([])
  const wanted = text.trim()
  useEffect(() => {
    if (wanted.length < 3) return setFiles([])
    let current = true
    const timer = setTimeout(() => { api<Identity[]>(`/staff/files?q=${encodeURIComponent(wanted)}`).then((f) => { if (current) setFiles(f) }).catch(() => { if (current) setFiles([]) }) }, 250)
    return () => { current = false; clearTimeout(timer) }
  }, [wanted])
  return files
}

/** Reception's view of a patient: who they are, never their health. */
function Identify({ ticket, onClose, onSaved }: { ticket: Ticket; onClose: () => void; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [person, setPerson] = useState<Identity | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const matches = useFiles(text).filter((m) => m.id !== person?.id)
  useEffect(() => { dialog.current?.showModal(); api<Identity>(`/staff/tickets/${ticket.id}/file`).then(setPerson).catch((e) => setError(e.message)) }, [ticket.id])
  const run = async (work: Promise<unknown>) => { setError(''); try { await work; onSaved() } catch (e) { setError((e as Error).message) } }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.currentTarget))
    void run(api(`/staff/files/${person!.id}`, { name: person!.name, ...f, born: f.born || null, sex: f.sex || null }, 'PUT'))
  }
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="who-title">
      <h2 id="who-title">{ticket.patientName}, {ticket.token}</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {person && <form onSubmit={submit}>
        <p>Hospital number {person.number}{person.hasApp && '. They use the patient app.'}</p>
        {!person.hasApp && <label>Name<input name="name" required minLength={2} maxLength={80} defaultValue={person.name} /></label>}
        <label>Phone<input name="phone" type="tel" defaultValue={person.phone ?? ''} /></label>
        <label>Date of birth<input name="born" type="date" defaultValue={person.born ?? ''} /></label>
        <label>Sex<select name="sex" defaultValue={person.sex ?? ''}><option value="">Not recorded</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select></label>
        {!person.hasApp && <details><summary>They’ve been here before</summary>
          <label>Find their older file<input value={text} onChange={(e) => setText(e.target.value)} placeholder="Name, phone or H-000012" autoComplete="off" /></label>
          <div className="matches">{matches.map((m) => <button key={m.id} type="button" onClick={() => run(api(`/staff/tickets/${ticket.id}/file`, { fileId: m.id }))}><strong>{m.name}</strong><small>{describe(m)}</small></button>)}</div>
          <small>Check their date of birth first. Today’s visit moves to the file you choose.</small></details>}
        <div className="dialog-actions"><button type="button" onClick={() => dialog.current?.close()}>Cancel</button><button className="primary">Save details</button></div>
      </form>}
    </dialog>
  )
}

function Finish({ ticket, here, doctor, onClose, onFinish }: { ticket: Ticket; here: number; doctor: boolean; onClose: () => void; onFinish: (route: number[], advice?: string) => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [departments, setDepartments] = useState<Department[]>([])
  const [advice, setAdvice] = useState('')
  const [route, setRoute] = useState<number[]>(ticket.route)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { dialog.current?.showModal(); api<Department[]>('/departments').then(async (d) => {
    setDepartments(d)
    if (!doctor || !ticket.fileId || ticket.route.length) return
    // Ordered tests and medicines already say where the patient goes next.
    const file = await api<PatientFile>(`/care/files/${ticket.fileId}`)
    const { scans } = await api<{ scans: { ticketId: number | null; status: string }[] }>(`/care/files/${ticket.fileId}/scans`)
    const at = d.find((x) => x.queues.some((q) => q.id === here))?.branchId
    const stop = (kind: string) => d.find((x) => x.kind === kind && x.branchId === at)?.queues[0]?.id
    const wanted = [file.orders?.some((o) => o.ticketId === ticket.id && o.status === 'ordered') && stop('lab'), scans.some((s) => s.ticketId === ticket.id && s.status === 'ordered') && stop('imaging'), file.prescriptions?.some((p) => p.ticketId === ticket.id && p.status === 'ordered') && stop('pharmacy')].filter((x) => typeof x === 'number')
    setRoute((r) => r.length ? r : wanted)
  }).catch((e) => setError(e.message)) }, [])
  // Patients are only sent on within the building they're in.
  const branch = departments.find((d) => d.queues.some((q) => q.id === here))?.branchId
  const all = departments.filter((d) => d.branchId === branch).flatMap((d) => d.queues.map((q) => ({ ...q, department: d.name, color: d.color })))
  const stops = route.map((id) => all.find((q) => q.id === id)).filter((q) => q !== undefined)
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="finish-title">
      <h2 id="finish-title">Where does {ticket.patientName} go next?</h2>
      <p>Choose each stop in order. They join the first queue straight away, then move on by themselves.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="choices">
        {all.filter((q) => q.id !== here).map((q) => {
          const at = route.indexOf(q.id)
          return (
            <button key={q.id} type="button" aria-pressed={at >= 0} style={{ '--line': q.color } as React.CSSProperties}
              onClick={() => setRoute((r) => r.includes(q.id) ? r.filter((x) => x !== q.id) : [...r, q.id])}>
              <span><strong>{q.department}</strong>{q.name}</span><span className="muted">{at >= 0 ? `Stop ${at + 1}` : `${q.waiting} waiting`}</span>
            </button>
          )
        })}
      </div>
      <label>Advice for the patient (optional)<textarea rows={2} maxLength={500} value={advice} onChange={(e) => setAdvice(e.target.value)} placeholder="Take with food. Come back in a week." /><small>Shown only in the patient’s own app.</small></label>
      <div className="dialog-actions">
        <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
        <button className="primary" disabled={busy || (!departments.length && route.length > 0)} onClick={async () => { setBusy(true); await onFinish(route, advice.trim() || undefined) }}>
          {stops.length ? `Finish and send to ${stops[0].department}` : 'Finish visit'}
        </button>
      </div>
    </dialog>
  )
}

function Move({ who, count, board, onClose, onMove }: { who: string; count: number; board: Board; onClose: () => void; onMove: (to: number) => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [to, setTo] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="move-title">
      <h2 id="move-title">Move {who}?</h2>
      <p>{count > 1 ? 'They join the end of the new line in the same order, with new tokens.' : 'They join the end of the new line with a new token.'} Urgent cases and booked times are kept, and people with the app are told.</p>
      <div className="choices">{board.moveTo.map((q) => (
        <button key={q.id} type="button" aria-pressed={to === q.id} style={lineStyle(board.color)} onClick={() => setTo(q.id)}><strong>{q.name}</strong><span className="muted">{q.waiting} waiting</span></button>
      ))}</div>
      <div className="dialog-actions"><button type="button" onClick={() => dialog.current?.close()}>Go back</button>
        <button className="primary" disabled={busy || !to} onClick={async () => { setBusy(true); await onMove(to!) }}>{count > 1 ? `Move ${count} patients` : 'Move patient'}</button></div>
    </dialog>
  )
}
