/** @jsxImportSource ./say/care */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { api, dayName, HOUSE, useLive, WARDS, type Consultation, type Department, type Order, type PatientFile, type Prescription, type TestInfo, type User, type Vitals, type HomeReading } from './api.ts'
import { OnTheWay } from './Ambulances.tsx'
import { PatientBlood } from './Blood.tsx'
import { FamilyPart } from './Family.tsx'
import { EmergencyList } from './Triage.tsx'
import { Level, lineStyle, useDemo, useHospital } from './ui.tsx'
import { Referrals, ScansPart } from './Scans.tsx'
import { useOutages } from './Upkeep.tsx'
import { AskForBed } from './Wards.tsx'

const longDay = (day: string) => dayName(day, { day: 'numeric', month: 'long', year: 'numeric' })
const fields = (form: HTMLFormElement) => Object.fromEntries(new FormData(form)) as Record<string, string>
export type Send = (path: string, body?: unknown, method?: string) => Promise<any>

let known: Promise<TestInfo[]> | undefined
function useTests() {
  const [tests, setTests] = useState<TestInfo[]>([])
  useEffect(() => { (known ??= api<TestInfo[]>('/care/tests')).then(setTests).catch(() => { known = undefined }) }, [])
  return tests
}

/** One patient's file. The server sends only the parts this person's work needs. */
export function Record({ fileId, watch: queues, onStay }: { fileId: number; watch: number[]; onStay?: boolean }) {
  const watch = [WARDS, HOUSE, ...queues]
  const { data: file, error, reload } = useLive<PatientFile>(`/care/files/${fileId}`, watch)
  const [problem, setProblem] = useState('')
  const demo = useDemo()
  if (!file) return <p>{error || 'Opening the file…'}</p>
  const send: Send = async (path, body, method) => {
    setProblem('')
    try { const r = await api<any>(path, body, method); await reload(); return r ?? true } catch (e) { setProblem((e as Error).message); return null }
  }
  const { patient: p, can } = file
  const clinic = can.includes('clinic'), nurse = can.includes('nurse')
  const allergies = file.notes.filter((n) => n.kind === 'allergy')
  return (
    <article className="record">
      <header>
        <div><h2>{p.name}</h2><p>{[p.number, p.age !== null && (p.age < 2 ? `born ${longDay(p.born!)}` : `${p.age} years`), p.sex, p.bloodGroup && `blood group ${p.bloodGroup}`].filter(Boolean).join(', ')}</p></div>
        {(clinic || nurse) && <Details file={file} send={send} />}
      </header>
      <p className={`allergies${allergies.length ? ' has' : ''}`}>{allergies.length
        ? <><strong>Allergic to {allergies.map((a) => a.name).join(', ')}.</strong> {allergies.filter((a) => a.detail).map((a) => `${a.name}: ${a.detail.toLowerCase()}`).join('. ')}</>
        : 'No allergies are recorded. Ask before giving anything new.'}</p>
      {file.triage && <p className="triaged"><Level level={file.triage.level} /> {file.triage.reason} <span className="muted">Assessed by {file.triage.by}.</span></p>}
      {file.stayId && !onStay && <p><Link className="button" to={`/stay/${file.stayId}`}>Open their hospital stay</Link></p>}
      {demo && !onStay && <p className="demo-note">This is a sample hospital, so write only invented details.</p>}
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <div className="record-parts">
        <div>
          {clinic && file.ticketId && <Consulting key={file.ticketId} file={file} ticketId={file.ticketId} send={send} />}
          {can.includes('lab') && <LabWork orders={file.orders!} send={send} />}
          {can.includes('pharmacy') && <Dispensing list={file.prescriptions!} send={send} />}
          {(can.includes('imaging') || clinic) && <ScansPart key={`scans${p.id}`} fileId={p.id} watch={watch} ticketId={file.ticketId} />}
          {nurse && <VitalsForm fileId={p.id} send={send} />}
          {(clinic || nurse) && <FamilyPart key={p.id} fileId={p.id} watch={watch} />}
          {(clinic || nurse) && <Referrals key={`letters${p.id}`} fileId={p.id} watch={watch} canWrite={clinic} />}
          {clinic && <History file={file} />}
        </div>
        <aside>
          {file.vitals && <Readings list={file.vitals} age={p.age}>{clinic && <details><summary>Add readings</summary><VitalsForm fileId={p.id} send={send} /></details>}</Readings>}
          {!!file.home?.length && <FromHome list={file.home} />}
          {!(can.length === 1 && (can[0] === 'lab' || can[0] === 'imaging')) && <Notes file={file} send={send} />}
        </aside>
      </div>
    </article>
  )
}

function Details({ file, send }: { file: PatientFile; send: Send }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const p = file.patient
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = fields(e.currentTarget)
    if (await send(`/care/files/${p.id}/details`, { born: f.born || null, sex: f.sex || null, bloodGroup: f.bloodGroup || null }, 'PUT')) dialog.current?.close()
  }
  return <>
    <button onClick={() => dialog.current?.showModal()}>Edit details</button>
    <dialog ref={dialog} aria-labelledby="details-title"><form onSubmit={submit}>
      <h2 id="details-title">{p.name}</h2>
      <label>Date of birth<input name="born" type="date" defaultValue={p.born ?? ''} /></label>
      <label>Sex<select name="sex" defaultValue={p.sex ?? ''}><option value="">Not recorded</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select></label>
      <label>Blood group<select name="bloodGroup" defaultValue={p.bloodGroup ?? ''}><option value="">Not recorded</option>{['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((g) => <option key={g}>{g}</option>)}</select></label>
      <div className="dialog-actions"><button type="button" onClick={() => dialog.current?.close()}>Cancel</button><button className="primary">Save details</button></div>
    </form></dialog>
  </>
}

// ---- The doctor's part ----
function Consulting({ file, ticketId, send }: { file: PatientFile; ticketId: number; send: Send }) {
  const start = file.consultations?.find((c) => c.id === ticketId)
  const [text, setText] = useState({ complaint: start?.complaint ?? '', notes: start?.notes ?? '', diagnosis: start?.diagnosis ?? '' })
  const [state, setState] = useState<'saved' | 'typing' | 'failed'>('saved')
  const latest = useRef(text)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // Saves a moment after typing stops, and at once when the field is left.
  async function save() {
    clearTimeout(timer.current); timer.current = undefined
    const sent = latest.current
    try { await api(`/care/tickets/${ticketId}/consultation`, sent, 'PUT'); if (latest.current === sent) setState('saved') } catch { setState('failed') }
  }
  useEffect(() => () => { if (timer.current) void save() }, [])
  const field = (name: keyof typeof text) => ({
    value: text[name], onBlur: () => { if (timer.current) void save() },
    onChange: (e: { target: { value: string } }) => {
      latest.current = { ...latest.current, [name]: e.target.value }
      setText(latest.current); setState('typing')
      clearTimeout(timer.current); timer.current = setTimeout(save, 900)
    },
  })
  const medicines = file.prescriptions!.filter((p) => p.ticketId === ticketId), orders = file.orders!.filter((o) => o.ticketId === ticketId)
  return (
    <section className="consulting">
      <div className="heading"><h3>This consultation</h3><span role="status" className={state === 'failed' ? 'error' : 'muted'}>{state === 'saved' ? 'Saved' : state === 'typing' ? 'Saving…' : 'Not saved. Check the connection, then type again.'}</span></div>
      <label>Reason for coming<input maxLength={300} {...field('complaint')} /></label>
      <label>Notes<textarea rows={4} maxLength={3000} {...field('notes')} /><small>Only doctors treating this patient see these.</small></label>
      <label>Diagnosis<input maxLength={300} {...field('diagnosis')} /></label>
      <h3>Medicines</h3>
      {medicines.length > 0 && <ul className="items">{medicines.map((m) => <li key={m.id}><MedicineText p={m} /><button className="plain" onClick={() => send(`/care/prescriptions/${m.id}`, undefined, 'DELETE')} aria-label={`Remove ${m.medicine}`}>Remove</button></li>)}</ul>}
      <Prescribe ticketId={ticketId} send={send} />
      <OrderTests ticketId={ticketId} orders={orders} send={send} />
      {!file.stayId && <><PatientBlood fileId={file.patient.id} user={{ role: 'staff' }} /><AskForBed ticketId={ticketId} send={send} /></>}
      <FollowUp ticketId={ticketId} />
    </section>
  )
}

const MedicineText = ({ p }: { p: Prescription }) => (
  <span><strong>{p.medicine}</strong>{[p.dose, p.howOften.toLowerCase(), p.days && `for ${p.days} days`].filter(Boolean).join(', ')}{p.note && `. ${p.note}`}{p.allergyReason && <em>Given despite an allergy: {p.allergyReason}</em>}{p.status === 'ordered' && p.inStock === 0 && <em>Our pharmacy has none left</em>}</span>
)

function Prescribe({ ticketId, send }: { ticketId: number; send: Send }) {
  const [warning, setWarning] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget, f = fields(form)
    const r = await send(`/care/tickets/${ticketId}/prescriptions`, { ...f, days: f.days ? Number(f.days) : null })
    if (r?.saved) { form.reset(); setWarning(''); form.querySelector('input')?.focus() } else if (r) setWarning(r.warning)
  }
  return (
    <form className="prescribe" onSubmit={submit} onChange={(e) => { if ((e.target as unknown as HTMLInputElement).name === 'medicine') setWarning('') }}>
      <label>Medicine<input name="medicine" required minLength={2} maxLength={120} placeholder="Paracetamol 500 mg" autoComplete="off" /></label>
      <label>Dose<input name="dose" required maxLength={60} placeholder="1 tablet" autoComplete="off" /></label>
      <label>How often<input name="howOften" required maxLength={80} list="how-often" autoComplete="off" /></label>
      <datalist id="how-often">{['Once a day', 'Twice a day', 'Three times a day', 'Every 6 hours if needed', 'At night', 'Before meals'].map((o) => <option key={o} value={o} />)}</datalist>
      <label>Days<input name="days" type="number" min={1} max={365} /></label>
      <label className="wide">Note for the patient (optional)<input name="note" maxLength={200} placeholder="After food" autoComplete="off" /></label>
      {warning && <div className="warning" role="alert"><strong>{warning}</strong><label>Reason to prescribe it anyway<input name="allergyReason" required maxLength={200} autoFocus autoComplete="off" /></label></div>}
      <button>{warning ? 'Prescribe anyway' : 'Add medicine'}</button>
    </form>
  )
}

function OrderTests({ ticketId, orders, send }: { ticketId: number; orders: Order[]; send: Send }) {
  const tests = useTests()
  const out = useOutages().filter((o) => o.tests.length)
  return <>
    <h3>Tests</h3>
    {out.map((o) => <p key={o.id} className="notice-line"><strong>{o.name} is out of order.</strong> Delayed: {tests.filter((t) => o.tests.includes(t.key)).map((t) => t.name).join(', ')}.</p>)}
    <div className="tests">{tests.map((t) => {
      const order = orders.find((o) => o.test === t.key)
      return <button key={t.key} type="button" aria-pressed={!!order} disabled={order?.status === 'done'}
        onClick={() => order ? send(`/care/tests/${order.id}`, undefined, 'DELETE') : send(`/care/tickets/${ticketId}/tests`, { tests: [t.key] })}>{t.name}</button>
    })}</div>
  </>
}

function FollowUp({ ticketId }: { ticketId: number }) {
  const [days, setDays] = useState<{ day: string; times: string[] }[] | null>(null)
  const [day, setDay] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const queueId = Number(useParams().id)
  if (!queueId) return null
  const load = () => { if (!days) api<{ day: string; times: string[] }[]>(`/queues/${queueId}/slots`).then(setDays).catch((e) => setMessage({ ok: false, text: e.message })) }
  const chosen = days?.find((d) => d.day === day) ?? days?.[0]
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const w = fields(e.currentTarget)
    try { await api(`/care/tickets/${ticketId}/follow-up`, w); setMessage({ ok: true, text: `Booked for ${dayName(w.day)} at ${w.time}.` }); setDays(null) } catch (err) { setMessage({ ok: false, text: (err as Error).message }) }
  }
  return (
    <details onToggle={(e) => { if (e.currentTarget.open) load() }}><summary>Book a follow-up</summary>
      {message && <p className={message.ok ? 'ok' : 'error'} role="status">{message.text}</p>}
      {days && !chosen && <p>There are no free times in the next two weeks.</p>}
      {chosen && days && <form className="row-form" onSubmit={submit}>
        <label>Day<select name="day" value={chosen.day} onChange={(e) => setDay(e.target.value)}>{days.map((d) => <option key={d.day} value={d.day}>{dayName(d.day)}</option>)}</select></label>
        <label>Time<select name="time" key={chosen.day}>{chosen.times.map((t) => <option key={t}>{t}</option>)}</select></label>
        <button>Book follow-up</button>
      </form>}
    </details>
  )
}

function ResultLines({ order }: { order: Order }) {
  return <>
    <table className="results"><tbody>{order.results!.map((r) => (
      <tr key={r.name} className={r.outside ? 'outside' : ''}><th scope="row">{r.name}</th><td><b>{r.value}</b> {r.unit}</td><td>{r.outside ? 'Outside usual' : 'Usual'}: {r.usual}</td></tr>
    ))}</tbody></table>
    {order.note && <p>{order.note}</p>}{order.corrected && <p className="muted">This result was corrected.</p>}
  </>
}

/** Past visits, newest first, with everything that happened in each. */
function History({ file }: { file: PatientFile }) {
  const visits = [...new Set([...file.consultations!, ...file.prescriptions!, ...file.orders!].map((x) => x.visitId))].sort((a, b) => b - a)
  const shown = visits.map((id) => {
    const consultations = file.consultations!.filter((c) => c.visitId === id && c.id !== file.ticketId)
    const orders = file.orders!.filter((o) => o.visitId === id && (o.ticketId !== file.ticketId || o.status === 'done')), medicines = file.prescriptions!.filter((p) => p.visitId === id && p.ticketId !== file.ticketId)
    return { id, consultations, orders, medicines, day: [...file.consultations!, ...file.prescriptions!, ...file.orders!].find((x) => x.visitId === id)!.day }
  }).filter((v) => v.consultations.length || v.orders.length || v.medicines.length)
  return (
    <section className="history"><h3>Visits</h3>
      {!shown.length && <p>Nothing has been written for earlier visits.</p>}
      {shown.map((v, i) => (
        <details key={v.id} open={i === 0}><summary>{longDay(v.day)}{v.consultations.map((c) => c.diagnosis && `, ${c.diagnosis.toLowerCase()}`)}</summary>
          {v.consultations.map((c) => <ConsultationText key={c.id} c={c} />)}
          {v.orders.map((o) => <div key={o.id}><h4>{o.name}</h4>{o.results ? <ResultLines order={o} /> : <p>Waiting for the laboratory.</p>}</div>)}
          {v.medicines.length > 0 && <><h4>Medicines</h4><ul className="items">{v.medicines.map((m) => <li key={m.id}><MedicineText p={m} /><span className="muted">{GIVEN[m.status]}</span></li>)}</ul></>}
          <Link className="button" to={`/patient/${file.patient.id}/print/${v.id}`}>Print summary</Link>
        </details>
      ))}
    </section>
  )
}
const GIVEN = { ordered: 'Not collected yet', given: 'Given', not_given: 'Not given' }
const ConsultationText = ({ c }: { c: Consultation }) => (
  <div><h4>{c.queue}</h4>{c.complaint && <p>Came with: {c.complaint}</p>}{c.diagnosis && <p>Diagnosis: <strong>{c.diagnosis}</strong></p>}{c.notes && <p>{c.notes}</p>}{c.advice && <p>Advice: {c.advice}</p>}</div>
)

// ---- Nurse ----
const READINGS = [
  { key: 'temperature', name: 'Temperature', unit: '°C', step: 0.1, low: 36, high: 37.9 }, { key: 'pulse', name: 'Pulse', unit: 'per min', step: 1, low: 60, high: 100 },
  { key: 'oxygen', name: 'Oxygen', unit: '%', step: 1, low: 95, high: 100 }, { key: 'weight', name: 'Weight', unit: 'kg', step: 0.1 },
] as const

export function VitalsForm({ fileId, send }: { fileId: number; send: Send }) {
  const [saved, setSaved] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const ok = await send(`/care/files/${fileId}/vitals`, Object.fromEntries(Object.entries(fields(form)).map(([k, v]) => [k, v === '' ? null : Number(v)])))
    if (ok) { form.reset(); setSaved(true) }
  }
  return (
    <form className="vitals-form" onSubmit={submit} onChange={() => setSaved(false)}>
      <h3>Take readings</h3>
      <fieldset><legend>Blood pressure (mmHg)</legend><input name="systolic" type="number" aria-label="Higher number" placeholder="120" min={50} max={280} /><span>over</span><input name="diastolic" type="number" aria-label="Lower number" placeholder="80" min={20} max={180} /></fieldset>
      {READINGS.map((r) => <label key={r.key}>{r.name} ({r.unit})<input name={r.key} type="number" step={r.step} inputMode="decimal" /></label>)}
      <button className="primary">Save readings</button>
      {saved && <p className="ok" role="status">Saved. The doctor can see them now.</p>}
    </form>
  )
}

/** What the patient measured. Kept apart, because nobody here saw how it was taken. */
function FromHome({ list }: { list: HomeReading[] }) {
  const line = (r: HomeReading) => [r.systolic && `${r.systolic}/${r.diastolic} mmHg`, r.pulse && `pulse ${r.pulse}`, r.sugar && `sugar ${r.sugar} mg/dL ${r.fasting ? 'before eating' : 'after eating'}`, r.weight && `${r.weight} kg`].filter(Boolean).join(', ')
  const row = (r: HomeReading) => <li key={r.id}>{dayName(r.day)}: {line(r)}</li>
  return <section><h3>Readings from home</h3><ul className="earlier">{list.slice(0, 5).map(row)}</ul>{list.length > 5 && <details><summary>Earlier readings</summary><ul className="earlier">{list.slice(5).map(row)}</ul></details>}<p className="muted">Taken by the patient, not checked by staff.</p></section>
}

function Readings({ list, age, children }: { list: Vitals[]; age: number | null; children?: ReactNode }) {
  const v = list[0]
  const adult = age !== null && age >= 18 // children's usual ranges depend on age, so nothing is marked for them
  const time = (at: string) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const pressure = (x: Vitals) => x.systolic ? `${x.systolic}/${x.diastolic}` : null
  return (
    <section><h3>Readings</h3>
      {!v ? <p>None yet.</p> : <>
        <dl className="readings">
          {pressure(v) && <div className={adult && (v.systolic! >= 140 || v.diastolic! >= 90 || v.systolic! < 90) ? 'outside' : ''}><dt>Blood pressure</dt><dd>{pressure(v)}</dd></div>}
          {READINGS.map((r) => v[r.key] !== null && <div key={r.key} className={adult && 'low' in r && (v[r.key]! < r.low || v[r.key]! > r.high) ? 'outside' : ''}><dt>{r.name}</dt><dd>{v[r.key]} <small>{r.unit}</small></dd></div>)}
        </dl>
        <p className="muted">{dayName(v.day)} at {time(v.at)}, by {v.by}.{adult ? ' Marked values are outside the usual adult range.' : age === null && ' Add a date of birth to have unusual values marked.'}</p>
        {list.length > 1 && <details><summary>Earlier readings</summary><ul className="earlier">{list.slice(1).map((x) => <li key={x.id}>{dayName(x.day)} {time(x.at)}: {[pressure(x), x.temperature && `${x.temperature} °C`, x.pulse && `pulse ${x.pulse}`, x.oxygen && `oxygen ${x.oxygen}%`, x.weight && `${x.weight} kg`].filter(Boolean).join(', ')}</li>)}</ul></details>}
      </>}
      {children}
    </section>
  )
}

const KINDS = { allergy: 'Allergies', condition: 'Long-term conditions', medicine: 'Medicines they take' }
function Notes({ file, send }: { file: PatientFile; send: Send }) {
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    if (await send(`/care/files/${file.patient.id}/notes`, fields(form))) form.reset()
  }
  return (
    <section>{(Object.keys(KINDS) as (keyof typeof KINDS)[]).map((kind) => {
      const list = file.notes.filter((n) => n.kind === kind)
      return <div key={kind}><h3>{KINDS[kind]}</h3>{list.length ? <ul className="items">{list.map((n) => <li key={n.id}><span><strong>{n.name}</strong>{n.detail}{n.by === file.patient.name && ' (told us in the app)'}</span><button className="plain" aria-label={`Remove ${n.name}`} onClick={() => send(`/care/files/${file.patient.id}/notes/${n.id}`, undefined, 'DELETE')}>Remove</button></li>)}</ul> : <p className="muted">None recorded.</p>}</div>
    })}
      <details><summary>Add to the file</summary><form className="stack" onSubmit={submit}>
        <label>What is it?<select name="kind"><option value="allergy">Allergy</option><option value="condition">Long-term condition</option><option value="medicine">Medicine they take</option></select></label>
        <label>Name<input name="name" required minLength={2} maxLength={80} autoComplete="off" /></label>
        <label>Detail (optional)<input name="detail" maxLength={160} placeholder="What happens, or how much" autoComplete="off" /></label>
        <button>Add to file</button></form></details>
    </section>
  )
}

// ---- Laboratory and pharmacy ----
function LabWork({ orders, send }: { orders: Order[]; send: Send }) {
  const tests = useTests()
  const [correcting, setCorrecting] = useState<number | null>(null)
  const today = orders.filter((o) => o.today), before = orders.filter((o) => !o.today && o.results)
  return (
    <section><h3>Tests ordered today</h3>
      {!today.length && <p>The doctor hasn’t ordered any tests in Wayline.</p>}
      {today.map((o) => {
        const info = tests.find((t) => t.key === o.test)
        const editing = o.status === 'ordered' || correcting === o.id
        return <div key={o.id} className="work"><div className="heading"><h4>{o.name}</h4>{o.status === 'done' && !editing && <button onClick={() => setCorrecting(o.id)}>Correct it</button>}</div>
          {!editing ? <ResultLines order={o} /> : info && <form onSubmit={async (e) => {
            e.preventDefault()
            const { note, ...values } = fields(e.currentTarget)
            if (await send(`/care/tests/${o.id}/result`, { values, note, correct: o.status === 'done' })) setCorrecting(null)
          }}>
            {info.lines.map((l) => { const old = o.results?.find((r) => r.name === l.name)?.value; return <label key={l.name}>{l.name}{l.unit && ` (${l.unit})`}
              {l.options ? <select name={l.name} defaultValue={old ?? ''} required><option value="" disabled>Choose</option>{l.options.map((x) => <option key={x}>{x}</option>)}</select> : <input name={l.name} type="number" step="any" min={0} required defaultValue={old} />}</label> })}
            <label className="wide">Note (optional)<input name="note" maxLength={300} defaultValue={o.note} /></label>
            <div className="actions"><button className="primary">{o.status === 'done' ? 'Save correction' : 'Save result'}</button>{o.status === 'done' && <button type="button" onClick={() => setCorrecting(null)}>Cancel</button>}</div>
          </form>}
        </div>
      })}
      {before.length > 0 && <details><summary>Earlier results</summary>{before.map((o) => <div key={o.id}><h4>{o.name}, {longDay(o.day)}</h4><ResultLines order={o} /></div>)}</details>}
    </section>
  )
}

function Dispensing({ list, send }: { list: Prescription[]; send: Send }) {
  const [refusing, setRefusing] = useState<number | null>(null)
  const today = list.filter((p) => p.today), before = list.filter((p) => !p.today)
  return (
    <section><h3>Medicines to give</h3>
      {!today.length && <p>The doctor hasn’t prescribed anything in Wayline.</p>}
      {today.map((p) => (
        <div key={p.id} className="work"><div className="medicine"><MedicineText p={p} />
          {p.status !== 'ordered' ? <span className="muted">{GIVEN[p.status]}{p.handledNote && `: ${p.handledNote}`}</span> : refusing !== p.id && <span className="acts"><button onClick={() => setRefusing(p.id)}>Can’t give it</button></span>}</div>
          {p.status === 'ordered' && refusing !== p.id && <form className="row-form give" onSubmit={(e) => { e.preventDefault(); void send(`/care/prescriptions/${p.id}/handled`, { given: true, packs: Number(fields(e.currentTarget).packs) }) }}>
            {p.inStock !== null && <span className={p.inStock ? 'muted' : 'error'}>{p.inStock ? `${p.inStock} in stock` : 'Out of stock'}</span>}<label>Packs<input name="packs" type="number" min={1} max={50} required defaultValue={1} /></label><button className="primary" disabled={p.inStock === 0} aria-label={`${p.medicine} was given`}>Given</button></form>}
          {refusing === p.id && p.status === 'ordered' && <form className="row-form" onSubmit={async (e) => { e.preventDefault(); if (await send(`/care/prescriptions/${p.id}/handled`, { given: false, ...fields(e.currentTarget) })) setRefusing(null) }}>
            <label>Why not?<input name="note" required maxLength={300} placeholder="Out of stock" autoFocus /></label><button className="primary">Save</button><button type="button" onClick={() => setRefusing(null)}>Cancel</button></form>}
        </div>
      ))}
      {before.length > 0 && <details><summary>Earlier medicines</summary><ul className="items">{before.map((p) => <li key={p.id}><MedicineText p={p} /><span className="muted">{dayName(p.day)}, {GIVEN[p.status].toLowerCase()}</span></li>)}</ul></details>}
    </section>
  )
}

/** Beside the line: results back for a doctor, or work on its way to a lab or pharmacy. */
export function QueueWork({ queueId }: { queueId: number }) {
  const { data } = useLive<{ kind: string; results: { fileId: number; name: string; total: number; done: number; outside: boolean }[]; coming: { fileId: number; name: string; items: string[] }[] }>(`/care/queues/${queueId}`, [queueId])
  if (!data) return null
  if (data.kind === 'clinic') return data.results.length ? <><h2>Test results</h2><ul className="mini-list">{data.results.map((r) => (
    <li key={r.fileId}><Link to={`/patient/${r.fileId}`}>{r.name}</Link><span className={r.outside ? 'error' : 'muted'}>{r.done < r.total ? `${r.done} of ${r.total} ready` : r.outside ? 'Ready, some outside usual' : 'Ready'}</span></li>))}</ul></> : null
  return <><h2>On the way</h2>{data.coming.length ? <ul className="mini-list">{data.coming.map((c) => <li key={c.fileId}><Link to={`/patient/${c.fileId}`}>{c.name}</Link><span className="muted">{c.items.join('; ')}</span></li>)}</ul> : <p className="muted">Nobody has been sent here yet.</p>}</>
}

export function PatientPage({ user, watch }: { user: User; watch: number[] }) {
  const fileId = Number(useParams().file)
  return <div><Link to={user.role === 'nurse' ? '/nurse' : '/queues'} className="back">{user.role === 'nurse' ? 'Back to the nurse station' : 'Back to your queues'}</Link><Record key={fileId} fileId={fileId} watch={watch} /></div>
}

type Waiting = { patients: { fileId: number; name: string; token: string; priority: boolean; queue: string; color: string; joinedAt: string; measuredAt: string | null }[]; queueIds: number[] }
export function NurseStation({ departments }: { departments: Department[] | null }) {
  const { data, error } = useLive<Waiting>('/care/waiting', departments?.filter((d) => d.kind === 'clinic').flatMap((d) => d.queues.map((q) => q.id)) ?? [])
  const emergency = <EmergencyList queueIds={departments?.filter((d) => d.emergency).flatMap((d) => d.queues.map((q) => q.id)) ?? []} />
  if (!data) return <p>{error || 'Loading…'}</p>
  const todo = data.patients.filter((p) => !p.measuredAt), done = data.patients.filter((p) => p.measuredAt)
  const row = (p: Waiting['patients'][number]) => (
    <li key={p.fileId} style={lineStyle(p.color)}><b>{p.token}</b><span><strong>{p.name}</strong>{p.queue}{p.priority && <em>Priority</em>}</span><Link className={`button${p.measuredAt ? '' : ' primary'}`} to={`/patient/${p.fileId}`}>{p.measuredAt ? 'Open file' : 'Take readings'}</Link></li>
  )
  return (
    <div className="nurse"><h1>Nurse station</h1><OnTheWay />{emergency}<h2>Before the doctor</h2><p>{todo.length ? `${todo.length} waiting for readings before they see the doctor.` : 'Everyone waiting has been measured.'}</p>
      <ol>{todo.map(row)}</ol>{done.length > 0 && <><h2>Ready for the doctor</h2><ol>{done.map(row)}</ol></>}</div>
  )
}

/** A page to hand over: what was found, what to take, and the results. */
export function PrintSummary() {
  const { file: fileId, visit } = useParams()
  const hospital = useHospital()
  const [file, setFile] = useState<PatientFile | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api<PatientFile>(`/care/files/${fileId}`).then(setFile).catch((e) => setError(e.message)) }, [fileId])
  if (!file) return <p>{error || 'Loading…'}</p>
  const of = <T extends { visitId: number }>(list: T[] | null) => (list ?? []).filter((x) => x.visitId === Number(visit))
  const consultations = of(file.consultations), medicines = of(file.prescriptions), orders = of(file.orders).filter((o) => o.results)
  const day = [...consultations, ...medicines, ...orders][0]?.day
  const p = file.patient
  return (
    <article className="summary">
      <div className="no-print actions"><button className="primary" onClick={() => print()}>Print summary</button><Link className="button" to={`/patient/${p.id}`}>Back to the file</Link></div>
      <header><h1>{hospital?.name || 'Visit summary'}</h1><p>{[hospital?.address, hospital?.phone].filter(Boolean).join(', ')}</p></header>
      <p><strong>{p.name}</strong>, {p.number}{p.born && `, born ${longDay(p.born)}`}{day && <><br />Visit on {longDay(day)}</>}</p>
      {consultations.map((c) => <div key={c.id}><h2>{c.queue}</h2>{c.complaint && <p>Came with: {c.complaint}</p>}{c.diagnosis && <p>Diagnosis: <strong>{c.diagnosis}</strong></p>}{c.advice && <p>Advice: {c.advice}</p>}</div>)}
      {medicines.length > 0 && <><h2>Medicines</h2><ol>{medicines.map((m) => <li key={m.id}><strong>{m.medicine}</strong>, {[m.dose, m.howOften.toLowerCase(), m.days && `for ${m.days} days`].filter(Boolean).join(', ')}{m.note && `. ${m.note}`}</li>)}</ol></>}
      {orders.map((o) => <div key={o.id}><h2>{o.name}</h2><ResultLines order={o} /></div>)}
      <p className="sign-here">Doctor’s signature</p>
    </article>
  )
}
