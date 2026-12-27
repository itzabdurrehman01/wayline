/** @jsxImportSource ./say/care */
// Bedside monitors: the ward board, one patient's charts, and the box on the ward patient's page.
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { api, MONITORS, useLive, type User } from './api.ts'
import { ago } from './Home.tsx'
import { Icon, useWidth } from './ui.tsx'
import { Dialog } from './Wards.tsx'

type Key = 'hr' | 'spo2' | 'rr' | 'sbp' | 'dbp' | 'temp'
type Now = { [K in Key]: number | null } & { at: string; confused: boolean }
type Alert = { id: number; category: string; severity: number; reasons: string[]; score: number | null; risk: number | null; raisedAt: string; worseAt: string | null; endedAt: string | null; seenAt: string | null; done: string; seenBy: string | null }
type Judged = { now: Now | null; score: number | null; parts: Record<string, number>; risk: number | null; loose: Key[] }
type Patient = Judged & { id: number; stayId: number; oxygen: boolean; scale2: boolean; startedAt: string; plainAlarms: number; name: string; number: string; reason: string; ward: string; bed: string; mine: boolean }
type Board = { day: { alerts: number; seen: number; minutesToSeen: number | null }; modelOn: boolean; patients: (Patient & { trace: [number | null, number | null][]; alerts: Alert[] })[] }
type Minute = Now & { score: number; risk: number | null }
type Detail = Patient & { stoppedAt: string | null; usual: Partial<Record<Key, number>>; minutes: Minute[]; alerts: Alert[] }

const SIGNS: { key: Key; name: string; unit: string; digits: number }[] = [
  { key: 'hr', name: 'Heart rate', unit: 'a minute', digits: 0 }, { key: 'spo2', name: 'Oxygen', unit: '%', digits: 0 }, { key: 'rr', name: 'Breathing', unit: 'a minute', digits: 0 },
  { key: 'sbp', name: 'Blood pressure', unit: 'mmHg', digits: 0 }, { key: 'temp', name: 'Temperature', unit: '°C', digits: 1 },
]
const show = (now: Now | null, key: Key, digits = 0) => key === 'sbp' ? now?.sbp ? `${Math.round(now.sbp)}/${now.dbp ? Math.round(now.dbp) : '?'}` : null : now?.[key] === null || now?.[key] === undefined ? null : now[key]!.toFixed(digits)
const clock = (at: string) => new Date(at).toLocaleTimeString('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit' })
/** The published NEWS2 steps, in words a new nurse can act on. */
const meaning = (p: Pick<Judged, 'score' | 'parts'>) => p.score === null ? { tone: 'none', text: 'No reading yet' } : p.score >= 7 ? { tone: 'high', text: 'Needs a doctor now' } : p.score >= 5 ? { tone: 'mid', text: 'Needs a doctor soon' }
  : Object.values(p.parts).some((x) => x === 3) ? { tone: 'mid', text: 'One sign is far out' } : p.score > 0 ? { tone: 'low', text: 'Keep watching' } : { tone: 'ok', text: 'All as it should be' }
const Score = ({ p }: { p: Judged }) => { const m = meaning(p); return <div className={`news ${m.tone}`}><b>{p.score ?? '?'}</b><span>Warning score<strong>{m.text}</strong></span></div> }

function Trace({ points }: { points: [number | null, number | null][] }) {
  const line = (k: 0 | 1, low: number, high: number) => { const v = points.map((p) => p[k]); return v.map((n, i) => n === null ? '' : `${i && v[i - 1] !== null ? 'L' : 'M'}${(i / Math.max(1, v.length - 1) * 200).toFixed(1)} ${(46 - (Math.min(high, Math.max(low, n)) - low) / (high - low) * 42).toFixed(1)}`).join('') }
  return <svg className="trace" viewBox="0 0 200 50" preserveAspectRatio="none" aria-hidden="true"><path d={line(0, 40, 150)} /></svg>
}

function Seen({ alert, who, onClose, onDone }: { alert: Alert; who: string; onClose: () => void; onDone: () => void }) {
  return <Dialog title={`${alert.category}: ${who}`} action="I’ve looked" onClose={onClose} onSend={async (f) => { try { await api(`/care/monitor-alerts/${alert.id}/seen`, { done: f.done }); onDone(); return null } catch (e) { onDone(); return (e as Error).message } }}>
    <ul className="reasons">{alert.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
    <label>What did you do? (optional)<input name="done" maxLength={200} placeholder="Checked at the bedside, oxygen started" autoFocus /></label>
  </Dialog>
}
function AlertRow({ a, who, to, onLook }: { a: Alert; who?: string; to?: string; onLook: () => void }) {
  return (
    <li className={a.endedAt ? 'over' : a.seenAt ? 'seen' : a.severity >= 3 ? 'urgent' : 'important'}>
      <span><strong>{a.category}{who && <>, {to ? <Link to={to}>{who}</Link> : who}</>}</strong>{a.reasons.join('. ')}
        <small>{ago(a.worseAt ?? a.raisedAt)}{a.endedAt && `, ended ${clock(a.endedAt)}`}{a.seenAt && `, looked at by ${a.seenBy ?? 'someone'}${a.done ? `: ${a.done}` : ''}`}</small></span>
      {!a.seenAt && !a.endedAt && <button className="primary" onClick={onLook}>Look at it</button>}
    </li>
  )
}
const Loading = ({ error }: { error: string }) => error ? <p className="error" role="alert">{error}</p> : <div aria-busy="true"><p className="sr">Loading…</p><div className="monitor-grid">{[1, 2, 3].map((n) => <div key={n} className="skeleton tall" />)}</div></div>

export function MonitorBoard() {
  const { data, error, reload } = useLive<Board>('/care/monitors', [MONITORS])
  const [look, setLook] = useState<{ a: Alert; who: string } | null>(null)
  const [mine, setMine] = useState(false)
  if (!data) return <Loading error={error} />
  const patients = data.patients.filter((p) => !mine || p.mine).sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
  const waiting = data.patients.flatMap((p) => p.alerts.filter((a) => !a.seenAt).map((a) => ({ a, p }))).sort((x, y) => y.a.severity - x.a.severity)
  return (
    <div className="monitors">
      <div className="title"><div><h1>Bedside monitors</h1><p>{data.patients.length} {data.patients.length === 1 ? 'patient' : 'patients'} watched. {data.day.alerts} alerts in the last day{data.day.minutesToSeen !== null && `, half looked at within ${Math.max(1, data.day.minutesToSeen)} min`}.</p></div>
        {data.patients.some((p) => p.mine) && <div className="segments" role="group" aria-label="Show"><button aria-pressed={!mine} onClick={() => setMine(false)}>Everyone</button><button aria-pressed={mine} onClick={() => setMine(true)}>My patients</button></div>}</div>
      {error && <p className="error" role="alert">{error}</p>}
      {!data.modelOn && <p className="notice-line">The early-warning model isn’t loaded, so only the fixed limits raise alerts.</p>}
      <section aria-live="polite"><h2>To look at</h2>{waiting.length ? <ul className="alerts">{waiting.map(({ a, p }) => <AlertRow key={a.id} a={a} who={`${p.name}, ${p.bed}`} to={`/monitors/${p.id}`} onLook={() => setLook({ a, who: p.name })} />)}</ul>
        : <div className="calm-state"><Icon name="check" size={28} /><p><strong>Every alert has been looked at.</strong>A new one appears here and in the bell.</p></div>}</section>
      <section><h2>Patients, highest score first</h2>
        {!patients.length && <p>{mine ? 'None of your patients has a monitor.' : 'Nobody has a monitor yet. Open a patient on the wards and press “Put on a monitor”.'}</p>}
        <ul className="monitor-grid">{patients.map((p) => (
          <li key={p.id} className={meaning(p).tone}><Link to={`/monitors/${p.id}`}>
            <span className="who-is"><strong>{p.name}</strong>{p.ward}, {p.bed}</span>
            <Score p={p} /><Trace points={p.trace} />
            <dl>{SIGNS.map((s) => <div key={s.key} className={p.loose.includes(s.key) ? 'loose' : ''}><dt>{s.name}</dt><dd>{p.loose.includes(s.key) ? 'Loose' : show(p.now, s.key, s.digits) ?? 'None'}</dd></div>)}</dl>
          </Link></li>))}</ul></section>
      <p className="muted small-print">Patients here are simulated in the demo. The early-warning model learned from simulated patients too. It supports the nurse and never replaces a check at the bedside.</p>
      {look && <Seen alert={look.a} who={look.who} onClose={() => setLook(null)} onDone={() => void reload()} />}
    </div>
  )
}

const HOURS = [1, 4, 12]
function Chart({ title, unit, digits, data, usual, at, setAt, low, high, second }: { title: string; unit: string; digits: number; data: { at: number; v: number | null; w?: number | null }[]; usual?: number; at: number | null; setAt: (i: number | null) => void; low: number; high: number; second?: string }) {
  const ref = useRef<HTMLDivElement>(null), width = useWidth(ref)
  const H = 150, L = 38, T = 12, B = 22
  const all = data.flatMap((d) => [d.v, d.w ?? null]).filter((v) => v !== null), min = Math.min(low, ...all), max = Math.max(high, ...all)
  const t0 = data[0]?.at ?? 0, t1 = Math.max(t0 + 60_000, data.at(-1)?.at ?? 0)
  const x = (t: number) => L + (t - t0) / (t1 - t0) * (width - L - 6), y = (v: number) => T + (max - v) / (max - min) * (H - T - B)
  const path = (k: 'v' | 'w') => data.map((d, i) => d[k] === null || d[k] === undefined ? '' : `${i && data[i - 1][k] !== null && d.at - data[i - 1].at < 180_000 ? 'L' : 'M'}${x(d.at).toFixed(1)} ${y(d[k]!).toFixed(1)}`).join('')
  const move = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(), t = t0 + (e.clientX - r.left - L) / (width - L - 6) * (t1 - t0); let best = 0; data.forEach((d, i) => { if (Math.abs(d.at - t) < Math.abs(data[best].at - t)) best = i }); setAt(best) }
  const d = at === null ? undefined : data[at], last = data.findLast((p) => p.v !== null)
  const text = (p?: { v: number | null; w?: number | null }) => p?.v === null || !p ? 'No reading' : `${p.v.toFixed(digits)}${p.w ? `/${p.w.toFixed(digits)}` : ''} ${unit}`
  return (
    <section className="vital"><header><h3>{title}</h3><strong>{text(d ?? last)}</strong><small>{d ? clock(new Date(d.at).toISOString()) : usual !== undefined ? `Usually ${usual.toFixed(digits)}` : 'Still learning what’s usual'}</small></header>
      <div className="plot" ref={ref}>{width > 0 && data.length > 0 && <svg width={width} height={H} role="img" aria-label={`${title}, now ${text(last)}. The table below has the values.`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        {[min, (min + max) / 2, max].map((v) => <g key={v}><line x1={L} x2={width} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 7} y={y(v) + 4} textAnchor="end">{v.toFixed(digits)}</text></g>)}
        {usual !== undefined && <line x1={L} x2={width - 6} y1={y(usual)} y2={y(usual)} className="usual" />}
        <path d={path('v')} className="trend" />{second && <path d={path('w')} className="trend second" />}
        <text x={L} y={H - 4}>{clock(new Date(t0).toISOString())}</text><text x={width - 6} y={H - 4} textAnchor="end">{clock(new Date(t1).toISOString())}</text>
        {d && <><line x1={x(d.at)} x2={x(d.at)} y1={T} y2={H - B} className="cross" />{d.v !== null && <circle cx={x(d.at)} cy={y(d.v)} r="4.5" className="point" />}</>}
      </svg>}</div>{second && <p className="muted">{second}</p>}</section>
  )
}

export function MonitorPage() {
  const id = Number(useParams().id)
  const { data: p, error, reload } = useLive<Detail>(`/care/monitors/${id}`, [MONITORS])
  const [hours, setHours] = useState(1)
  const [at, setAt] = useState<number | null>(null)
  const [look, setLook] = useState<Alert | null>(null)
  if (!p) return <Loading error={error} />
  const from = Date.now() - hours * 3_600_000, minutes = p.minutes.filter((m) => Date.parse(m.at) >= from)
  const RANGE: Record<Key, [number, number]> = { hr: [50, 120], spo2: [88, 100], rr: [8, 26], sbp: [60, 150], dbp: [40, 90], temp: [35.5, 39] }
  const parts = Object.entries(p.parts).filter(([, n]) => n > 0)
  return (
    <div className="monitors">
      <Link to="/monitors" className="back"><Icon name="left" size={16} />All monitors</Link>
      <div className="title"><div><h1>{p.name}</h1><p>{p.ward}, {p.bed}. {p.reason}{p.oxygen && '. On extra oxygen'}{p.scale2 && '. Lower oxygen is normal for this patient'}.</p></div><Link className="button" to={`/stay/${p.stayId}`}>Open ward page</Link></div>
      {error && <p className="error" role="alert">{error}</p>}
      {p.loose.length > 0 && <p className="notice-line" role="status">Check the {SIGNS.filter((s) => p.loose.includes(s.key)).map((s) => s.name.toLowerCase()).join(' and ')} sensor. It looks loose, so its readings are ignored for now.</p>}
      <div className="monitor-top"><Score p={p} />
        <div><h2>Where the score comes from</h2>{parts.length ? <ul className="parts">{parts.map(([name, n]) => <li key={name}>{name.replace(/^./, (c) => c.toUpperCase())}<b>+{n}</b></li>)}</ul> : <p>Every sign is in its normal range.</p>}</div>
        <div><h2>Risk of getting worse</h2>{p.risk === null ? <p>Not judged yet.</p> : <><strong className="risk">{p.risk < .01 ? 'Under 1' : Math.min(99, Math.round(p.risk * 100))}%</strong><i className="meter"><b style={{ width: `${Math.max(1, p.risk * 100)}%` }} /></i></>}<p className="muted">From how the signs move together, compared with this patient’s own usual values.</p></div></div>
      <div className="heading"><h2>Signs over time</h2><div className="segments" role="group" aria-label="How far back">{HOURS.map((h) => <button key={h} aria-pressed={hours === h} onClick={() => { setHours(h); setAt(null) }}>{h} {h === 1 ? 'hour' : 'hours'}</button>)}</div></div>
      {minutes.length < 2 ? <p>The first minutes appear here soon.</p> : <div className="vitals-grid">{SIGNS.map((s) => <Chart key={s.key} title={s.name} unit={s.unit} digits={s.digits} usual={p.usual[s.key]} low={RANGE[s.key][0]} high={RANGE[s.key][1]} at={at} setAt={setAt} second={s.key === 'sbp' ? 'The upper line is the pressure at each beat, the lower one is between beats.' : undefined} data={minutes.map((m) => ({ at: Date.parse(m.at), v: m[s.key], ...(s.key === 'sbp' && { w: m.dbp }) }))} />)}</div>}
      <details><summary>Show as a table</summary><div className="scroll values"><table><thead><tr><th>Time</th>{SIGNS.map((s) => <th key={s.key}>{s.name}</th>)}<th>Score</th></tr></thead><tbody>{[...minutes].reverse().map((m) => <tr key={m.at}><th scope="row">{clock(m.at)}</th>{SIGNS.map((s) => <td key={s.key}>{show(m, s.key, s.digits) ?? 'None'}</td>)}<td>{m.score}</td></tr>)}</tbody></table></div></details>
      <h2>Alerts</h2>{p.alerts.length ? <ul className="alerts">{p.alerts.map((a) => <AlertRow key={a.id} a={a} onLook={() => setLook(a)} />)}</ul> : <p>No alerts so far.</p>}
      <p className="muted small-print">An ordinary monitor with fixed limits would have rung {p.plainAlarms} {p.plainAlarms === 1 ? 'time' : 'times'} for this patient since {clock(p.startedAt)}.</p>
      {look && <Seen alert={look} who={p.name} onClose={() => setLook(null)} onDone={() => void reload()} />}
    </div>
  )
}

/** On the ward patient's page: put a monitor on, see it, or take it off. */
export function StayMonitor({ stayId }: { user: User; stayId: number }) {
  const { data: m, error, reload } = useLive<(Judged & { id: number; oxygen: boolean; alerts: Alert[] }) | null>(`/care/stays/${stayId}/monitor`, [MONITORS])
  const [loaded, setLoaded] = useState(false)
  const [open, setOpen] = useState<'on' | 'off' | null>(null)
  useEffect(() => { const t = setTimeout(() => setLoaded(true), 700); return () => clearTimeout(t) }, [])
  if (!m && !loaded) return null
  return (
    <section className="stay-monitor"><h2>Bedside monitor</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {m ? <><div className="monitor-strip"><Score p={m} />{SIGNS.map((s) => <p key={s.key}><span>{s.name}</span><b>{show(m.now, s.key, s.digits) ?? 'None'}</b></p>)}</div>
        {m.alerts.filter((a) => !a.seenAt).map((a) => <p key={a.id} className="notice-line"><strong>{a.category}.</strong> {a.reasons[0]}</p>)}
        <div className="actions"><Link className="button" to={`/monitors/${m.id}`}>Open the monitor</Link><button className="plain" onClick={() => setOpen('off')}>Take it off</button></div></>
        : <><p>Not on a monitor.</p><button onClick={() => setOpen('on')}>Put on a monitor</button></>}
      {open === 'on' && <Dialog title="Put on a monitor" action="Start watching" onClose={() => setOpen(null)} onSend={async (f) => { try { await api(`/care/stays/${stayId}/monitor`, { oxygen: f.oxygen === 'on', scale2: f.scale2 === 'on' }); void reload(); return null } catch (e) { return (e as Error).message } }}>
        <label className="check"><input type="checkbox" name="oxygen" />The patient gets extra oxygen</label><label className="check"><input type="checkbox" name="scale2" />A doctor said 88 to 92% oxygen is right for this patient</label></Dialog>}
      {open === 'off' && <Dialog title="Take the monitor off?" action="Take it off" onClose={() => setOpen(null)} onSend={async () => { try { await api(`/care/stays/${stayId}/monitor`, undefined, 'DELETE'); void reload(); return null } catch (e) { return (e as Error).message } }}><p>Open alerts for this patient end now. Past readings stay for three days.</p></Dialog>}
    </section>
  )
}
