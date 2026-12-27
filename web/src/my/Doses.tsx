// Today's medicines, to tick off, and whether to be reminded.
import { Link } from 'react-router'
import { useState } from 'react'
import { comma, dayName, t } from '../../../mobile/src/lib/language.ts'
import { alertsOn } from './alerts.ts'
import { Panel, Wrong } from './parts.tsx'
import { ltr, useMine, useSession, useWork } from './session.tsx'

type Slot = 'morning' | 'afternoon' | 'evening' | 'night'
type Doses = { alerts: boolean; hour: number; week: { day: string; of: number; taken: number }[]
  items: { id: number; medicine: string; dose: string; howOften: string; note: string; left: number | null; slots: { slot: Slot; hour: number; taken: boolean }[] | null }[] }
const PARTS: [Slot, string][] = [['morning', 'Morning'], ['afternoon', 'Afternoon'], ['evening', 'Evening'], ['night', 'Night']]

export function DosesToday() {
  const { call, member } = useSession(), { data, setData, error } = useMine<Doses>('/my/doses'), work = useWork()
  const [device, setDevice] = useState(true) // false once we know this browser shows no alerts
  if (!data) return error ? <Wrong>{error}</Wrong> : null
  if (!data.items.length) return null
  const all = data.items.flatMap((i) => i.slots ?? []), taken = all.filter((s) => s.taken).length, plain = data.items.filter((i) => !i.slots)
  const tick = (prescriptionId: number, slot: Slot, on: boolean) => work.run(async () => setData(await call<Doses>('/my/doses', { prescriptionId, slot, taken: on, memberId: member })))
  const remind = (on: boolean) => work.run(async () => { setData(await call<Doses>('/my/doses/alerts', { on, memberId: member }, 'PUT')); setDevice(!on || await alertsOn()) })
  return <Panel title={t('Medicines today')} className="my-doses" more={all.length > 0 && <strong role="status">{t('{a} of {b} taken', { a: taken, b: all.length })}</strong>}>
    {all.length > 0 && <div className="my-parts">{PARTS.map(([slot, name]) => { const here = data.items.flatMap((i) => i.slots?.filter((s) => s.slot === slot).map((s) => ({ ...i, s })) ?? [])
      return here.length > 0 && <fieldset key={slot} className={here.some(({ s }) => !s.taken && data.hour >= s.hour) ? 'now' : ''}><legend>{t(name)}</legend>{here.map((i) => <label key={i.id}><input type="checkbox" checked={i.s.taken} disabled={work.busy} onChange={(e) => void tick(i.id, slot, e.target.checked)} /><span><strong dir="ltr">{i.medicine}</strong><small dir="auto">{i.dose}{i.note && `. ${i.note}`}</small></span></label>)}</fieldset> })}</div>}
    {plain.length > 0 && <div><h3>{t(all.length ? 'Also prescribed, take as written' : 'Take as written')}</h3><ul className="my-list">{plain.map((i) => <li key={i.id}><div><strong dir="ltr">{i.medicine}</strong><span dir="auto">{[i.dose, i.howOften.toLowerCase(), i.note].filter(Boolean).join(', ')}</span></div></li>)}</ul></div>}
    {all.length > 0 && <>
      <div className="my-week" role="img" aria-label={data.week.filter((d) => d.of).map((d) => `${dayName(d.day)}: ${t('{a} of {b} taken', { a: d.taken, b: d.of })}`).join('; ')}>{data.week.map((d) => <span key={d.day} className={!d.of ? 'none' : d.taken === d.of ? 'full' : ''}><i><u style={{ height: `${d.of ? d.taken / d.of * 100 : 0}%` }} /></i>{dayName(d.day).split(' ')[0]}</span>)}</div>
      <p className="muted">{t('Missed one? Don’t take two at once. Ask the pharmacy or your doctor.')}{data.items.some((i) => i.left !== null && i.left <= 5) && <> <Link to="/my/record/medicines">{t('Running low? Ask for more')}</Link></>}</p>
      <label className="check"><input type="checkbox" checked={data.alerts} disabled={work.busy} onChange={(e) => void remind(e.target.checked)} />{t('Remind me at {times}', { times: [...new Set(all.map((s) => s.hour))].sort((a, b) => a - b).map((h) => ltr(`${String(h).padStart(2, '0')}:00`)).join(comma()) })}</label>
      {data.alerts && !device && <p className="my-warn">{t('This device doesn’t show alerts yet.')} <Link to="/my/settings">{t('Turn them on in Settings')}</Link></p>}</>}
    <Wrong>{work.error}</Wrong></Panel>
}
