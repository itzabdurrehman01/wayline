/** @jsxImportSource ./say */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { api, dayName, useLive, type Permission } from './api.ts'
import { HospitalMap, MapKey } from './HospitalMap.tsx'
import { CallList, type ToCall } from './ui.tsx'
import { Activity, FileViews } from './Insights.tsx'

type Overview = { queues: { id: number; name: string; department: string; color: string; status: string; waiting: number; served: number; noShows: number; averageWait: number | null }[] }
type Dept = { id: number; name: string; location: string; color: string; selfJoin: boolean; kind: string; emergency: boolean; branchId: number }
type Hours = { weekday: number; opens: string; closes: string }
type Booking = { from: string; to: string; minutes: number }
type Day = { queueId: number; day: string; opens: string | null; closes: string | null; note: string }
type Room = { id?: number; name: string }
type Queue = { id: number; departmentId: number; name: string; detail: string; prefix: string; dailyLimit: number; minutes: number; rooms: Room[]; hours: Hours[]; booking: Booking | null; rota: boolean; video: boolean }
type Person = { id: number; name: string; email: string; role: 'admin' | 'reception' | 'nurse' | 'cashier' | 'staff' | 'support'; queueIds: number[]; can: Permission[]; twoStep: boolean }
type Setup = { departments: Dept[]; queues: Queue[]; people: Person[]; days: Day[]; hospital: Details; branches: Branch[]; permissions: PermissionInfo[] }
type Details = { name: string; address: string; phone: string; emergency: string; notice: string; noticeUntil: string | null; twoStep: boolean; ambulancePage: boolean }
type Editing = { kind: 'department'; item?: Dept } | { kind: 'queue'; item?: Queue } | { kind: 'person'; item?: Person } | { kind: 'day' } | { kind: 'hospital' } | { kind: 'branch'; item?: Branch }

const ROLES = { staff: 'Queue staff', nurse: 'Nurse', cashier: 'Cashier', reception: 'Reception', support: 'Support team', admin: 'Administrator' }
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const WEEK = [1, 2, 3, 4, 5, 6, 0] // shown Monday first

type Branch = { id: number; name: string; address: string; phone: string }
type PermissionInfo = { key: Permission; name: string; note?: string; usual: string[]; possible: string[] }

function describeHours(hours: Hours[]) {
  if (!hours.length) return 'No set hours'
  const groups = new Map<string, string[]>()
  for (const day of WEEK) {
    const h = hours.find((x) => x.weekday === day)
    if (h) groups.set(`${h.opens} to ${h.closes}`, [...(groups.get(`${h.opens} to ${h.closes}`) ?? []), DAYS[day].slice(0, 3)])
  }
  return [...groups].map(([time, days]) => `${days.length === 7 ? 'Every day' : days.join(', ')} ${time}`).join('; ')
}

export function Overview() {
  const [ids, setIds] = useState<number[]>([])
  const { data, error } = useLive<Overview>('/admin/overview', ids)
  useEffect(() => { if (data) setIds(data.queues.map((q) => q.id)) }, [data])
  if (!data) return <p>{error || 'Loading…'}</p>
  const total = (key: 'waiting' | 'served' | 'noShows') => data.queues.reduce((n, q) => n + q[key], 0)
  return (
    <div className="admin">
      <div className="title"><div><h1>Hospital overview</h1><p>{total('waiting')} waiting now, {total('served')} seen and {total('noShows')} no-shows today</p></div><MapKey /></div>
      {error && <p className="error" role="alert">{error}</p>}
      <HospitalMap />
      <div className="overview">
        <section><h2>Queues today</h2><div className="scroll"><table>
          <thead><tr><th>Queue</th><th>Status</th><th>Waiting</th><th>Seen</th><th>No-shows</th><th>Average wait</th></tr></thead>
          <tbody>{data.queues.map((q) => (
            <tr key={q.id} style={{ '--line': q.color } as React.CSSProperties}>
              <th scope="row"><Link to={`/queue/${q.id}`}>{q.name}</Link><small>{q.department}</small></th>
              <td>{q.status === 'open' ? 'Open' : q.status === 'paused' ? 'Paused' : 'Closed'}</td>
              <td>{q.waiting}</td><td>{q.served}</td><td>{q.noShows}</td><td>{q.averageWait === null ? 'None yet' : `${q.averageWait} min`}</td>
            </tr>
          ))}</tbody>
        </table></div></section>
        <Activity ids={ids} />
        <FileViews />
      </div>
    </div>
  )
}

export function Setup({ onChange }: { onChange: () => void }) {
  const { data: setup, error, reload } = useLive<Setup>('/admin/setup', [])
  const [editing, setEditing] = useState<Editing | null>(null)
  const [undoing, setUndoing] = useState(false)
  const [problem, setProblem] = useState('')
  if (!setup) return <p>{error || 'Loading…'}</p>
  const close = () => setEditing(null)
  const saved = () => { close(); void reload(); onChange() }
  const branchName = (id: number) => setup.branches.find((b) => b.id === id)?.name
  // Two branches can have a queue with the same name, so only the first branch's go without one.
  const queueName = (id: number) => {
    const queue = setup.queues.find((q) => q.id === id), branch = setup.departments.find((d) => d.id === queue?.departmentId)?.branchId
    return queue && (branch && branch !== setup.branches[0]?.id ? `${queue.name}, ${branchName(branch)}` : queue.name)
  }
  const named = setup.queues.map((q) => ({ ...q, name: queueName(q.id)! }))
  async function undo(d: Day) {
    setUndoing(true); setProblem('')
    try { await api(`/admin/days/${d.queueId}/${d.day}`, {}, 'DELETE'); await reload() } catch (e) { setProblem((e as Error).message) }
    setUndoing(false)
  }
  async function requireTwoStep() {
    setProblem('')
    try { await api('/admin/two-step', { on: !setup!.hospital.twoStep }, 'PUT'); await reload() } catch (e) { setProblem((e as Error).message) }
  }
  return (
    <div className="admin">
      <h1>Hospital setup</h1>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <div className="heading"><h2>{setup.hospital.name || 'Hospital details'}</h2><button onClick={() => setEditing({ kind: 'hospital' })}>Edit details and notice</button></div>
      <dl className="facts">
        <div><dt>Address</dt><dd>{setup.hospital.address || 'Not set'}</dd></div><div><dt>Phone</dt><dd>{setup.hospital.phone || 'Not set'}</dd></div><div><dt>Emergency</dt><dd>{setup.hospital.emergency || 'Not set'}</dd></div>
        <div><dt>Notice</dt><dd>{setup.hospital.notice ? `${setup.hospital.notice}${setup.hospital.noticeUntil ? ` (until ${dayName(setup.hospital.noticeUntil)})` : ''}` : 'None'}</dd></div>
      </dl>
      <div className="heading"><h2>Branches</h2><button onClick={() => setEditing({ kind: 'branch' })}>Add branch</button></div>
      <p>Each branch has its own departments, wards, medicine shelf and cash drawers, and patients are sent on only inside it. Patient files, staff, prices and ambulances are shared by the whole hospital.</p>
      <div className="scroll next"><table><thead><tr><th>Name</th><th>Address</th><th>Phone</th><th /></tr></thead>
        <tbody>{setup.branches.map((b) => <tr key={b.id}><th scope="row">{b.name}</th><td className="wrap">{b.address || 'Not set'}</td><td>{b.phone || 'Not set'}</td><td><button aria-label={`Edit ${b.name}`} onClick={() => setEditing({ kind: 'branch', item: b })}>Edit</button></td></tr>)}</tbody></table></div>
      <div className="heading"><h2>Departments</h2><button onClick={() => setEditing({ kind: 'department' })}>Add department</button></div>
      <div className="scroll"><table>
        <thead><tr><th>Name</th><th>Location</th><th>Joining</th><th /></tr></thead>
        <tbody>{setup.departments.map((d) => (
          <tr key={d.id} style={{ '--line': d.color } as React.CSSProperties}>
            <th scope="row">{d.name}{setup.branches.length > 1 && <small>{branchName(d.branchId)}</small>}</th><td>{d.location}</td><td>{d.emergency ? 'Emergency' : d.selfJoin ? 'Patients can join' : 'By referral'}</td>
            <td><button aria-label={`Edit ${d.name}`} onClick={() => setEditing({ kind: 'department', item: d })}>Edit</button></td>
          </tr>
        ))}</tbody>
      </table></div>

      <div className="heading"><h2>Queues</h2><button disabled={!setup.departments.length} onClick={() => setEditing({ kind: 'queue' })}>Add queue</button></div>
      <div className="scroll"><table>
        <thead><tr><th>Doctor or service</th><th>Hours</th><th>Appointments</th><th>Rooms</th><th /></tr></thead>
        <tbody>{setup.queues.map((q) => (
          <tr key={q.id} style={{ '--line': setup.departments.find((d) => d.id === q.departmentId)?.color } as React.CSSProperties}>
            <th scope="row">{queueName(q.id)}<small>Tokens {q.prefix}, up to {q.dailyLimit} a day</small></th>
            <td className="wrap">{describeHours(q.hours)}</td><td className="wrap">{q.booking ? `${q.booking.from} to ${q.booking.to}, every ${q.booking.minutes} min${q.video ? ', also by video' : ''}` : 'Walk-in only'}</td><td className="wrap">{q.rooms.map((r) => r.name).join(', ')}</td>
            <td><button aria-label={`Edit ${q.name}`} onClick={() => setEditing({ kind: 'queue', item: q })}>Edit</button></td>
          </tr>
        ))}</tbody>
      </table></div>

      <div className="heading"><h2>Days off and special hours</h2><button disabled={!setup.queues.length} onClick={() => setEditing({ kind: 'day' })}>Change a day</button></div>
      {!setup.days.length ? <p>Everyone keeps their usual hours.</p> : <div className="scroll"><table>
        <thead><tr><th>Day</th><th>Who</th><th>Hours</th><th>Reason</th><th /></tr></thead>
        <tbody>{setup.days.map((d) => (
          <tr key={`${d.queueId} ${d.day}`}><th scope="row">{dayName(d.day)}</th><td>{queueName(d.queueId)}</td><td>{d.opens ? `${d.opens} to ${d.closes}` : 'Day off'}</td><td className="wrap">{d.note}</td>
            <td><button disabled={undoing} aria-label={`Undo ${dayName(d.day)} for ${queueName(d.queueId)}`} onClick={() => undo(d)}>Undo</button></td></tr>
        ))}</tbody>
      </table></div>}

      <div className="heading"><h2>Staff</h2><button onClick={() => setEditing({ kind: 'person' })}>Add staff member</button></div>
      <p className="row">{setup.hospital.twoStep ? 'All staff must use two-step login.' : `Two-step login is optional. ${setup.people.filter((p) => p.twoStep).length} of ${setup.people.length} use it.`}
        <button onClick={requireTwoStep}>{setup.hospital.twoStep ? 'Make it optional' : 'Require it for everyone'}</button></p>
      <div className="scroll"><table>
        <thead><tr><th>Name</th><th>Role</th><th>Queues</th><th /></tr></thead>
        <tbody>{setup.people.map((p) => (
          <tr key={p.id}><th scope="row">{p.name}<small>{p.email}</small></th><td>{ROLES[p.role]}{p.twoStep && <small>Two-step login on</small>}</td>
            <td className="wrap">{p.role === 'staff' ? p.queueIds.map(queueName).join(', ') || 'None' : p.role === 'nurse' ? 'Everyone waiting for a doctor' : p.role === 'cashier' ? 'Bills' : 'All'}</td>
            <td><button aria-label={`Edit ${p.name}`} onClick={() => setEditing({ kind: 'person', item: p })}>Edit</button></td></tr>
        ))}</tbody>
      </table></div>

      {editing?.kind === 'department' && <DepartmentForm item={editing.item} branches={setup.branches} onClose={close} onSaved={saved} />}
      {editing?.kind === 'queue' && <QueueForm item={editing.item} departments={setup.departments} onClose={close} onSaved={saved} />}
      {editing?.kind === 'hospital' && <HospitalForm item={setup.hospital} onClose={close} onSaved={saved} />}
      {editing?.kind === 'day' && <DayForm queues={named} onClose={close} onSaved={saved} />}
      {editing?.kind === 'person' && <PersonForm item={editing.item} queues={named} permissions={setup.permissions} onClose={close} onSaved={saved} />}
      {editing?.kind === 'branch' && <Editor noun="branch" name={editing.item?.name} path="branches" id={editing.item?.id} warning="Move its departments first." onClose={close} onSaved={saved} read={(f) => ({ name: f.get('name'), address: f.get('address'), phone: f.get('phone') })}>
        <label>Name<input name="name" required minLength={2} defaultValue={editing.item?.name} /></label><label>Address<input name="address" maxLength={160} defaultValue={editing.item?.address} /></label><label>Phone<input name="phone" type="tel" maxLength={30} defaultValue={editing.item?.phone} /></label></Editor>}
    </div>
  )
}

type FormProps = { onClose: () => void; onSaved: () => void }

export function Editor({ noun, name, path, id, read, warning, children, onClose, onSaved }: FormProps & {
  noun: string; name?: string; path: string; id?: number; read: (f: FormData) => unknown; warning: string; children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  async function send(body: unknown, method: string) {
    setBusy(true); setError('')
    try { await api(`/admin/${path}${id ? `/${id}` : ''}`, body, method); onSaved() }
    catch (e) { setError((e as Error).message); setBusy(false); setRemoving(false) }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    void send(read(new FormData(e.currentTarget)), id ? 'PUT' : 'POST')
  }
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="editor-title">
      <form onSubmit={submit}>
        <h2 id="editor-title">{id ? `Edit ${name}` : `Add ${noun}`}</h2>
        {children}
        {error && <p className="error" role="alert">{error}</p>}
        {removing && <p role="alert"><strong>Remove {name}?</strong> {warning}</p>}
        <div className="dialog-actions">
          {removing ? <>
            <button type="button" onClick={() => setRemoving(false)}>Keep</button>
            <button type="button" className="primary" disabled={busy} onClick={() => send({}, 'DELETE')}>Remove</button>
          </> : <>
            {id && <button type="button" className="remove" onClick={() => setRemoving(true)}>Remove</button>}
            <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
            <button className="primary" disabled={busy}>{id ? 'Save changes' : `Add ${noun}`}</button>
          </>}
        </div>
      </form>
    </dialog>
  )
}

const DepartmentForm = ({ item, branches, ...p }: FormProps & { item?: Dept; branches: Branch[] }) => (
  <Editor {...p} noun="department" name={item?.name} path="departments" id={item?.id} warning="Past visits keep its name."
    read={(f) => ({ name: f.get('name'), location: f.get('location'), color: f.get('color'), selfJoin: f.get('selfJoin') === 'on' && f.get('kind') !== 'emergency', kind: f.get('kind') === 'emergency' ? 'clinic' : f.get('kind'), emergency: f.get('kind') === 'emergency', branchId: Number(f.get('branch')) || undefined })}>
    {branches.length > 1 && <label>Branch<select name="branch" defaultValue={item?.branchId}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
    <label>Name<input name="name" required defaultValue={item?.name} /></label>
    <label>Location<input name="location" required placeholder="Second floor" defaultValue={item?.location} /></label>
    <label>Line colour<input name="color" type="color" defaultValue={item?.color ?? '#7a4fbf'} /></label>
    <label>What it does<select name="kind" defaultValue={item?.emergency ? 'emergency' : item?.kind ?? 'clinic'}><option value="clinic">Doctors see patients</option><option value="emergency">Emergency, sickest first</option><option value="lab">Tests</option><option value="imaging">X-ray and scans</option><option value="pharmacy">Medicines</option></select><small>This decides which part of a patient’s file its staff can open.</small></label>
    <label className="check"><input name="selfJoin" type="checkbox" defaultChecked={item?.selfJoin} /><span>Patients can join from the app or kiosk<small>Not for emergency, where people come to the door.</small></span></label>
  </Editor>
)

function QueueForm({ item, departments, ...p }: FormProps & { item?: Queue; departments: Dept[] }) {
  const [rooms, setRooms] = useState<Room[]>(item?.rooms ?? [{ name: '' }])
  const [hours, setHours] = useState<Hours[]>(item?.hours ?? [])
  const [booking, setBooking] = useState<Booking | null>(item?.booking ?? null)
  const [rota, setRota] = useState(item?.rota ?? false), [video, setVideo] = useState(item?.video ?? false)
  const setRoom = (i: number, name: string) => setRooms((all) => all.map((r, j) => j === i ? { ...r, name } : r))
  const setDay = (day: number, change: Partial<Hours>) => setHours((all) => all.map((h) => h.weekday === day ? { ...h, ...change } : h))
  const toggle = (day: number, on: boolean) => setHours((all) => on
    ? [...all, { weekday: day, opens: all.at(-1)?.opens ?? '09:00', closes: all.at(-1)?.closes ?? '17:00' }]
    : all.filter((h) => h.weekday !== day))
  return (
    <Editor {...p} noun="queue" name={item?.name} path="queues" id={item?.id} warning="Past visits keep its name. Its check-in poster stops working."
      read={(f) => ({
        departmentId: Number(f.get('departmentId')), name: f.get('name'), detail: f.get('detail'), prefix: f.get('prefix'),
        dailyLimit: Number(f.get('dailyLimit')), minutes: Number(f.get('minutes')), rooms, hours, booking, rota, video: !!booking && video,
      })}>
      <label>Department<select name="departmentId" defaultValue={item?.departmentId}>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <label>Doctor or service<input name="name" required minLength={2} defaultValue={item?.name} /></label>
      <label>Speciality (optional)<input name="detail" defaultValue={item?.detail} /></label>
      <label>Token letters<input name="prefix" required maxLength={3} pattern="[A-Za-z]+" defaultValue={item?.prefix} /></label>
      <label>Patients per day<input name="dailyLimit" type="number" min={1} max={1000} required defaultValue={item?.dailyLimit ?? 40} /></label>
      <label>Usual minutes per patient<input name="minutes" type="number" min={1} max={240} step="any" required defaultValue={item?.minutes ?? 10} /></label>
      <fieldset><legend>Rooms</legend>
        {rooms.map((r, i) => (
          <div className="row" key={r.id ?? `new-${i}`}>
            <input aria-label={`Room ${i + 1} name`} required maxLength={40} value={r.name} onChange={(e) => setRoom(i, e.target.value)} />
            {rooms.length > 1 && <button type="button" aria-label={`Remove room ${r.name || i + 1}`} onClick={() => setRooms((all) => all.filter((_, j) => j !== i))}>Remove</button>}
          </div>
        ))}
        <button type="button" onClick={() => setRooms((all) => [...all, { name: '' }])}>Add room</button>
      </fieldset>
      <fieldset><legend>Weekly hours</legend>
        <label className="check"><input type="checkbox" checked={rota} onChange={(e) => setRota(e.target.checked)} /><span>Follow the rota<small>Patients can join and book only while someone is on shift.</small></span></label>
        {!rota && <small>Patients can join until closing time. Leave every day unticked if there are no set hours.</small>}
        {!rota && WEEK.map((day) => {
          const h = hours.find((x) => x.weekday === day)
          return (
            <div className="hours" key={day}>
              <label className="check"><input type="checkbox" checked={!!h} onChange={(e) => toggle(day, e.target.checked)} />{DAYS[day]}</label>
              {h && <><input type="time" required aria-label={`${DAYS[day]} opens`} value={h.opens} onChange={(e) => setDay(day, { opens: e.target.value })} />to
                <input type="time" required aria-label={`${DAYS[day]} closes`} value={h.closes} onChange={(e) => setDay(day, { closes: e.target.value })} /></>}
            </div>
          )
        })}
      </fieldset>
      <fieldset><legend>Appointments</legend>
        <label className="check"><input type="checkbox" checked={!!booking} onChange={(e) => setBooking(e.target.checked ? { from: '09:00', to: '17:00', minutes: 30 } : null)} />Patients can book a time</label>
        {booking && <>
          <label className="check"><input type="checkbox" checked={video} onChange={(e) => setVideo(e.target.checked)} /><span>Also by video<small>Patients choose when they book. Follow-ups suit it best.</small></span></label>
          <small>One booking for each slot. Make slots longer than a usual visit, so walk-ins are seen in between.</small>
          <div className="row wrap-row"><input type="time" required aria-label="First appointment" value={booking.from} onChange={(e) => setBooking({ ...booking, from: e.target.value })} />to
            <input type="time" required aria-label="Appointments end" value={booking.to} onChange={(e) => setBooking({ ...booking, to: e.target.value })} />every
            <input type="number" required min={5} max={240} aria-label="Minutes between appointments" value={booking.minutes || ''} onChange={(e) => setBooking({ ...booking, minutes: Number(e.target.value) })} />min</div>
        </>}
      </fieldset>
    </Editor>
  )
}

function HospitalForm({ item, onClose, onSaved }: FormProps & { item: Details }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [replacing, setReplacing] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true); setMessage(null)
    try { await api('/admin/hospital', { ...f, noticeUntil: f.noticeUntil || null, ambulancePage: f.ambulancePage === 'on' }, 'PUT'); onSaved() } catch (err) { setMessage({ ok: false, text: (err as Error).message }); setBusy(false) }
  }
  async function replace() {
    setBusy(true)
    try { await api('/admin/kiosk', {}); setMessage({ ok: true, text: 'The old kiosk has stopped working. Reload this page, then open the new one from the menu.' }) } catch (err) { setMessage({ ok: false, text: (err as Error).message }) }
    setBusy(false); setReplacing(false)
  }
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="hospital-title"><form onSubmit={submit}>
      <h2 id="hospital-title">Hospital details</h2>
      <label>Name<input name="name" maxLength={80} defaultValue={item.name} /></label>
      <label>Address<input name="address" maxLength={160} defaultValue={item.address} /></label>
      <label>Phone<input name="phone" type="tel" maxLength={30} defaultValue={item.phone} /></label>
      <label>Emergency phone<input name="emergency" type="tel" maxLength={30} defaultValue={item.emergency} /></label>
      <label className="check"><input type="checkbox" name="ambulancePage" defaultChecked={item.ambulancePage} />People can ask for an ambulance on the website</label><small>Turn this on only if reception watches the list day and night. The page always asks people to call first.</small>
      <label>Notice for everyone<textarea name="notice" rows={2} maxLength={200} defaultValue={item.notice} /><small>Shown on the website, the app, the kiosk and every waiting-room screen.</small></label>
      <label>Last day to show it (optional)<input name="noticeUntil" type="date" defaultValue={item.noticeUntil ?? ''} /></label>
      <fieldset><legend>Entrance kiosk</legend>
        {replacing ? <><p>The kiosk at the entrance stops working until someone opens the new one.</p><div className="row"><button type="button" onClick={() => setReplacing(false)}>Keep it</button><button type="button" className="primary" disabled={busy} onClick={replace}>Replace address</button></div></>
          : <><small>If its address has been shared by mistake, replace it.</small><button type="button" onClick={() => setReplacing(true)}>Replace kiosk address</button></>}
      </fieldset>
      {message && <p className={message.ok ? 'ok' : 'error'} role="status">{message.text}</p>}
      <div className="dialog-actions"><button type="button" onClick={() => dialog.current?.close()}>Cancel</button><button className="primary" disabled={busy}>Save details</button></div>
    </form></dialog>
  )
}

function DayForm({ queues, onClose, onSaved }: FormProps & { queues: Queue[] }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [off, setOff] = useState(true)
  const [inTheWay, setInTheWay] = useState(0)
  const [toCall, setToCall] = useState<ToCall[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget), who = f.get('who')
    setBusy(true); setError('')
    try {
      const res = await api<{ saved: boolean; inTheWay: number; toCall: ToCall[] }>('/admin/days', {
        queueIds: who === 'all' ? queues.map((q) => q.id) : [Number(who)], day: f.get('day'), note: f.get('note'),
        opens: off ? null : f.get('opens'), closes: off ? null : f.get('closes'), cancelBooked: inTheWay > 0,
      })
      if (!res.saved) setInTheWay(res.inTheWay)
      else if (res.toCall.length) setToCall(res.toCall)
      else return onSaved()
    } catch (err) { setError((err as Error).message) }
    setBusy(false)
  }
  return (
    <dialog ref={dialog} onClose={toCall.length ? onSaved : onClose} aria-labelledby="day-title">
      {toCall.length ? <><h2 id="day-title">Saved. Now phone {toCall.length === 1 ? 'this patient' : 'these patients'}</h2><p>They booked at reception, so no message reaches them. Everyone else has been told.</p><CallList people={toCall} />
        <div className="dialog-actions"><button className="primary" onClick={() => dialog.current?.close()}>Done</button></div></>
      : <form onSubmit={submit} onChange={() => setInTheWay(0)}>
        <h2 id="day-title">Change a day</h2>
        <label>Who<select name="who"><option value="all">The whole hospital</option>{queues.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}</select></label>
        <label>Day<input name="day" type="date" required /></label>
        <label className="check"><input type="checkbox" checked={off} onChange={(e) => setOff(e.target.checked)} />Day off</label>
        {!off && <div className="row"><input type="time" name="opens" required aria-label="Opens" defaultValue="09:00" />to<input type="time" name="closes" required aria-label="Closes" defaultValue="13:00" /></div>}
        <label>Reason (optional)<input name="note" maxLength={80} placeholder="Public holiday" /></label>
        {inTheWay > 0 && <p role="alert"><strong>{inTheWay} {inTheWay === 1 ? 'appointment is' : 'appointments are'} booked then.</strong> Saving cancels {inTheWay === 1 ? 'it' : 'them'} and tells the patients who booked in the app.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions"><button type="button" onClick={() => dialog.current?.close()}>Go back</button><button className="primary" disabled={busy}>{inTheWay ? `Cancel ${inTheWay} and save` : 'Save day'}</button></div>
      </form>}
    </dialog>
  )
}

function PersonForm({ item, queues, permissions, ...p }: FormProps & { item?: Person; queues: Queue[]; permissions: PermissionInfo[] }) {
  const [resetting, setResetting] = useState('')
  const [role, setRole] = useState<string>(item?.role ?? 'staff')
  return (
    <Editor {...p} noun="staff member" name={item?.name} path="staff" id={item?.id} warning="They’re logged out and can’t log in again. The record of their work is kept."
      read={(f) => ({ name: f.get('name'), email: f.get('email'), password: f.get('password'), role, queueIds: f.getAll('queueIds').map(Number), can: f.getAll('can') })}>
      <label>Name<input name="name" required minLength={2} defaultValue={item?.name} /></label>
      <label>Email<input name="email" type="email" required autoComplete="off" defaultValue={item?.email} /></label>
      <label>{item ? 'New password (leave empty to keep the current one)' : 'First password'}
        <input name="password" type="password" minLength={8} required={!item} autoComplete="new-password" /></label>
      <label>Role<select value={role} onChange={(e) => setRole(e.target.value)}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      {role === 'staff' && <fieldset><legend>Queues they run</legend>
        {queues.map((q) => <label key={q.id} className="check"><input type="checkbox" name="queueIds" value={q.id} defaultChecked={item?.queueIds.includes(q.id)} />{q.name}</label>)}</fieldset>}
      {role !== 'admin' && <fieldset key={role}><legend>What else they may do</legend>
        {permissions.filter((x) => x.usual.includes(role) || x.possible.includes(role)).map((x) => <label key={x.key} className="check"><input type="checkbox" name="can" value={x.key} defaultChecked={item?.role === role ? item.can.includes(x.key) : x.usual.includes(role)} /><span>{x.name}{x.note && <small>{x.note}</small>}</span></label>)}</fieldset>}
      {item?.twoStep && <p>{resetting || <>Two-step login is on. <button type="button" className="plain" onClick={async () => { try { await api(`/admin/staff/${item.id}/two-step-reset`, {}); setResetting('Turned off. They’re logged out, and can set it up again.') } catch (e) { setResetting((e as Error).message) } }}>They’ve lost their phone</button></>}</p>}
    </Editor>
  )
}
