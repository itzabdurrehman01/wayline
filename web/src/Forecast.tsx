/** @jsxImportSource ./say */
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, dayName } from './api.ts'
import { heatOf } from './ui.tsx'

type Day = { day: string; known: boolean; expected: number; low: number | null; high: number | null; hours: number[]; closed: string[]
  tight: { queueId: number; queue: string; department: string; hour: number; need: number; have: number; rota: boolean }[] }
type Data = { ready: boolean; tried: { days: number; off: number; simple: number } | null; week: Day[] }
const hour = (h: number) => `${String(h).padStart(2, '0')}:00`

/** Next week's arrivals by hour, how wrong this usually is, and where the rota is thin. */
export function Forecast({ canPlan }: { canPlan: boolean }) {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api<Data>('/admin/forecast').then(setData).catch((e) => setError(e.message)) }, [])
  if (!data) return <section className="chart"><h2>The next seven days</h2><p>{error || 'Loading…'}</p></section>
  if (!data.ready) return <section className="chart"><h2>The next seven days</h2><p>The forecast starts after three weeks of visits.</p></section>
  const { week, tried } = data
  const used = week.flatMap((d) => d.hours.flatMap((n, h) => n >= 0.5 ? [h] : [])), from = Math.min(...used), to = Math.max(...used)
  const most = Math.max(...week.flatMap((d) => d.hours)), columns = Array.from({ length: to - from + 1 }, (_, i) => from + i)
  const away = [...new Set(week.flatMap((d) => d.closed))], list = new Intl.ListFormat('en-GB')
  const tight = week.flatMap((d) => d.tight.map((t) => ({ ...t, day: d.day })))
  return (
    <section className="chart forecast"><h2>The next seven days</h2>
      <p>Patients expected to arrive in each hour, from the same weekdays before. {tried ? <>Over the last {tried.days} days this was off by {tried.off}% on average. Expecting the same as a week earlier would have been off by {tried.simple}%.</> : 'There isn’t enough history yet to say how accurate this is.'}</p>
      <div className="scroll"><table className="heat"><thead><tr><td />{columns.map((h) => <th key={h} scope="col">{hour(h)}</th>)}<th scope="col">All day</th></tr></thead>
        <tbody>{week.map((d) => <tr key={d.day}><th scope="row">{dayName(d.day, { weekday: 'short', day: 'numeric' })}</th>{columns.map((h) => {
          const share = d.hours[h] / most
          return <td key={h} style={{ '--heat': heatOf(share) } as React.CSSProperties} className={share > 0.78 ? 'hot' : ''} title={`${dayName(d.day)} ${hour(h)}: about ${d.hours[h]}`}>{Math.round(d.hours[h])}</td>
        })}<td className="total"><strong>{d.expected}</strong>{d.low !== null && <small>{d.low} to {d.high}</small>}</td></tr>)}</tbody></table></div>
      {tried && <p className="muted next">Four days in five landed inside the range on the right.{away.length > 0 && ` Without ${away.map((c) => `${c} on ${list.format(week.filter((d) => d.closed.includes(c)).map((d) => dayName(d.day, { weekday: 'long' })))}`).join('; ')}.`}</p>}
      <h3>Where more hands would help</h3>
      {!tight.length ? <p>Every queue has enough rooms open for its busiest hour.</p> : <>
        <ul className="rows">{tight.slice(0, 8).map((t) => <li key={`${t.day} ${t.queueId}`}><span><strong>{t.queue}, {dayName(t.day, { weekday: 'long' })} at {hour(t.hour)}</strong><small>{t.department}. Needs about {t.need} {t.need === 1 ? 'room' : 'rooms'} working, and {t.have || 'none'} {t.have === 1 ? 'is' : t.have ? 'are' : t.rota ? 'has someone on the rota' : 'is open'}{t.have ? t.rota ? ' on the rota' : ' set up' : ''}.</small></span></li>)}</ul>
        {tight.length > 8 && <p className="muted">And {tight.length - 8} more.</p>}
        {canPlan && <Link className="button next" to="/rota">Open the rota</Link>}</>}
    </section>
  )
}
