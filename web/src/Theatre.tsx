/** @jsxImportSource ./say/care */
import { useState } from 'react'
import { api, dayName, HOUSE, useLive, WARDS, type User } from './api.ts'
import { Confirm } from './Console.tsx'
import { Dialog } from './Wards.tsx'

type Thing = { id: number; name: string; broken?: boolean }
type Operation = { id: number; what: string; status: 'booked' | 'done'; theatreId: number; startsAt: string; endsAt: string; from: string; to: string; name: string; number: string; surgeon: string; mine: boolean; started: boolean; equipment: string[]; broken: string[] }
type Plan = { operations: Operation[]; theatres: Thing[]; equipment: Thing[]; surgeons: Thing[]; patients: (Thing & { number: string })[]; turnaround: number }

const HOUR = 80 // pixels. Half an hour is still tall enough for a button.
const hours = (time: string) => Number(time.slice(0, 2)) + Number(time.slice(3)) / 60
const localDay = (d: Date) => d.toLocaleDateString('en-CA')
const shift = (day: string, by: number) => { const d = new Date(`${day}T12:00`); d.setDate(d.getDate() + by); return localDay(d) }

/** One day, a column for each theatre. The pale tail under an operation is the time to clean. */
export function DayInTheatre({ user }: { user: User }) {
  const [day, setDay] = useState(() => localDay(new Date()))
  const { data, error, reload } = useLive<Plan>(`/care/theatres?day=${day}`, [WARDS, HOUSE])
  const [booking, setBooking] = useState(false)
  const [ending, setEnding] = useState<{ o: Operation; done: boolean } | null>(null)
  const [problem, setProblem] = useState('')
  const long = (o: Operation) => (Date.parse(o.endsAt) - Date.parse(o.startsAt)) / 3600_000
  const first = Math.min(8, ...(data?.operations.map((o) => Math.floor(hours(o.from))) ?? [])), last = Math.min(24, Math.max(18, ...(data?.operations.map((o) => Math.ceil(hours(o.from) + long(o) + data.turnaround / 60)) ?? [])))
  async function end(o: Operation, done: boolean) {
    setProblem('')
    try { await api(`/care/operations/${o.id}`, { done }); await reload() } catch (e) { setProblem((e as Error).message) }
    setEnding(null)
  }
  return (
    <div className="wards theatre">
      <div className="title"><div><h1>Operating theatres</h1><p>{dayName(day, { weekday: 'long', day: 'numeric', month: 'long' })}</p></div>
        <span className="row"><button onClick={() => setDay(shift(day, -1))}>Day before</button><input type="date" aria-label="Day" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} /><button onClick={() => setDay(shift(day, 1))}>Next day</button></span>
        {user.role === 'staff' && <button className="primary" disabled={!data?.theatres.length} onClick={() => setBooking(true)}>Book an operation</button>}</div>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      {!data ? !error && <p>Loading…</p> : !data.theatres.length ? <p>No theatres are set up. An administrator can add them.</p> : <div className="scroll plan"><div className="plan-grid" style={{ gridTemplateColumns: `3.5rem repeat(${data.theatres.length}, minmax(13rem, 1fr))` }}>
        <span />{data.theatres.map((t) => <h2 key={t.id}>{t.name}</h2>)}
        <div className="plan-hours" aria-hidden="true">{Array.from({ length: last - first }, (_, i) => <span key={i} style={{ height: HOUR }}>{String(first + i).padStart(2, '0')}:00</span>)}</div>
        {data.theatres.map((t) => <ol key={t.id} aria-label={t.name} style={{ height: (last - first) * HOUR, backgroundSize: `100% ${HOUR}px` }}>
          {data.operations.filter((o) => o.theatreId === t.id).map((o) => { const top = (hours(o.from) - first) * HOUR; return (
            <li key={o.id} className={`${o.status}${long(o) < 0.75 ? ' short' : ''}`} title={`${o.what}, ${o.name}, ${o.surgeon}`} style={{ top, height: Math.max(HOUR / 2, long(o) * HOUR), '--clean': o.status === 'booked' ? `${data.turnaround / 60 * HOUR}px` : '0px' } as React.CSSProperties}>
              <div>{o.broken.length > 0 && <b>{o.broken.join(', ')} out of order</b>}<strong>{o.from} to {o.to}, {o.what}{o.status === 'done' && ' (done)'}</strong><span>{o.name}, {o.number}</span><span>{[o.surgeon, ...o.equipment].join(', ')}</span></div>
              {o.status === 'booked' && o.mine && user.role === 'staff' && <span className="acts"><button aria-label={`Cancel ${o.what} for ${o.name}`} onClick={() => setEnding({ o, done: false })}>Cancel</button>{o.started && <button aria-label={`${o.what} for ${o.name} is done`} onClick={() => setEnding({ o, done: true })}>Done</button>}</span>}
            </li>) })}
          {!data.operations.some((o) => o.theatreId === t.id) && <li className="empty">Free all day</li>}
        </ol>)}
      </div></div>}
      {booking && data && <Dialog title="Book an operation" action="Book operation" onClose={() => setBooking(false)} onSend={async (f, form) => {
        const equipmentIds = new FormData(form).getAll('equipment').map(Number)
        try { await api('/care/operations', { stayId: Number(f.stay), what: f.what, theatreId: Number(f.theatre), surgeonId: Number(f.surgeon), equipmentIds, day: f.day, time: f.time, minutes: Number(f.minutes) }); setDay(f.day); void reload(); return null } catch (e) { return (e as Error).message }
      }}>
        {!data.patients.length && <p>You can book for patients you’ve admitted. Ask for a bed first.</p>}
        <label>Patient<select name="stay" required>{data.patients.map((p) => <option key={p.id} value={p.id}>{p.name}, {p.number}</option>)}</select></label>
        <label>Operation<input name="what" required minLength={3} maxLength={160} autoComplete="off" /></label>
        <div className="row-form"><label>Day<input name="day" type="date" required defaultValue={day} /></label><label>Starts<input name="time" type="time" required defaultValue="09:00" /></label><label>Minutes<input name="minutes" type="number" min={15} max={720} step={5} required defaultValue={60} /></label></div>
        <label>Theatre<select name="theatre">{data.theatres.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label>Surgeon<select name="surgeon" defaultValue={user.id}>{data.surgeons.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        {data.equipment.length > 0 && <fieldset><legend>Equipment</legend>{data.equipment.map((e) => <label key={e.id} className="check"><input type="checkbox" name="equipment" value={e.id} /><span>{e.name}{e.broken && <small>Out of order now. It can’t be used today.</small>}</span></label>)}</fieldset>}
        <small>{data.turnaround} minutes are kept free afterwards to clean the theatre and equipment.</small>
      </Dialog>}
      {ending && <Confirm title={ending.done ? `Is ${ending.o.name}’s operation finished?` : `Cancel ${ending.o.name}’s operation?`} text={ending.done ? 'The theatre is free again after cleaning, and the operation goes on the bill.' : `${ending.o.what}, ${ending.o.from}. The theatre, surgeon and equipment become free.`}
        yes={ending.done ? 'It’s finished' : 'Cancel operation'} no="Go back" onClose={() => setEnding(null)} onYes={() => end(ending.o, ending.done)} />}
    </div>
  )
}
