// Readings the patient takes at home. The doctor sees them, kept apart from those taken by staff.
import { useState } from 'react'
import { dayName, t } from '../../../mobile/src/lib/language.ts'
import { Icon, useHospital } from '../ui.tsx'
import { Ask, Choice, clock, Panel, Wrong } from './parts.tsx'
import { ltr, useMine, useSession, useWork } from './session.tsx'
import { Trend, type Point } from './Trend.tsx'

type Home = { id: number; at: string; day: string; systolic: number | null; diastolic: number | null; pulse: number | null; sugar: number | null; fasting: boolean | null; weight: number | null }
type Answer = { list: Home[]; warnings?: string[] }
/** The limits are decided on the server, in between.ts. */
const ADVICE: Record<string, [string, string, urgent: boolean]> = {
  pressureHigh: ['This blood pressure is very high', 'Sit quietly for five minutes and measure again. If it’s still this high, call the hospital now. With chest pain, trouble breathing, weakness or trouble speaking, call an ambulance.', true],
  pressurePregnant: ['This is high in pregnancy', 'Call the hospital today. With a severe headache, blurred sight or pain under your ribs, come to Emergency at once.', true],
  pressureLow: ['This blood pressure is low', 'Sit or lie down. If you feel faint, cold or confused, call the hospital now.', false],
  sugarLow: ['Your sugar is low', 'Have something sweet now, such as a glass of juice or three spoons of sugar in water. Measure again in 15 minutes. If someone is confused or can’t swallow, give nothing by mouth and call an ambulance.', true],
  sugarHigh: ['Your sugar is very high', 'Drink water and call the hospital today. With vomiting, deep breathing or confusion, call an ambulance.', true],
}
const KINDS = { pressure: 'Blood pressure', sugar: 'Blood sugar', weight: 'Weight' }
export function HomeReadings() {
  const { call, member, demo } = useSession(), { data, setData, error } = useMine<Answer>('/my/readings'), hospital = useHospital(), work = useWork()
  const [kind, setKind] = useState<keyof typeof KINDS>('pressure'), [form, setForm] = useState<Record<string, string>>({}), [fasting, setFasting] = useState<'yes' | 'no'>('yes')
  const [warnings, setWarnings] = useState<string[]>([]), [saved, setSaved] = useState(false), [removing, setRemoving] = useState<Home | null>(null)
  const field = (key: string, label: string, min: number, max: number, hint: string, required = true, step = 1) => <label>{t(label)}<input type="number" inputMode="decimal" dir="ltr" required={required} min={min} max={max} step={step} placeholder={hint} value={form[key] ?? ''} onChange={(e) => { setForm({ ...form, [key]: e.target.value }); setSaved(false) }} /></label>
  const n = (key: string) => form[key] ? Number(form[key]) : null
  const save = () => work.run(async () => {
    const body = kind === 'pressure' ? { systolic: n('systolic'), diastolic: n('diastolic'), pulse: n('pulse') } : kind === 'sugar' ? { sugar: n('sugar'), fasting: fasting === 'yes' } : { weight: n('weight') }
    const done = await call<Answer>('/my/readings', { ...body, memberId: member })
    setData(done); setWarnings(done.warnings ?? []); setForm({}); setSaved(true)
  })
  // The newest of each day, oldest first.
  const line = (pick: (r: Home) => Point | null) => [...new Map([...data?.list ?? []].reverse().flatMap((r) => { const p = pick(r); return p ? [[p.day, p] as const] : [] })).values()]
  const charts = [{ name: 'Blood pressure', unit: 'mmHg', points: line((r) => r.systolic ? { day: r.day, value: r.systolic, low: r.diastolic! } : null) }, { name: 'Sugar before eating', unit: 'mg/dL', points: line((r) => r.sugar && r.fasting ? { day: r.day, value: r.sugar } : null) },
    { name: 'Sugar after eating', unit: 'mg/dL', points: line((r) => r.sugar && !r.fasting ? { day: r.day, value: r.sugar } : null) }, { name: 'Weight', unit: 'kg', points: line((r) => r.weight ? { day: r.day, value: r.weight } : null) }].filter((c) => c.points.length > 1)
  const words = (r: Home) => r.systolic ? ltr(`${r.systolic}/${r.diastolic} mmHg`) : r.sugar ? ltr(`${r.sugar} mg/dL`) : r.weight ? ltr(`${r.weight} kg`) : ltr(`${r.pulse}`)
  return <section className="my-part"><h2>{t('Measured at home')}</h2><div className="my-home form-first">
    <div><div role="alert">{warnings.map((w) => <div key={w} className={`my-advice ${ADVICE[w][2] ? 'urgent' : ''}`}><Icon name="siren" size={26} /><div><strong>{t(ADVICE[w][0])}</strong><p>{t(ADVICE[w][1])}</p><p className="acts">{hospital?.emergency && <a className="button" href={`tel:${hospital.emergency}`}>{t('Ambulance')} <b dir="ltr">{hospital.emergency}</b></a>}{hospital?.phone && <a className="button" href={`tel:${hospital.phone.replace(/[^\d+]/g, '')}`}>{t('Hospital')} <b dir="ltr">{hospital.phone}</b></a>}</p></div></div>)}</div>
      {charts.map((c) => <Panel key={c.name} title={t(c.name)} more={<b dir="ltr">{c.points.at(-1)!.value}{c.points.at(-1)!.low !== undefined && `/${c.points.at(-1)!.low}`} {c.unit}</b>}><Trend name={c.name} unit={c.unit} points={c.points} /></Panel>)}
      <Panel title={t('Your readings')}><Wrong>{error}</Wrong>{data?.list.length === 0 && <p>{t('Nothing yet. A few readings each week help your doctor more than one at the hospital.')}</p>}
        <ul className="my-list">{data?.list.slice(0, 8).map((r) => <li key={r.id}><div><strong>{words(r)}</strong><span className="muted">{dayName(r.day)}{', '}{ltr(clock(r.at))}{r.sugar && `. ${t(r.fasting ? 'Before eating' : 'After eating')}`}{r.systolic && r.pulse ? `. ${t('Pulse')} ${ltr(r.pulse)}` : ''}</span></div><button className="plain" aria-label={`${t('Remove')}: ${words(r)}`} onClick={() => setRemoving(r)}>{t('Remove')}</button></li>)}</ul></Panel></div>
    <aside><Panel title={t('Add a reading')} className="lined"><form className="my-form" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <Choice label={t('What did you measure?')} options={Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, t(v)])) as typeof KINDS} value={kind} onChange={(k) => { setKind(k); setSaved(false); setWarnings([]) }} />
      {kind === 'pressure' && <><div className="my-pair">{field('systolic', 'Higher number', 50, 280, '120')}{field('diastolic', 'Lower number', 20, 180, '80')}</div>{field('pulse', 'Pulse (optional)', 20, 250, '72', false)}</>}
      {kind === 'sugar' && <>{field('sugar', 'Sugar, in mg/dL', 20, 800, '110')}<Choice label={t('When?')} options={{ yes: t('Before eating'), no: t('After eating') }} value={fasting} onChange={setFasting} /></>}
      {kind === 'weight' && field('weight', 'Weight, in kg', 0.5, 400, '70', true, 0.1)}
      <Wrong>{removing ? '' : work.error}</Wrong><p role="status">{saved && t('Saved. Your doctor sees it when they open your file.')}</p><button className="primary big" disabled={work.busy}>{t('Save reading')}</button></form>
      <p className="muted">{t('Nobody at the hospital watches these as they come in. If you feel ill, don’t wait: call.')}{demo && ` ${t('This is a public demo, so write only invented details.')}`}</p></Panel></aside></div>
    {removing && <Ask title={t('Remove this reading?')} yes={t('Remove')} no={t('Keep')} busy={work.busy} error={work.error} onClose={() => { setRemoving(null); work.setError('') }} onYes={() => work.run(async () => { setData(await call<Answer>(`/my/readings/${removing.id}${member ? `?member=${member}` : ''}`, undefined, 'DELETE')); setWarnings([]) })}><p>{words(removing)}, {dayName(removing.day)}</p></Ask>}
  </section>
}
