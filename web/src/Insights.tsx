/** @jsxImportSource ./say */
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { api, useLive } from './api.ts'
import { heatOf } from './ui.tsx'
import { Forecast } from './Forecast.tsx'
import { lineStyle, useWidth } from './ui.tsx'

type Totals = { seen: number; wait: number | null; noShowRate: number | null; rating: number | null; ratings: number }
type Day = { day: string; seen: number; noShows: number; wait: number | null }
type Data = {
  days: number; current: Totals; previous: Totals; daily: Day[]; busy: { weekday: number; hour: number; arrivals: number }[]; ratings: { rating: number; count: number }[]
  queues: { id: number; name: string; department: string; color: string; seen: number; wait: number | null; longWait: number | null; visit: number | null; noShowRate: number | null }[]
}
const WEEK = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']] as const
const date = (day: string, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => new Date(`${day.slice(0, 10)}T12:00`).toLocaleDateString('en-GB', options)
const hour = (h: number) => `${String(h).padStart(2, '0')}:00`

function compare(now: number | null, before: number | null, days: number, unit: 'percent' | 'min' | 'points' | 'stars') {
  if (now === null || before === null || !before) return 'Nothing earlier to compare'
  const change = unit === 'percent' ? Math.round((now - before) / before * 100) : Math.round((now - before) * 10) / 10
  if (!change) return `Same as the ${days} days before`
  const size = Math.abs(change)
  const amount = unit === 'percent' ? `${size}%` : unit === 'min' ? `${size} min` : unit === 'points' ? size === 1 ? '1 point' : `${size} points` : String(size)
  return `${amount} ${change > 0 ? 'higher' : 'lower'} than the ${days} days before`
}

export function Insights({ canPlan }: { canPlan: boolean }) {
  const [days, setDays] = useState(30)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    api<Data>(`/admin/insights?days=${days}`).then((d) => { if (live) { setData(d); setError('') } }).catch((e) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [days])

  function download() {
    const rows = [['Date', 'Patients seen', 'No-shows', 'Typical wait (min)'], ...data!.daily.map((d) => [d.day.slice(0, 10), d.seen, d.noShows, d.wait ?? ''])]
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([rows.map((r) => r.join()).join('\n')], { type: 'text/csv' }))
    link.download = `wayline-last-${data!.days}-days.csv`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  if (!data) return <p>{error || 'Loading…'}</p>
  const { current: c, previous: p } = data
  const longest = Math.max(1, ...data.queues.map((q) => q.longWait ?? 0))
  const mostRatings = Math.max(1, ...data.ratings.map((r) => r.count))
  return (
    <div className="insights">
      <div className="title"><div><h1>Insights</h1><p>Finished days only, up to yesterday. Typical means half of patients waited less.</p></div>
        <div className="segments" role="group" aria-label="Period">{[7, 30, 90].map((d) => <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>{d} days</button>)}</div>
        <button onClick={download} disabled={!c.seen}>Download CSV</button></div>
      {error && <p className="error" role="alert">{error}</p>}
      <dl className="stats">
        <div><dt>Patients seen</dt><dd>{c.seen.toLocaleString('en-GB')}</dd><small>{compare(c.seen, p.seen, days, 'percent')}</small></div>
        <div><dt>Typical first wait</dt><dd>{c.wait === null ? 'None' : `${c.wait} min`}</dd><small>{compare(c.wait, p.wait, days, 'min')}</small></div>
        <div><dt>No-shows</dt><dd>{c.noShowRate === null ? 'None' : `${c.noShowRate}%`}</dd><small>{compare(c.noShowRate, p.noShowRate, days, 'points')}</small></div>
        <div><dt>Patient rating</dt><dd>{c.rating === null ? 'None' : `${c.rating} of 5`}</dd><small>{compare(c.rating, p.rating, days, 'stars')}</small></div>
      </dl>
      {!c.seen ? <p>Charts appear after the first full day with patients.</p> : <>
        <div className="pair">
          <Daily title="Typical first wait each day" note="Minutes from joining a doctor’s queue to being called" data={data.daily} value={(d) => d.wait} unit="min" kind="line" />
          <Daily title="Patients seen each day" note="Each person counts once, however many departments they visit" data={data.daily} value={(d) => d.seen} unit="seen" kind="bars" />
        </div>
        <Forecast canPlan={canPlan} />
        <Busy data={data.busy} />
        <section className="chart"><h2>Waits by queue</h2><p>The solid bar is the typical wait. The pale part reaches the longest 10% of waits.</p>
          <div className="scroll"><table><thead><tr><th>Queue</th><th className="grow">Wait</th><th>Typical</th><th>Longest 10%</th><th>Time with patient</th><th>No-shows</th><th>Seen</th></tr></thead>
            <tbody>{data.queues.map((q) => <tr key={q.id} style={lineStyle(q.color)}><th scope="row">{q.name}<small>{q.department}</small></th>
              <td><div className="range"><i style={{ width: `${(q.longWait ?? 0) / longest * 100}%` }} /><b style={{ width: `${(q.wait ?? 0) / longest * 100}%` }} /></div></td>
              <td>{q.wait ?? 0} min</td><td>{q.longWait ?? 0} min or more</td><td>{q.visit ?? 0} min</td><td>{q.noShowRate ?? 0}%</td><td>{q.seen.toLocaleString('en-GB')}</td></tr>)}</tbody></table></div></section>
        <section className="chart ratings"><h2>Patient ratings</h2><p>{c.ratings.toLocaleString('en-GB')} patients scored their visit, without giving a name.</p>
          <ul>{[...data.ratings].reverse().map((r) => <li key={r.rating}><span>{r.rating}</span><i><b style={{ width: `${r.count / mostRatings * 100}%` }} /></i><span>{r.count}</span></li>)}</ul></section>
      </>}
    </div>
  )
}

function Daily({ title, note, data, value, unit, kind }: { title: string; note: string; data: Day[]; value: (d: Day) => number | null; unit: string; kind: 'line' | 'bars' }) {
  const box = useRef<HTMLDivElement>(null)
  const width = useWidth(box)
  const [at, setAt] = useState<number | null>(null)
  const H = 220, L = 34, B = 26, T = 10
  const top = Math.max(1, ...data.map((d) => value(d) ?? 0))
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000].find((s) => top / s <= 4) ?? 2000
  const max = Math.ceil(top / step) * step
  const slot = (width - L) / data.length
  const x = (i: number) => L + (i + 0.5) * slot, y = (v: number) => T + (H - B - T) * (1 - v / max)
  const labels = Math.max(1, Math.ceil(data.length / (width < 420 ? 4 : 7)))
  const move = (e: PointerEvent<SVGSVGElement>) => setAt(Math.max(0, Math.min(data.length - 1, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - L) / slot))))
  const line = data.map((d, i) => { const v = value(d); return v === null ? '' : `${i && value(data[i - 1]) !== null ? 'L' : 'M'}${x(i)},${y(v)}` }).join('')
  const day = at === null ? null : data[at]
  return (
    <section className="chart"><h2>{title}</h2><p>{note}</p>
      <div className="plot" ref={box}>
        {width > 0 && <svg width={width} height={H} role="img" aria-label={`${title}. The table below has every value.`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
          {Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step).map((v) => <g key={v}><line x1={L} x2={width} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 8} y={y(v) + 4} textAnchor="end">{v}</text></g>)}
          {data.map((d, i) => i % labels === 0 && <text key={d.day} x={x(i)} y={H - 6} textAnchor={i ? 'middle' : 'start'}>{date(d.day)}</text>)}
          {kind === 'bars' && data.map((d, i) => { const v = value(d) ?? 0, w = Math.min(24, Math.max(2, slot - 2)), h = y(0) - y(v), r = Math.min(4, w / 2, h); return v > 0 && <path key={d.day} className={at !== null && at !== i ? 'mark dim' : 'mark'} d={`M${x(i) - w / 2},${y(0)}v${-(h - r)}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}z`} /> })}
          {kind === 'line' && <path d={line} className="trend" />}
          {kind === 'line' && at !== null && <><line x1={x(at)} x2={x(at)} y1={T} y2={y(0)} className="cross" />{value(data[at]) !== null && <circle cx={x(at)} cy={y(value(data[at])!)} r="5" className="point" />}</>}
        </svg>}
        {day && at !== null && <div className="tip" style={{ left: Math.min(Math.max(x(at), 70), width - 70) }}><strong>{value(day) ?? 'No'} {unit}</strong>{date(day.day, { weekday: 'short', day: 'numeric', month: 'short' })}</div>}
      </div>
      <details><summary>Show as a table</summary><Values head={['Day', title]} rows={data.map((d) => [date(d.day, { weekday: 'short', day: 'numeric', month: 'short' }), `${value(d) ?? 'No'} ${unit}`])} /></details>
    </section>
  )
}

const Values = ({ head, rows }: { head: string[]; rows: ReactNode[][] }) => (
  <div className="scroll values"><table><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, j) => j ? <td key={j}>{v}</td> : <th key={j} scope="row">{v}</th>)}</tr>)}</tbody></table></div>
)

function Busy({ data }: { data: Data['busy'] }) {
  const hours = data.map((d) => d.hour)
  const from = Math.min(...hours), to = Math.max(...hours)
  const most = Math.max(...data.map((d) => Number(d.arrivals)))
  const find = (w: number, h: number) => Number(data.find((d) => d.weekday === w && d.hour === h)?.arrivals ?? 0)
  const peak = data.reduce((a, b) => Number(b.arrivals) > Number(a.arrivals) ? b : a)
  const dayName = new Map<number, string>([[0, 'Sundays'], [1, 'Mondays'], [2, 'Tuesdays'], [3, 'Wednesdays'], [4, 'Thursdays'], [5, 'Fridays'], [6, 'Saturdays']])
  return (
    <section className="chart"><h2>When patients arrive</h2><p>Average arrivals in each hour. The busiest is {hour(peak.hour)} on {dayName.get(peak.weekday)}, with about {Math.round(Number(peak.arrivals))}.</p>
      <div className="scroll"><table className="heat"><thead><tr><td />{Array.from({ length: to - from + 1 }, (_, i) => <th key={i} scope="col">{hour(from + i)}</th>)}</tr></thead>
        <tbody>{WEEK.map(([w, name]) => <tr key={w}><th scope="row">{name}</th>{Array.from({ length: to - from + 1 }, (_, i) => {
          const v = find(w, from + i), share = v / most
          return <td key={i} style={{ '--heat': heatOf(share) } as React.CSSProperties} className={share > 0.78 ? 'hot' : ''} title={`${name} ${hour(from + i)}: ${v} arrivals`}>{Math.round(v)}</td>
        })}</tr>)}</tbody></table></div></section>
  )
}

export type Activity = { id: string; at: string; action: string; detail: string | null; actor: string | null; byPatient: boolean; queue: string; color: string; token: string | null }
export function sentence(a: Activity) {
  const who = a.byPatient || a.action === 'kiosk' ? 'A patient' : a.actor ?? 'Someone', token = a.token ?? ''
  const done: Record<string, string> = {
    joined: `joined as ${token}`, walk_in: `added ${token}`, kiosk: `took ${token} at the kiosk`, moved: `moved a patient here as ${token}`, called: `called ${token}`, 'check-in': `checked in ${token}`, recall: `called ${token} again`, start: `started with ${token}`,
    complete: `finished with ${token}`, skip: `skipped ${token}`, restore: `put ${token} back`, 'no-show': `marked ${token} as a no-show`, leave: `left the queue (${token})`, referred: `sent a patient here as ${token}`,
    booked: `booked ${a.detail}`, booking_cancelled: `cancelled the appointment on ${a.detail}`, booking_moved: `moved an appointment from ${a.detail}`, booking_late: `is running late (${a.detail})`,
    booking_arrived: `checked in ${token}, booked for ${a.detail}`, day_changed: `changed hours: ${a.detail}`,
    status: a.detail === 'open' ? 'opened the queue' : a.detail === 'paused' ? 'paused the queue' : 'closed the queue',
    triage: `assessed ${token}${a.detail ? `: ${a.detail}` : ''}`,
    arrival: a.detail === 'arrived' ? 'marked the doctor as here' : a.detail?.startsWith('late') ? `reported a delay: ${a.detail}` : 'marked the doctor as not here',
  }
  return <><strong>{who}</strong> {done[a.action] ?? a.action}</>
}

export function Activity({ ids }: { ids: number[] }) {
  const { data, error } = useLive<Activity[]>('/admin/activity', ids)
  return (
    <section className="activity"><h2>Today’s activity</h2>
      {!data ? <p>{error || 'Loading…'}</p> : !data.length ? <p>Nothing has happened yet today.</p> :
        <ol tabIndex={0} aria-label="Latest 25 changes">{data.map((a) => <li key={a.id} style={lineStyle(a.color)}><span>{sentence(a)}<small>{a.queue}</small></span><time dateTime={a.at}>{new Date(a.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</time></li>)}</ol>}
    </section>
  )
}

/** Opening a patient's file always leaves a line here. Numbers only: running a hospital doesn't need names. */
export function FileViews() {
  const { data, error } = useLive<{ id: number; at: string; who: string; number: string }[]>('/admin/file-views', [])
  return (
    <section className="activity"><h2>Who opened patient files</h2>
      {!data ? <p>{error || 'Loading…'}</p> : !data.length ? <p>No files have been opened yet.</p> :
        <ol tabIndex={0} aria-label="Latest 50 openings">{data.map((v) => <li key={v.id}><span><strong>{v.who}</strong> opened {v.number}</span><time dateTime={v.at}>{new Date(v.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time></li>)}</ol>}
    </section>
  )
}
