// A record its owner chose to show. Opened from a private link, without an account.
import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { api } from './api.ts'
import type { Letter } from './Scans.tsx'
import { Brand, Icon, useDemo } from './ui.tsx'

type Shared = Pick<Letter, 'from' | 'patient' | 'notes' | 'medicines' | 'tests' | 'scans' | 'visits' | 'vitals'> & { openUntil: string; home: { id: number; day: string; systolic: number | null; diastolic: number | null; pulse: number | null; sugar: number | null; fasting: boolean | null; weight: number | null }[] }
const day = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
export function SharedRecord() {
  const { code } = useParams(), demo = useDemo(), [r, setRecord] = useState<Shared | null>(null), [error, setError] = useState('')
  useEffect(() => { document.title = 'Shared health record'; api<Shared>(`/shared/${code}`).then(setRecord).catch((e) => setError(e.message)) }, [code])
  if (!r) return <main className="center letter-page">{error ? <div className="calm-state"><Icon name="shield" size={28} /><p><strong>This record can’t be opened.</strong>{error}</p></div> : <p>Opening the record…</p>}</main>
  const p = r.patient, of = (kind: string) => r.notes.filter((n) => n.kind === kind).map((n) => n.detail ? `${n.name} (${n.detail.toLowerCase()})` : n.name), allergies = of('allergy'), v = r.vitals
  const list = (title: string, lines: string[]) => lines.length > 0 && <div><h2>{title}</h2><ul>{lines.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
  return <main className="letter-page"><div className="no-print letter-top"><Brand /><p>The patient chose to show you this. It’s private, and the link works until {new Date(r.openUntil).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.</p><button className="primary" onClick={() => print()}>Print record</button></div>
    {demo && <p className="demo-note no-print">This is a sample hospital, so what you read here may be invented.</p>}
    <article className="summary letter" dir="ltr" lang="en"><header><h1>{p.name}</h1><p>{[p.number, p.born && `born ${day(p.born)}`, p.sex, p.bloodGroup && `blood group ${p.bloodGroup}`].filter(Boolean).join(', ')}</p></header>
      <p className={allergies.length ? 'warning' : ''}><strong>{allergies.length ? `Allergic to ${allergies.join(', ')}.` : 'No allergies recorded.'}</strong></p>
      {list('Long-term conditions', of('condition'))}{list('Medicines', [...r.medicines.map((m) => `${m.medicine}, ${m.dose}, ${m.howOften.toLowerCase()}`), ...of('medicine').map((m) => `${m}, added by the patient or staff`)])}
      {list('What doctors found', r.visits.map((x) => `${day(x.day)}: ${x.diagnosis}`))}
      {list('Test results', r.tests.map((x) => `${day(x.day)}, ${x.test}: ${x.results?.map((y) => `${y.name} ${y.value} ${y.unit}`.trim() + (y.outside ? ` (outside usual ${y.usual})` : '')).join(', ')}`))}{list('Scans', r.scans.map((x) => `${day(x.day)}, ${x.scan}: ${x.conclusion}`))}
      {v && list('Last readings at the hospital', [[v.systolic && `blood pressure ${v.systolic}/${v.diastolic}`, v.pulse && `pulse ${v.pulse}`, v.temperature && `${v.temperature} °C`, v.oxygen && `oxygen ${v.oxygen}%`, v.weight && `${v.weight} kg`].filter(Boolean).join(', ')])}
      {list('Readings the patient took at home', r.home.map((h) => `${day(h.day)}: ${[h.systolic && `blood pressure ${h.systolic}/${h.diastolic} mmHg`, h.pulse && `pulse ${h.pulse}`, h.sugar && `sugar ${h.sugar} mg/dL ${h.fasting ? 'before' : 'after'} eating`, h.weight && `${h.weight} kg`].filter(Boolean).join(', ')}`))}
      <p className="muted">From the patient’s record at {[r.from.name, r.from.phone].filter(Boolean).join(', ')}. Not signed by a doctor.</p></article></main>
}
