import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { api, useLive } from './api.ts'
import { HospitalMap, MapKey } from './HospitalMap.tsx'
import { Activity } from './Insights.tsx'

type Overview = { queues: { id: number; name: string; department: string; color: string; status: string; waiting: number; served: number; noShows: number; averageWait: number | null }[] }
type Dept = { id: number; name: string; location: string; color: string; selfJoin: boolean }
type Hours = { weekday: number; opens: string; closes: string }
type Room = { id?: number; name: string }
type Queue = { id: number; departmentId: number; name: string; detail: string; prefix: string; dailyLimit: number; minutes: number; rooms: Room[]; hours: Hours[] }
type Person = { id: number; name: string; email: string; role: 'admin' | 'reception' | 'staff'; queueIds: number[] }
type Setup = { departments: Dept[]; queues: Queue[]; people: Person[] }
type Editing = { kind: 'department'; item?: Dept } | { kind: 'queue'; item?: Queue } | { kind: 'person'; item?: Person }

const ROLES = { staff: 'Queue staff', reception: 'Reception', admin: 'Administrator' }
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const WEEK = [1, 2, 3, 4, 5, 6, 0] // shown Monday first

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
      </div>
    </div>
  )
}

export function Setup({ onChange }: { onChange: () => void }) {
  const { data: setup, error, reload } = useLive<Setup>('/admin/setup', [])
  const [editing, setEditing] = useState<Editing | null>(null)
  if (!setup) return <p>{error || 'Loading…'}</p>
  const close = () => setEditing(null)
  const saved = () => { close(); void reload(); onChange() }
  const queueName = (id: number) => setup.queues.find((q) => q.id === id)?.name
  return (
    <div className="admin">
      <h1>Departments and staff</h1>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="heading"><h2>Departments</h2><button onClick={() => setEditing({ kind: 'department' })}>Add department</button></div>
      <div className="scroll"><table>
        <thead><tr><th>Name</th><th>Location</th><th>Joining</th><th /></tr></thead>
        <tbody>{setup.departments.map((d) => (
          <tr key={d.id} style={{ '--line': d.color } as React.CSSProperties}>
            <th scope="row">{d.name}</th><td>{d.location}</td><td>{d.selfJoin ? 'Patients can join' : 'By referral'}</td>
            <td><button aria-label={`Edit ${d.name}`} onClick={() => setEditing({ kind: 'department', item: d })}>Edit</button></td>
          </tr>
        ))}</tbody>
      </table></div>

      <div className="heading"><h2>Queues</h2><button disabled={!setup.departments.length} onClick={() => setEditing({ kind: 'queue' })}>Add queue</button></div>
      <div className="scroll"><table>
        <thead><tr><th>Doctor or service</th><th>Hours</th><th>Rooms</th><th /></tr></thead>
        <tbody>{setup.queues.map((q) => (
          <tr key={q.id} style={{ '--line': setup.departments.find((d) => d.id === q.departmentId)?.color } as React.CSSProperties}>
            <th scope="row">{q.name}<small>Tokens {q.prefix}, up to {q.dailyLimit} a day</small></th>
            <td className="wrap">{describeHours(q.hours)}</td><td className="wrap">{q.rooms.map((r) => r.name).join(', ')}</td>
            <td><button aria-label={`Edit ${q.name}`} onClick={() => setEditing({ kind: 'queue', item: q })}>Edit</button></td>
          </tr>
        ))}</tbody>
      </table></div>

      <div className="heading"><h2>Staff</h2><button onClick={() => setEditing({ kind: 'person' })}>Add staff member</button></div>
      <div className="scroll"><table>
        <thead><tr><th>Name</th><th>Role</th><th>Queues</th><th /></tr></thead>
        <tbody>{setup.people.map((p) => (
          <tr key={p.id}><th scope="row">{p.name}<small>{p.email}</small></th><td>{ROLES[p.role]}</td>
            <td className="wrap">{p.role === 'staff' ? p.queueIds.map(queueName).join(', ') || 'None' : 'All'}</td>
            <td><button aria-label={`Edit ${p.name}`} onClick={() => setEditing({ kind: 'person', item: p })}>Edit</button></td></tr>
        ))}</tbody>
      </table></div>

      {editing?.kind === 'department' && <DepartmentForm item={editing.item} onClose={close} onSaved={saved} />}
      {editing?.kind === 'queue' && <QueueForm item={editing.item} departments={setup.departments} onClose={close} onSaved={saved} />}
      {editing?.kind === 'person' && <PersonForm item={editing.item} queues={setup.queues} onClose={close} onSaved={saved} />}
    </div>
  )
}

type FormProps = { onClose: () => void; onSaved: () => void }

function Editor({ noun, name, path, id, read, warning, children, onClose, onSaved }: FormProps & {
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

const DepartmentForm = ({ item, ...p }: FormProps & { item?: Dept }) => (
  <Editor {...p} noun="department" name={item?.name} path="departments" id={item?.id} warning="Past visits keep its name."
    read={(f) => ({ name: f.get('name'), location: f.get('location'), color: f.get('color'), selfJoin: f.get('selfJoin') === 'on' })}>
    <label>Name<input name="name" required defaultValue={item?.name} /></label>
    <label>Location<input name="location" required placeholder="Second floor" defaultValue={item?.location} /></label>
    <label>Line colour<input name="color" type="color" defaultValue={item?.color ?? '#7a4fbf'} /></label>
    <label className="check"><input name="selfJoin" type="checkbox" defaultChecked={item?.selfJoin} />Patients can join without a referral</label>
  </Editor>
)

function QueueForm({ item, departments, ...p }: FormProps & { item?: Queue; departments: Dept[] }) {
  const [rooms, setRooms] = useState<Room[]>(item?.rooms ?? [{ name: '' }])
  const [hours, setHours] = useState<Hours[]>(item?.hours ?? [])
  const setRoom = (i: number, name: string) => setRooms((all) => all.map((r, j) => j === i ? { ...r, name } : r))
  const setDay = (day: number, change: Partial<Hours>) => setHours((all) => all.map((h) => h.weekday === day ? { ...h, ...change } : h))
  const toggle = (day: number, on: boolean) => setHours((all) => on
    ? [...all, { weekday: day, opens: all.at(-1)?.opens ?? '09:00', closes: all.at(-1)?.closes ?? '17:00' }]
    : all.filter((h) => h.weekday !== day))
  return (
    <Editor {...p} noun="queue" name={item?.name} path="queues" id={item?.id} warning="Past visits keep its name. Its check-in poster stops working."
      read={(f) => ({
        departmentId: Number(f.get('departmentId')), name: f.get('name'), detail: f.get('detail'), prefix: f.get('prefix'),
        dailyLimit: Number(f.get('dailyLimit')), minutes: Number(f.get('minutes')), rooms, hours,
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
        <small>Patients can join until closing time. Leave every day unticked if there are no set hours.</small>
        {WEEK.map((day) => {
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
    </Editor>
  )
}

function PersonForm({ item, queues, ...p }: FormProps & { item?: Person; queues: Queue[] }) {
  const [role, setRole] = useState<string>(item?.role ?? 'staff')
  return (
    <Editor {...p} noun="staff member" name={item?.name} path="staff" id={item?.id} warning="They’re logged out and can’t log in again. The record of their work is kept."
      read={(f) => ({ name: f.get('name'), email: f.get('email'), password: f.get('password'), role, queueIds: f.getAll('queueIds').map(Number) })}>
      <label>Name<input name="name" required minLength={2} defaultValue={item?.name} /></label>
      <label>Email<input name="email" type="email" required autoComplete="off" defaultValue={item?.email} /></label>
      <label>{item ? 'New password (leave empty to keep the current one)' : 'First password'}
        <input name="password" type="password" minLength={8} required={!item} autoComplete="new-password" /></label>
      <label>Role<select value={role} onChange={(e) => setRole(e.target.value)}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      {role === 'staff' && <fieldset><legend>Queues they run</legend>
        {queues.map((q) => <label key={q.id} className="check"><input type="checkbox" name="queueIds" value={q.id} defaultChecked={item?.queueIds.includes(q.id)} />{q.name}</label>)}</fieldset>}
    </Editor>
  )
}
