// What the hospital knows about a person, put in the order that helps them: what to do, how they are, what happened.
import { Link } from 'react-router'
import { comma, dayName, isUrdu, t } from '../../../mobile/src/lib/language.ts'
import { Icon, type IconName } from '../ui.tsx'
import { directions, numbers, Panel, year } from './parts.tsx'
import { ltr, useMine, useMoney, type Appointment, type Bill, type Health, type Repeat } from './session.tsx'

type Task = { key: string; icon: IconName; title: string; text: string; to: string; does: string; soon?: boolean }
/** The few things only the patient can do next. Everything here comes from their own record. */
export function ForYou({ health }: { health: Health }) {
  const money = useMoney()
  const appointments = useMine<Appointment[]>('/my/appointments').data, bills = useMine<Bill[]>('/my/bills').data, repeats = useMine<Repeat[]>('/my/repeats').data
  if (!appointments || !bills || !repeats) return <Panel title={t('For you to do')}><div className="skeleton" /></Panel>
  const due = bills.reduce((n, b) => n + Math.max(0, b.due), 0), next = appointments[0], ready = repeats.filter((r) => r.status === 'approved')
  const last = health.orders.find((o) => o.results), odd = last?.results?.find((r) => r.outside)
  const tasks: Task[] = []
  if (next) tasks.push({ key: 'next', icon: 'calendar', soon: next.today, title: next.today ? t('Today at {time}', { time: next.time }) : t('{day} at {time}', { day: dayName(next.day), time: next.time }), text: t(next.queue), to: '/my/appointments', does: t(next.today && next.byVideo ? 'Join by video' : 'Change') })
  if (ready.length) tasks.push({ key: 'ready', icon: 'pill', soon: true, title: t('Your medicine is approved'), text: ltr(ready.map((r) => r.medicine).join(', ')), to: '/my/record/medicines', does: t('Collect it') })
  if (due) tasks.push({ key: 'due', icon: 'receipt', title: t('{money} to pay', { money: money(due) }), text: t('See what each part of the bill is for.'), to: '/my/bills', does: t('See the bill') })
  if (last && odd) tasks.push({ key: 'odd', icon: 'flask', title: t('{name} was outside the usual', { name: ltr(odd.name) }), text: t('Ask your doctor what it means for you.'), to: '/my/record/results', does: t('See the result') })
  if (!health.notes.some((n) => n.kind === 'allergy')) tasks.push({ key: 'allergy', icon: 'shield', title: t('Tell us about allergies'), text: t('Staff see them before giving you any medicine.'), to: '/my/record/about', does: t('Add') })
  if (!health.patient.born) tasks.push({ key: 'born', icon: 'user', title: t('Add your date of birth'), text: t('It helps reception find the right file.'), to: '/my/record/about', does: t('Add') })
  return <Panel title={t('For you to do')}>{!tasks.length && <p>{t('Nothing needs you right now.')}</p>}
    <ul className="my-tasks">{tasks.slice(0, 4).map((x) => <li key={x.key} className={x.soon ? 'soon' : ''}><Icon name={x.icon} /><div><strong>{x.title}</strong><span>{x.text}</span></div><Link className="button" to={x.to} aria-label={`${x.does}: ${x.title}`}>{x.does}</Link></li>)}</ul></Panel>
}

type Sign = { name: string; own?: boolean; value: string; unit: string; day: string; to: string; line: number[]; usual?: [number, number]; outside?: boolean }
function signsOf(health: Health): Sign[] {
  const out: Sign[] = [], v = health.vitals // the newest is first
  const bp = v.filter((x) => x.systolic && x.diastolic), kg = v.filter((x) => x.weight !== null)
  if (bp.length) out.push({ name: 'Blood pressure', value: `${bp[0].systolic}/${bp[0].diastolic}`, unit: 'mmHg', day: bp[0].day, to: '/my/record/readings', line: bp.map((x) => x.systolic!).reverse() })
  const seen = new Set<string>()
  for (const o of health.orders) for (const r of o.results ?? []) {
    const usual = numbers(r.usual)
    if (!usual || !r.unit || seen.has(r.name)) continue
    seen.add(r.name)
    const line = health.orders.flatMap((x) => x.results?.filter((y) => y.name === r.name).map((y) => Number(y.value)) ?? []).reverse()
    out.push({ name: r.name, own: true, value: r.value, unit: r.unit, day: o.day, to: '/my/record/results', line, usual, outside: r.outside })
  }
  if (kg.length) out.push({ name: 'Weight', value: String(kg[0].weight), unit: 'kg', day: kg[0].day, to: '/my/record/readings', line: kg.map((x) => x.weight!).reverse() })
  // Values outside the usual come first, and nothing else changes place.
  return out.sort((a, b) => Number(b.outside ?? false) - Number(a.outside ?? false))
}
function Spark({ line, usual }: { line: number[]; usual?: [number, number] }) {
  if (line.length < 2) return <svg viewBox="0 0 120 40" preserveAspectRatio={isUrdu() ? 'xMaxYMid' : 'xMinYMid'} aria-hidden="true" />
  const all = [...line, ...(usual ?? [])], low = Math.min(...all), high = Math.max(...all), span = high - low || 1
  const y = (n: number) => 35 - (n - low) / span * 30, x = (i: number) => 5 + i / (line.length - 1) * 110
  return <svg viewBox="0 0 120 40" preserveAspectRatio={isUrdu() ? 'xMaxYMid' : 'xMinYMid'} aria-hidden="true">{usual && <rect x="0" width="120" y={y(usual[1])} height={Math.max(2, y(usual[0]) - y(usual[1]))} rx="3" />}<polyline points={line.map((n, i) => `${x(i)},${y(n)}`).join(' ')} /><circle cx={x(line.length - 1)} cy={y(line.at(-1)!)} r="4" /></svg>
}
/** The newest of each number, with how it has moved. */
export function Snapshot({ health, most = 4 }: { health: Health; most?: number }) {
  const signs = signsOf(health).slice(0, most)
  if (!signs.length) return null
  return <section className="my-signs" aria-labelledby="signs"><header><h2 id="signs">{t('Your health in numbers')}</h2><Link to="/my/record/results">{t('See all')}</Link></header>
    <ul>{signs.map((s) => { const before = s.line.at(-2)
      return <li key={s.name} className={s.outside ? 'outside' : ''}><Link to={s.to}><span dir={s.own ? 'ltr' : undefined}>{s.own ? s.name : t(s.name)}</span><b dir="ltr">{s.value} <small>{s.unit}</small></b><Spark line={s.line} usual={s.usual} />
        <em>{s.outside ? t('Outside the usual') : s.usual ? t('In the usual range') : year(s.day)}</em>{before !== undefined && s.name !== 'Blood pressure' && <small>{t('It was {n} before', { n: ltr(before) })}</small>}{s.name === 'Blood pressure' && s.line.length > 1 && <small>{t('{n} readings', { n: s.line.length })}</small>}</Link></li> })}</ul></section>
}

type Happened = { icon: IconName; title: string; text?: string; own?: boolean; to?: string }
/** Every visit's findings, tests and medicines on one line through time. */
export function Timeline({ health }: { health: Health }) {
  const days = new Map<string, Happened[]>(), add = (day: string, x: Happened) => days.set(day, [...days.get(day) ?? [], x])
  for (const d of health.diagnoses) add(d.day, { icon: 'stethoscope', title: t(d.queue), text: d.diagnosis, own: true })
  for (const s of health.stays) add(s.to, { icon: 'bed', title: t('Went home from hospital'), text: s.diagnosis, own: true, to: '/my/record/visits' })
  for (const o of health.orders) { const odd = o.results?.filter((r) => r.outside).length ?? 0; add(o.day, { icon: 'flask', title: t(o.name), text: !o.results ? t(o.today ? 'Waiting for the laboratory' : 'Not done') : odd ? t('{n} outside the usual', { n: odd }) : t('In the usual range'), to: '/my/record/results' }) }
  for (const m of health.prescriptions) add(m.day, { icon: 'pill', title: ltr(m.medicine), text: directions(m), own: true, to: '/my/record/medicines' })
  const list = [...days].sort(([a], [b]) => b.localeCompare(a)).slice(0, 12)
  if (!list.length) return <Panel title={t('Your care so far')}><p>{t('After your first visit, what the doctor found, your tests and your medicines appear here in order.')}</p></Panel>
  return <Panel title={t('Your care so far')} more={<Link to="/my/record/visits">{t('Past visits')}</Link>}><ol className="my-time">{list.map(([day, things]) => <li key={day}><h3>{year(day)}</h3>
    <ul>{things.map((x, i) => <li key={i}><Icon name={x.icon} size={20} /><div><strong>{x.to ? <Link to={x.to}>{x.title}</Link> : x.title}</strong>{x.text && <span dir={x.own ? 'auto' : undefined}>{x.text}</span>}</div></li>)}</ul></li>)}</ol></Panel>
}

export function Overview({ health }: { health: Health }) {
  const names = (kind: Health['notes'][number]['kind']) => health.notes.filter((n) => n.kind === kind).map((n) => n.name).join(comma())
  return <><Snapshot health={health} most={8} />
    <div className="my-home"><div><Timeline health={health} /></div><aside><Panel title={t('What staff see first')} more={<Link to="/my/record/about">{t('Change')}</Link>}><dl className="my-first">
      {([['Allergies', names('allergy'), 'allergy'], ['Long-term conditions', names('condition'), ''], ['Medicines you take', names('medicine'), ''], ['Blood group', health.patient.bloodGroup, '']] as const).map(([k, v, c]) => <div key={k} className={v ? c : ''}><dt>{t(k)}</dt><dd dir="auto">{v || t(k === 'Blood group' ? 'Not known' : 'None added')}</dd></div>)}</dl></Panel></aside></div></>
}
