// The vaccination card and the pregnancy pages, as the family sees them.
import { useState } from 'react'
import { comma, t } from '../../../mobile/src/lib/language.ts'
import { DoseList, Progress, type Card, type Pregnancy, type Slot } from '../Family.tsx'
import { Ask, dayOf, Empty, Loading, Panel, Wrong, year } from './parts.tsx'
import { useMine, useSession, useWork } from './session.tsx'

type Family = { card: Card | null; pregnancies: Pregnancy[] }
const SAYS = { overdue: 'Overdue', due: 'Due now', soon: 'Due soon', later: 'Later', missed: 'Ask the nurse' }
export function Vaccinations({ born, isChild }: { born: string | null; isChild: boolean }) {
  const { call, member } = useSession()
  const { data, setData, error } = useMine<Family>('/my/family')
  const [adding, setAdding] = useState(false), [picked, setPicked] = useState<string[]>([]), [day, setDay] = useState(''), [place, setPlace] = useState('')
  const work = useWork()
  if (!data) return error ? <Wrong>{error}</Wrong> : <Loading />
  if (!data.card) return <Empty title={t(born && !isChild ? 'This card is for children up to five.' : 'Add a date of birth to see the vaccination card.')}><p>{t('Choose a child at the top of the page, or add one under Family.')}</p></Empty>
  const says = Object.fromEntries(Object.entries(SAYS).map(([k, v]) => [k, t(v)])), inWords = (d: Slot): Slot => ({ ...d, name: t(d.name), given: d.given && { ...d.given, batch: '' } })
  const all = data.card.visits.flatMap((v) => v.doses), now = all.filter((d) => d.state === 'due' || d.state === 'overdue'), next = all.filter((d) => d.state === 'soon' || d.state === 'later').sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0]
  return <>
    <Panel title={t(now.length ? 'Vaccines are due now' : next ? 'Up to date' : 'Every vaccine is done')} className={now.length ? 'vaccine-now' : ''} more={<button onClick={() => { setPicked([]); setAdding(true) }}>{t('Add from an old card')}</button>}>
      <p>{now.length ? <>{now.map((d) => t(d.name)).join(comma())}. {t('Bring your child to the hospital any morning. Vaccines are free.')}</> : next ? t('The next one is due on {day}.', { day: year(next.dueOn) }) : t('Well done. Keep this card for school.')}</p></Panel>
    <Panel title={t('Vaccination card')} more={<button className="no-print" onClick={() => print()}>{t('Print')}</button>}><div className="vaccines">{data.card.visits.map((v) => <div key={v.key}><h3>{t(v.name)}</h3><DoseList doses={v.doses.map(inWords)} says={says} day={year} told={t('added by you')} onRemove={undefined} />
      {v.doses.some((d) => d.given?.byFamily) && <button className="plain no-print" disabled={work.busy} onClick={() => work.run(async () => { for (const d of v.doses.filter((x) => x.given?.byFamily)) setData(await call<Family>(`/my/vaccines/${d.given!.id}${member ? `?member=${member}` : ''}`, undefined, 'DELETE')) })}>{t('Remove what you added')}</button>}</div>)}</div>
      <p className="muted">{t('This follows Pakistan’s free vaccination programme. The nurse decides what your child needs on the day.')}</p></Panel>
    {!adding && <Wrong>{work.error}</Wrong>}
    {adding && <Ask title={t('Add from an old card')} yes={t('Add them')} busy={work.busy} error={work.error} onClose={() => { setAdding(false); work.setError('') }} onYes={() => work.run(async () => setData(await call<Family>('/my/vaccines', { doses: picked, givenOn: day, place, memberId: member })))}>
      <p>{t('Choose the vaccines given on one day. Staff see that you added them.')}</p>
      <div className="dose-ticks">{all.filter((d) => !d.given).map((d) => <label key={d.dose} className="check"><input type="checkbox" checked={picked.includes(d.dose)} onChange={(e) => setPicked(e.target.checked ? [...picked, d.dose] : picked.filter((x) => x !== d.dose))} />{t(d.name)}</label>)}</div>
      <label>{t('Given on')}<input type="date" required value={day} min={born ?? undefined} max={new Date().toLocaleDateString('en-CA')} onChange={(e) => setDay(e.target.value)} /></label>
      <label>{t('Where? (optional)')}<input value={place} maxLength={80} onChange={(e) => setPlace(e.target.value)} dir="auto" /></label></Ask>}
  </>
}

const WAY = { normal: 'Normal birth', assisted: 'Assisted birth', caesarean: 'Caesarean' }
const CONCERN: Record<string, string> = { none: 'None', trace: 'Trace', present: 'Present' }
export const weeksWords = (days: number) => days % 7 ? t('{w} weeks, {d} days', { w: Math.floor(days / 7), d: days % 7 }) : t('{w} weeks', { w: Math.floor(days / 7) })
export function PregnancyPage() {
  const { data, error } = useMine<Family>('/my/family')
  if (!data) return error ? <Wrong>{error}</Wrong> : <Loading />
  if (!data.pregnancies.length) return <Empty title={t('No pregnancy record.')}><p>{t('A nurse or doctor starts it at the first visit. Then your due date and every check appear here.')}</p></Empty>
  return data.pregnancies.map((p) => p.status !== 'current' ? <Panel key={p.id} title={p.births.length ? t('Birth on {day}', { day: year(dayOf(p.births[0].bornAt)) }) : t('Record closed on {day}', { day: year(dayOf(p.endedAt!)) })}>
    <ul className="my-list">{p.births.filter((b) => b.living).map((b) => <li key={b.id}><div><strong>{t({ female: 'Girl', male: 'Boy', other: 'Baby' }[b.sex ?? 'other'] ?? 'Baby')}</strong><span>{[t(WAY[b.way]), b.weight && `${(b.weight / 1000).toFixed(2)} kg`].filter(Boolean).join(comma())}</span></div></li>)}</ul>
    {p.births.some((b) => b.living) && <p>{t('Your baby is on your family list, with a vaccination card.')}</p>}</Panel>
    : <div key={p.id}><Panel title={weeksWords(p.days)}><p>{t('Your baby is due around {day}.', { day: year(p.dueOn) })} {p.nextWeek && t('Your next visit is around week {n}.', { n: p.nextWeek })}</p><Progress days={p.days} />
      <p className="muted">{t('The marks are the visits every pregnancy should have.')}</p></Panel>
      <Panel title={t('Go to the hospital at once if you have')} className="vaccine-now"><ul className="signs">{['Bleeding', 'A severe headache or blurred sight', 'Strong pain in your belly', 'Swelling of your face or hands', 'A fever', 'The baby moving much less than usual'].map((s) => <li key={s}>{t(s)}</li>)}</ul></Panel>
      <Panel title={t('Your visits')}>{!p.checks.length ? <p>{t('No visits recorded yet.')}</p> : <ul className="my-list">{p.checks.map((c) => <li key={c.id}><div><strong>{t('Week {n}', { n: Math.floor(c.days / 7) })}</strong><span>{year(dayOf(c.at))}</span></div><dl className="check-facts">{([['Blood pressure', c.systolic && `${c.systolic}/${c.diastolic}`], ['Weight', c.weight && `${c.weight.toFixed(1)} kg`], ['Baby’s heartbeat', c.heartbeat], ['Protein in urine', c.protein && t(CONCERN[c.protein])]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd dir="auto">{v}</dd></div>)}</dl></li>)}</ul>}</Panel></div>)
}
