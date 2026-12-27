import { useState } from 'react'
import { Link, NavLink, useNavigate, useParams } from 'react-router'
import { comma, dayName, t } from '../../../mobile/src/lib/language.ts'
import { lineStyle, useHospital } from '../ui.tsx'
import { AsWritten, Ask, Choice, clock, dayOf, directions, Empty, For, Loading, numbers, Page, Panel, TestValues, Wrong, year } from './parts.tsx'
import { ltr, useMine, useSession, useWork, type Health, type HealthNote, type Repeat, type Visit } from './session.tsx'
import { PregnancyPage, Vaccinations } from './Family.tsx'
import { MyLetters, MyScans } from './Scans.tsx'
import { DosesToday } from './Doses.tsx'
import { HomeReadings } from './HomeReadings.tsx'
import { Overview } from './Overview.tsx'
import { Trend, type Point } from './Trend.tsx'

const TABS = [['overview', 'Overview'], ['results', 'Test results'], ['scans', 'Scans'], ['medicines', 'Medicines'], ['readings', 'Readings'], ['vaccines', 'Vaccinations'], ['pregnancy', 'Pregnancy'], ['letters', 'Letters'], ['visits', 'Past visits'], ['about', 'About you']] as const
export function RecordPage() {
  const { part = 'overview' } = useParams()
  const { data: health, setData, error, load } = useMine<Health>('/my/health')
  const p = health?.patient
  return (
    <Page title={t('Health record')} about={<><For />{p && t('Hospital number {n}. Reception can find your file with it.', { n: p.number })}</>} actions={<><Link className="button" to="/my/share">{t('Show it to a doctor')}</Link><Link className="button" to="/my/card">{t('Your hospital card')}</Link></>}
      band={<nav className="my-tabs" aria-label={t('Health record')}>{TABS.filter(([to]) => to === part || (to === 'vaccines' ? !p || p.age === null || p.age < 6 : to === 'pregnancy' ? p?.sex === 'female' && (p.age ?? 20) > 12 : true)).map(([to, name]) => <NavLink key={to} to={`/my/record/${to}`}>{t(name)}</NavLink>)}</nav>}>
      <Wrong>{error}</Wrong>{!health && !error && <Loading />}
      {health && (part === 'overview' ? <Overview health={health} /> : part === 'medicines' ? <Medicines health={health} /> : part === 'readings' ? <Readings health={health} /> : part === 'scans' ? <MyScans /> : part === 'letters' ? <MyLetters /> : part === 'vaccines' ? <Vaccinations born={health.patient.born} isChild={(health.patient.age ?? 0) < 6} /> : part === 'pregnancy' ? <PregnancyPage /> : part === 'visits' ? <Visits health={health} /> : part === 'about' ? <About health={health} show={(h) => { setData(h); void load() }} /> : <Results health={health} />)}
      {health && !['readings', 'vaccines', 'pregnancy'].includes(part) && <AsWritten />}
    </Page>
  )
}

/** Each test once, with its newest values, then how each number has moved. */
function Results({ health }: { health: Health }) {
  const tests = [...new Set(health.orders.map((o) => o.name))].map((name) => ({ name, all: health.orders.filter((o) => o.name === name) }))
  if (!tests.length) return <Empty title={t('No test results yet.')}><p>{t('When a doctor orders a test, the result appears here as soon as the laboratory saves it.')}</p></Empty>
  return <><p className="muted">{t('A value outside the usual range isn’t always a problem. Ask your doctor what it means for you.')}</p>
    <div className="my-cards">{tests.map(({ name, all }) => {
      const [now] = all, done = all.filter((o) => o.results)
      const lines = (done[0]?.results ?? []).filter((r) => r.unit && numbers(r.usual)).map((r) => ({ r, points: done.flatMap((o): Point[] => { const v = o.results!.find((x) => x.name === r.name); return v ? [{ day: o.day, value: Number(v.value) }] : [] }).reverse() })).filter((l) => l.points.length > 1)
      return <Panel key={name} title={t(name)} more={<span className="muted">{now.today ? t('Today') : year(now.day)}</span>}><TestValues order={now} />
        {lines.map(({ r, points }) => <div key={r.name}><h3 dir="ltr">{r.name}, {r.unit}</h3><Trend name={r.name} unit={r.unit} points={points} usual={numbers(r.usual)} /></div>)}
        {lines.length > 0 && <p className="my-key"><i />{t('Usual range')}</p>}
        {!lines.length && all.length > 1 && <details><summary>{t('Earlier results')}</summary>{all.slice(1).map((o) => <div key={o.id}><h3>{year(o.day)}</h3><TestValues order={o} /></div>)}</details>}</Panel>
    })}</div></>
}

const SAYS: Record<Repeat['status'], string> = { asked: 'Waiting for the doctor’s answer', approved: 'Approved', refused: 'Not approved', collected: 'Pharmacy token taken', expired: 'The approval has run out' }
function Medicines({ health }: { health: Health }) {
  const { call, member, setVisit, visit } = useSession(), go = useNavigate()
  const { data: repeats, setData, error } = useMine<Repeat[]>('/my/repeats')
  const [asking, setAsking] = useState<Health['prescriptions'][number] | null>(null)
  const [note, setNote] = useState('')
  const work = useWork(), ask = useWork()
  // The same medicine at the same dose is one line, newest first.
  const lines = [...new Set(health.prescriptions.map((m) => `${m.medicine}|${m.dose}`))].map((k) => health.prescriptions.filter((m) => `${m.medicine}|${m.dose}` === k))
  const open = (r: Repeat) => r.status === 'asked' || r.status === 'approved'
  const withPerson = member ? `?member=${member}` : ''
  if (!lines.length) return <Empty title={t('No prescribed medicines yet.')}><p>{t('What a doctor here prescribes appears in this list.')}</p></Empty>
  const old = new Date(); old.setFullYear(old.getFullYear() - 1)
  return <>
    <Wrong>{error || work.error}</Wrong>
    <DosesToday />
    {!!repeats?.length && <Panel title={t('Medicines you’ve asked for')}><ul className="my-list">{repeats.map((r) => <li key={r.id} className={r.status}>
      <div><strong dir="ltr">{r.medicine}</strong><span>{t(SAYS[r.status])}{r.decidedBy && `${comma()}${r.decidedBy}`}{r.decidedAt && `${comma()}${dayName(dayOf(r.decidedAt))}`}</span>{r.status === 'asked' && <span className="muted">{t('Asked {day}. {name} decides.', { day: dayName(dayOf(r.at)), name: r.queue })}</span>}{r.reply && <q dir="auto">{r.reply}</q>}
        {r.status === 'approved' && visit?.active && <span className="muted">{t('Finish today’s visit first, then take a pharmacy token.')}</span>}</div>
      <div className="acts">{r.status === 'approved' && <button className="primary" disabled={work.busy || !!visit?.active} onClick={() => work.run(async () => { setVisit(await call<Visit>(`/my/repeats/${r.id}/collect`, {})); go('/my') })}>{t('Get a pharmacy token')}</button>}
        {open(r) && <button disabled={work.busy} onClick={() => work.run(async () => { await call(`/my/repeats/${r.id}/cancel`, {}); setData(await call<Repeat[]>(`/my/repeats${withPerson}`)) })}>{t('Take it back')}</button>}</div></li>)}</ul></Panel>}
    <Panel title={t('Prescribed medicines')} more={<span className="muted">{t('Running low? Ask here, without a visit.')}</span>}><ul className="my-list">{lines.map((all) => {
      const m = all[0], given = all.find((x) => x.status === 'given'), times = all.filter((x) => x.status === 'given').length
      const busy = repeats?.some((r) => open(r) && all.some((x) => x.id === r.prescriptionId))
      return <li key={m.id}><div><strong dir="ltr">{m.medicine}</strong><span dir="auto">{directions(m)}</span>{m.note && <span dir="auto">{m.note}</span>}
        <span className="muted">{m.today ? t('Today') : year(m.day)}{'. '}{m.status === 'ordered' ? t(m.today ? 'Collect it at the pharmacy' : 'Not collected') : t(m.status === 'given' ? 'Collected' : 'Not given')}{m.handledNote && `: ${m.handledNote}`}{times > 1 && `. ${t('{n} times in all', { n: times })}`}</span></div>
        {given && !busy && given.day > dayOf(old.toISOString()) && <div className="acts"><button disabled={!repeats} onClick={() => { setNote(''); setAsking(given) }}>{t('Ask for more')}</button></div>}</li>
    })}</ul></Panel>
    {asking && <Ask title={t('Ask for {name} again?', { name: asking.medicine })} yes={t('Send to the doctor')} busy={ask.busy} error={ask.error} onClose={() => { setAsking(null); ask.setError('') }}
      onYes={() => ask.run(async () => setData(await call<Repeat[]>('/my/repeats', { prescriptionId: asking.id, note, memberId: member })))}>
      <p>{t('The clinic that prescribed it decides. If they approve, you take a pharmacy token and collect it. If you feel worse or something has changed, see the doctor instead.')}</p>
      <label>{t('Anything the doctor should know? (optional)')}<input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder={t('For example: five tablets left')} dir="auto" /></label></Ask>}
  </>
}

function Readings({ health }: { health: Health }) {
  const v = [...health.vitals].reverse()
  const one = (key: 'weight' | 'pulse' | 'oxygen' | 'temperature'): Point[] => v.flatMap((r) => r[key] === null ? [] : [{ day: r.day, value: r[key]! }])
  const charts = [{ name: 'Blood pressure', unit: 'mmHg', points: v.flatMap((r): Point[] => r.systolic && r.diastolic ? [{ day: r.day, value: r.systolic, low: r.diastolic }] : []) },
    { name: 'Weight', unit: 'kg', points: one('weight') }, { name: 'Pulse', unit: 'per min', points: one('pulse') }, { name: 'Oxygen', unit: '%', points: one('oxygen'), scale: [90, 100] as [number, number] }, { name: 'Temperature', unit: '°C', points: one('temperature'), scale: [35, 40] as [number, number] }].filter((c) => c.points.length)
  return <><HomeReadings /><section className="my-part"><h2>{t('Measured at the hospital')}</h2>{!charts.length && <Empty title={t('No readings yet.')}><p>{t('When a nurse measures your blood pressure or weight, it appears here.')}</p></Empty>}
  <div className="my-cards">{charts.map((c) => { const last = c.points.at(-1)!
    return <Panel key={c.name} title={t(c.name)} more={<span className="muted">{year(last.day)}</span>}><p className="my-big" dir="ltr">{last.value}{last.low !== undefined && `/${last.low}`} <small>{c.unit}</small></p><Trend name={c.name} unit={c.unit} points={c.points} scale={c.scale} /></Panel> })}</div></section></>
}

type Past = { id: number; day: string; person: string | null; steps: { department: string; queue: string; color: string; status: string; advice: string | null }[] }
const NOTE: Record<string, string> = { no_show: 'Missed', cancelled: 'Left the queue' }
function Visits({ health }: { health: Health }) {
  const { data, error } = useMine<Past[]>('/my/history', { person: false })
  const { people, member } = useSession()
  const list = data?.filter((v) => v.person === (people.find((p) => p.id === member && p.id !== null)?.name ?? null))
  return <><Wrong>{error}</Wrong>{!data && !error && <Loading />}
    {health.stays.map((s) => <Panel key={s.id} title={t('Hospital stay, {a} to {b}', { a: dayName(s.from, false), b: dayName(s.to, false) })} className="lined"><p dir="auto"><strong>{s.diagnosis}</strong><br />{s.treatment}</p>
      {s.medicines && <><h3>{t('Medicines at home')}</h3><p dir="auto">{s.medicines}</p></>}{s.advice && <><h3>{t('Advice')}</h3><p dir="auto">{s.advice}</p></>}<p className="muted">{t('Written by {name}', { name: s.doctor })}</p></Panel>)}
    {list?.length === 0 && <Empty title={t('Your visits will appear here after you join a queue.')} />}
    <ol className="my-visits">{list?.map((v) => <li key={v.id}><p><strong>{dayName(v.day)}</strong><span>{v.day.slice(0, 4)}</span></p>
      <div>{v.steps.map((s, i) => <p key={i} style={lineStyle(s.color)}><strong>{t(s.department)}</strong> {t(s.queue)}{NOTE[s.status] && ` (${t(NOTE[s.status])})`}{s.advice && <span dir="auto">{s.advice}</span>}</p>)}{health.diagnoses.filter((d) => d.day === v.day).map((d) => <p key={d.id} className="found" dir="auto">{d.diagnosis}</p>)}</div>
      <Link className="button" to={`/my/visits/${v.id}`} aria-label={`${t('Open the summary')}: ${dayName(v.day)}`}>{t('Open the summary')}</Link></li>)}</ol></>
}

type Summary = { id: number; day: string; name: string; number: string | null; bill: number | null; findings: string[]
  steps: { id: number; department: string; location: string; color: string; queue: string; status: string; advice: string | null; joinedAt: string; calledAt: string | null; finishedAt: string | null }[]
  medicines: { id: number; medicine: string; dose: string; howOften: string; days: number | null; note: string; status: string }[]; tests: { id: number; test: string; status: string }[] }
/** One visit on one page, made to be printed for another doctor, a school or an employer. */
export function VisitPage() {
  const { id } = useParams(), hospital = useHospital()
  const { data: v, error } = useMine<Summary>(`/my/visits/${id}`, { person: false })
  const { data: health } = useMine<Health>('/my/health')
  return (
    <Page title={t('Visit summary')} actions={<><Link className="button no-print" to="/my/record/visits">{t('Past visits')}</Link>{v?.bill && <Link className="button no-print" to={`/my/bills/${v.bill}`}>{t('See the bill')}</Link>}<button className="primary no-print" onClick={() => print()}>{t('Print or save as PDF')}</button></>}>
      <Wrong>{error}</Wrong>{!v && !error && <Loading />}
      {v && <article className="my-paper"><header><div><strong>{hospital && t(hospital.name)}</strong><span>{hospital && t(hospital.address)}</span></div><div><strong>{v.name}</strong><span>{v.number && t('Hospital number {n}', { n: ltr(v.number) })}</span><span>{year(v.day)}</span></div></header>
        {v.findings.length > 0 && <section><h2>{t('What the doctor found')}</h2>{v.findings.map((f) => <p key={f} dir="auto">{f}</p>)}</section>}
        <section><h2>{t('Where you went')}</h2><table><tbody>{v.steps.map((s) => <tr key={s.id} style={lineStyle(s.color)}><th>{t(s.department)}<small>{t(s.queue)}</small></th><td>{s.calledAt ? t('Called at {time}, after {n} min', { time: clock(s.calledAt), n: Math.max(0, Math.round((Date.parse(s.calledAt) - Date.parse(s.joinedAt)) / 60_000)) }) : t(NOTE[s.status] ?? 'Not called')}</td></tr>)}</tbody></table>
          {v.steps.filter((s) => s.advice).map((s) => <blockquote key={s.id} style={lineStyle(s.color)}><strong>{t('Advice from {name}', { name: s.queue })}</strong><p dir="auto">{s.advice}</p></blockquote>)}</section>
        {v.medicines.length > 0 && <section><h2>{t('Medicines')}</h2><table><tbody>{v.medicines.map((m) => <tr key={m.id}><th dir="ltr">{m.medicine}</th><td dir="auto">{directions(m)}{m.note && `. ${m.note}`}{m.status !== 'given' && <small>{t(m.status === 'ordered' ? 'Not collected' : 'Not given')}</small>}</td></tr>)}</tbody></table></section>}
        {v.tests.length > 0 && <section><h2>{t('Tests')}</h2>{v.tests.map((x) => { const o = health?.orders.find((y) => y.id === x.id); return o && <div key={x.id} className="my-test"><strong>{t(o.name)}</strong><TestValues order={o} /></div> })}</section>}
        <footer>{t('Printed from the patient’s own Wayline page. It isn’t signed by a doctor.')}</footer></article>}
    </Page>
  )
}

const KINDS = { allergy: 'Allergies', condition: 'Long-term conditions', medicine: 'Medicines you take' } as const
function About({ health, show }: { health: Health; show: (h: Health) => void }) {
  const { call, member, demo } = useSession(), p = health.patient
  const [editing, setEditing] = useState(false), [adding, setAdding] = useState<HealthNote['kind'] | null>(null)
  const [form, setForm] = useState({ born: p.born ?? '', sex: p.sex, name: '', detail: '' })
  const { busy, error, run, setError } = useWork()
  const change = (path: string, body?: object, method?: string) => run(async () => show(await call<Health>(`/my/health${path}`, body && { ...body, memberId: member }, method)))
  return <>
    {demo && <p className="my-note">{t('This is a sample hospital. Please add only invented details.')}</p>}
    <div className="my-cards">
      <Panel title={t('Your details')} more={<button onClick={() => setEditing(true)}>{t('Change')}</button>}><dl className="my-facts"><div><dt>{t('Name')}</dt><dd>{p.name}</dd></div><div><dt>{t('Date of birth')}</dt><dd>{p.born ? year(p.born) : t('Not added yet')}</dd></div><div><dt>{t('Sex')}</dt><dd>{p.sex ? t(p.sex[0].toUpperCase() + p.sex.slice(1)) : t('Not added yet')}</dd></div><div><dt>{t('Blood group')}</dt><dd dir="ltr">{p.bloodGroup ?? t('Not known')}</dd></div></dl></Panel>
      {(Object.keys(KINDS) as HealthNote['kind'][]).map((k) => { const list = health.notes.filter((n) => n.kind === k)
        return <Panel key={k} title={t(KINDS[k])} more={<button aria-label={`${t('Add')}: ${t(KINDS[k])}`} onClick={() => { setForm({ ...form, name: '', detail: '' }); setAdding(k) }}>{t('Add')}</button>}>{!list.length && <p className="muted">{t('None added')}</p>}
          <ul className="my-list">{list.map((n) => <li key={n.id}><div><strong dir="auto">{n.name}</strong>{n.detail && <span dir="auto">{n.detail}</span>}{!n.mine && <span className="muted">{t('Added by the hospital')}</span>}</div>{n.mine && <button className="plain" disabled={busy} aria-label={t('Remove {name}', { name: n.name })} onClick={() => change(`/notes/${n.id}${member ? `?member=${member}` : ''}`, undefined, 'DELETE')}>{t('Remove')}</button>}</li>)}</ul></Panel> })}
      <Panel title={t('Who opened this record')}>{!health.opened.length && <p>{t('Nobody at the hospital has opened it.')}</p>}<ul className="my-list">{health.opened.map((o) => <li key={o.name}><div><strong>{t(o.name)}</strong><span className="muted">{t(o.times > 1 ? 'Last on {day}, {n} times in all' : 'Last on {day}', { day: dayName(dayOf(o.at)), n: o.times })}</span></div></li>)}</ul><p className="muted">{t('Only staff looking after you can open it.')}</p></Panel>
    </div>
    {!editing && !adding && <Wrong>{error}</Wrong>}
    {editing && <Ask title={t('Your details')} yes={t('Save details')} busy={busy} error={error} onClose={() => { setEditing(false); setError('') }} onYes={() => change('/details', { born: form.born || null, sex: form.sex }, 'PUT')}>
      <label>{t('Date of birth')}<input type="date" value={form.born} max={dayOf(new Date().toISOString())} onChange={(e) => setForm({ ...form, born: e.target.value })} /></label>
      <div><b>{t('Sex')}</b><Choice label={t('Sex')} options={{ female: t('Female'), male: t('Male'), other: t('Other') }} value={form.sex as 'female' | 'male' | 'other' | null} onChange={(sex) => setForm({ ...form, sex })} /></div></Ask>}
    {adding && <Ask title={t({ allergy: 'Add an allergy', condition: 'Add a condition', medicine: 'Add a medicine you take' }[adding])} yes={t('Save')} busy={busy} error={error} onClose={() => { setAdding(null); setError('') }} onYes={() => change('/notes', { kind: adding, name: form.name.trim(), detail: form.detail.trim() })}>
      <label>{t('Name')}<input value={form.name} required minLength={2} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} dir="auto" /></label>
      <label>{t(adding === 'allergy' ? 'What happens (optional)' : 'Detail (optional)')}<input value={form.detail} maxLength={160} onChange={(e) => setForm({ ...form, detail: e.target.value })} dir="auto" /></label></Ask>}
  </>
}
