/** @jsxImportSource ./say/care */
// Mothers and children: the vaccination card, a pregnancy from first visit to birth, and the two lists behind them.
import { useState } from 'react'
import { Link } from 'react-router'
import { dayName, HOUSE, WARDS, useLive } from './api.ts'
import { Icon } from './ui.tsx'
import { Dialog, useSend } from './Wards.tsx'

type Given = { id: number; givenOn: string; batch: string; place: string; byFamily: boolean; by: string | null }
export type Slot = { dose: string; name: string; against: string; dueOn: string; state: 'given' | 'overdue' | 'due' | 'soon' | 'later' | 'missed'; given: Given | null }
export type Card = { born: string | null; visits: { key: string; name: string; doses: Slot[] }[] }
export type Check = { id: number; at: string; days: number; systolic: number | null; diastolic: number | null; weight: number | null; height: number | null; heartbeat: number | null; protein: string | null; note?: string; by: string | null; concerns: string[] }
export type Pregnancy = { id: number; lastPeriod: string; dueOn: string; days: number; pastBirths: number; watch?: string; status: 'current' | 'born' | 'ended'; endedAt: string | null; endNote?: string; nextWeek: number | null; checks: Check[]; births: { id: number; bornAt: string; way: keyof typeof WAY; living: boolean; sex: string | null; weight: number | null; fileId: number | null }[] }
type Family = { card: Card | null; pregnancies: Pregnancy[]; mother: number | null; canBePregnant: boolean }

const WAY = { normal: 'Normal birth', assisted: 'Assisted birth', caesarean: 'Caesarean' }
const STATE = { given: 'Given', overdue: 'Overdue', due: 'Due now', soon: 'Due soon', later: 'Later', missed: 'Too late to give' }
const long = (day: string) => dayName(day, { day: 'numeric', month: 'short', year: 'numeric' })
const localDay = (at: string) => new Date(at).toLocaleDateString('en-CA')
export const weeks = (days: number) => `${Math.floor(days / 7)} weeks${days % 7 ? ` and ${days % 7} ${days % 7 === 1 ? 'day' : 'days'}` : ''}`
const today = () => new Date().toLocaleDateString('en-CA')
const num = (v?: string) => v ? Number(v) : null

/** On a patient's file, only when it applies to them. */
export function FamilyPart({ fileId, watch }: { fileId: number; watch: number[] }) {
  const { data, reload } = useLive<Family>(`/care/files/${fileId}/family`, watch), { problem, send } = useSend(reload)
  if (!data) return null
  const now = data.pregnancies.find((p) => p.status === 'current')
  return <>
    {problem && <p className="error" role="alert">{problem}</p>}
    {data.mother && <p><Link className="button" to={`/patient/${data.mother}`}>Open the mother’s file</Link></p>}
    {data.card && <VaccineCard card={data.card} fileId={fileId} send={send} />}
    {now && <Expecting p={now} send={send} />}
    {!now && data.canBePregnant && <StartPregnancy fileId={fileId} send={send} />}
    {data.pregnancies.filter((p) => p.status !== 'current').map((p) => <section key={p.id}><h3>{p.births.length ? `Birth, ${long(localDay(p.births[0].bornAt))}` : `Pregnancy ended, ${long(localDay(p.endedAt!))}`}</h3>
      {p.endNote && <p>{p.endNote}</p>}
      <ul className="items">{p.births.map((b) => <li key={b.id}><span><strong>{b.living ? { female: 'Girl', male: 'Boy', other: 'Baby' }[b.sex ?? 'other'] : 'Stillborn'}</strong>{[WAY[b.way], b.weight && `${(b.weight / 1000).toFixed(2)} kg`].filter(Boolean).join(', ')}</span>{b.fileId && <Link to={`/patient/${b.fileId}`}>Open the baby’s file</Link>}</li>)}</ul></section>)}
  </>
}
type Send = ReturnType<typeof useSend>['send']

export const DoseList = ({ doses, onRemove, says = STATE, day = long, told = 'the family says' }: { doses: Slot[]; onRemove?: (g: Given) => void; says?: Record<string, string>; day?: (d: string) => string; told?: string }) => (
  <ul>{doses.map((d) => <li key={d.dose} className={`is-${d.state}`}><Icon name={d.state === 'given' ? 'check' : 'drop'} size={16} /><div><strong>{d.name}</strong><span>{d.given ? [day(d.given.givenOn), d.given.place, d.given.byFamily && told, d.given.batch && `batch ${d.given.batch}`].filter(Boolean).join(', ') : `${says[d.state]}${d.state === 'missed' ? '' : `, ${day(d.dueOn)}`}`}</span>
    {d.given && onRemove && <button className="plain" onClick={() => onRemove(d.given!)} aria-label={`Remove ${d.name}`}>Remove</button>}</div></li>)}</ul>
)
function VaccineCard({ card, fileId, send }: { card: Card; fileId: number; send: Send }) {
  const [fixing, setFixing] = useState(false), [giving, setGiving] = useState<Slot[] | null>(null), [removing, setRemoving] = useState<Given | null>(null)
  const all = card.visits.flatMap((v) => v.doses), wanted = all.filter((d) => d.state === 'due' || d.state === 'overdue')
  return (
    <section className="vaccine-card"><div className="heading"><h3>Vaccinations</h3><button className={wanted.length ? 'primary' : ''} onClick={() => setGiving(all.filter((d) => !d.given && d.state !== 'missed'))}>Record vaccines</button></div>
      <p>{wanted.length ? <><strong>{wanted.length} due today:</strong> {wanted.map((d) => d.name).join(', ')}.</> : 'Nothing is due today.'}</p>
      <div className="vaccines">{card.visits.map((v) => <div key={v.key}><h4>{v.name}</h4><DoseList doses={v.doses} onRemove={fixing ? setRemoving : undefined} /></div>)}</div>
      <p className="muted">Pakistan’s free childhood schedule. Follow the national programme if it differs. {all.some((d) => d.given) && <button className="plain" onClick={() => setFixing(!fixing)}>{fixing ? 'Done correcting' : 'Correct a mistake'}</button>}</p>
      {giving && <Dialog title="Record vaccines" action="Save on the card" onClose={() => setGiving(null)} onSend={async (f, form) => {
        const doses = [...form.querySelectorAll<HTMLInputElement>('input[type=checkbox]:checked')].map((i) => i.value)
        if (!doses.length) return 'Choose at least one vaccine.'
        return await send(`/care/files/${fileId}/vaccines`, { doses, givenOn: f.givenOn, batch: f.batch, place: f.place }) ? null : 'Not saved. Read the message on the page.'
      }}>
        <div className="day-ticks dose-ticks">{giving.map((d) => <label key={d.dose} className="check"><input type="checkbox" value={d.dose} defaultChecked={wanted.includes(d)} />{d.name}</label>)}</div>
        <label>Given on<input name="givenOn" type="date" required defaultValue={today()} max={today()} min={card.born ?? undefined} /></label>
        <label>Batch number (optional)<input name="batch" maxLength={40} autoComplete="off" /></label>
        <label>Where, if not here (optional)<input name="place" maxLength={80} autoComplete="off" placeholder="Written on their paper card" /></label>
      </Dialog>}
      {removing && <Dialog title="Remove this vaccine?" action="Remove it" onClose={() => setRemoving(null)} onSend={async () => await send(`/care/files/${fileId}/vaccines/${removing.id}`, undefined, 'DELETE') ? null : 'Not removed.'}><p>Do this only if it was recorded by mistake. The record keeps who removed it.</p></Dialog>}
    </section>
  )
}

function StartPregnancy({ fileId, send }: { fileId: number; send: Send }) {
  const [open, setOpen] = useState(false)
  return <><p><button onClick={() => setOpen(true)}>Start a pregnancy record</button></p>
    {open && <Dialog title="Start a pregnancy record" action="Start" onClose={() => setOpen(false)} onSend={async (f) => await send(`/care/files/${fileId}/pregnancy`, { lastPeriod: f.lastPeriod, dueOn: f.dueOn || null, pastBirths: Number(f.pastBirths), watch: f.watch }) ? null : 'Not saved. Read the message on the page.'}>
      <label>First day of the last period<input name="lastPeriod" type="date" required max={today()} /></label>
      <label>Due date from a scan (optional)<input name="dueOn" type="date" /></label>
      <label>Births before this one<input name="pastBirths" type="number" min={0} max={20} required defaultValue={0} /></label>
      <label>What everyone should watch for (optional)<input name="watch" maxLength={300} placeholder="Caesarean last time" /></label>
    </Dialog>}</>
}

function Expecting({ p, send }: { p: Pregnancy; send: Send }) {
  const [open, setOpen] = useState<'check' | 'birth' | 'end' | null>(null), [babies, setBabies] = useState(1)
  const [warn, setWarn] = useState<string[]>([])
  const post = async (path: string, body: unknown) => { const r = await send(`/care/pregnancies/${p.id}/${path}`, body); if (r) setWarn(r.concerns ?? []); return r ? null : 'Not saved. Read the message on the page.' }
  const last = p.checks[0]
  return (
    <section className="expecting"><div className="heading"><h3>Pregnancy, {weeks(p.days)}</h3><button className="primary" onClick={() => setOpen('check')}>Record this visit</button></div>
      <p>Due {long(p.dueOn)}. {p.pastBirths ? `${p.pastBirths} ${p.pastBirths === 1 ? 'birth' : 'births'} before.` : 'First baby.'}{p.nextWeek && ` Next visit around week ${p.nextWeek}.`}</p>
      <Progress days={p.days} />
      {p.watch && <p className="notice-line"><strong>Watch for:</strong> {p.watch}</p>}
      {(warn.length ? warn : last?.concerns ?? []).length > 0 && <p className="warning" role="alert"><strong>{(warn.length ? warn : last.concerns).join('. ')}.</strong> A doctor should see her today.</p>}
      {p.checks.length > 0 && <div className="scroll"><table><thead><tr><th>Week</th><th>Pressure</th><th>Weight</th><th>Womb</th><th>Heartbeat</th><th>Protein</th><th>Notes</th></tr></thead><tbody>{p.checks.map((c) => <tr key={c.id}><td title={long(localDay(c.at))}>{Math.floor(c.days / 7)}</td><td>{c.systolic ? `${c.systolic}/${c.diastolic}` : ''}</td><td>{c.weight ? `${c.weight.toFixed(1)} kg` : ''}</td><td>{c.height ? `${c.height} cm` : ''}</td><td>{c.heartbeat ?? ''}</td><td>{c.protein ?? ''}</td><td className="wrap">{c.concerns.length > 0 && <em>{c.concerns.join('. ')}</em>}{c.note && <div>{c.note}</div>}<small>{c.by}</small></td></tr>)}</tbody></table></div>}
      <p className="row"><button onClick={() => setOpen('birth')}>Record the birth</button><button className="plain" onClick={() => setOpen('end')}>The pregnancy has ended</button></p>
      {open === 'check' && <Dialog title={`Visit at ${weeks(p.days)}`} action="Save visit" onClose={() => setOpen(null)} onSend={(f) => post('checks', { systolic: num(f.systolic), diastolic: num(f.diastolic), weight: num(f.weight), height: num(f.height), heartbeat: num(f.heartbeat), protein: f.protein || null, note: f.note })}>
        <div className="pair"><label>Blood pressure, higher<input name="systolic" type="number" min={50} max={280} autoFocus /></label><label>Lower<input name="diastolic" type="number" min={30} max={180} /></label></div>
        <div className="pair"><label>Weight (kg)<input name="weight" type="number" step={0.1} min={25} max={300} /></label><label>Womb height (cm)<input name="height" type="number" step={0.5} min={5} max={60} /></label></div>
        <div className="pair"><label>Baby’s heartbeat<input name="heartbeat" type="number" min={40} max={240} /></label><label>Protein in urine<select name="protein" defaultValue=""><option value="">Not checked</option><option value="none">None</option><option value="trace">Trace</option><option value="present">Present</option></select></label></div>
        <label>Notes (only staff see these)<textarea name="note" rows={3} maxLength={1000} /></label>
      </Dialog>}
      {open === 'birth' && <Dialog title="Record the birth" action="Save the birth" onClose={() => { setOpen(null); setBabies(1) }} onSend={(f) => post('birth', { bornAt: new Date(f.bornAt).toISOString(), way: f.way, note: f.note, babies: Array.from({ length: babies }, (_, i) => ({ living: f[`living${i}`] === 'yes', sex: f[`sex${i}`] || null, weight: num(f[`weight${i}`]) })) })}>
        <div className="pair"><label>Born at<input name="bornAt" type="datetime-local" required defaultValue={new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16)} /></label><label>How<select name="way">{Object.entries(WAY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label></div>
        {Array.from({ length: babies }, (_, i) => <fieldset key={i} className="pair three"><legend>{babies > 1 ? `Baby ${i + 1}` : 'The baby'}</legend><label>Outcome<select name={`living${i}`}><option value="yes">Living</option><option value="no">Stillborn</option></select></label><label>Sex<select name={`sex${i}`}><option value="">Not recorded</option><option value="female">Girl</option><option value="male">Boy</option><option value="other">Other</option></select></label><label>Weight (grams)<input name={`weight${i}`} type="number" min={300} max={8000} /></label></fieldset>)}
        {babies < 4 && <button type="button" className="plain" onClick={() => setBabies(babies + 1)}>Add another baby</button>}
        <label>Notes (only staff see these)<textarea name="note" rows={2} maxLength={500} /></label>
        <p className="muted">Each living baby gets a hospital number and a vaccination card straight away.</p>
      </Dialog>}
      {open === 'end' && <Dialog title="Close this pregnancy record" action="Close the record" onClose={() => setOpen(null)} onSend={(f) => post('end', { note: f.note })}><p>For a pregnancy that ended without a birth. No more reminders are sent. If the baby was born, record the birth instead.</p><label>What happened (only staff see this)<textarea name="note" rows={3} required minLength={3} maxLength={500} /></label></Dialog>}
    </section>
  )
}
export const Progress = ({ days }: { days: number }) => <div className="weeks-bar" role="img" aria-label={`Week ${Math.floor(days / 7)} of 40`}><i style={{ width: `${Math.min(100, days / 2.8)}%` }} />{[12, 20, 26, 30, 34, 36, 38].map((w) => <b key={w} style={{ insetInlineStart: `${w * 2.5}%` }} className={w * 7 <= days ? 'past' : ''} />)}</div>

// ---- The lists ----
const Calm = ({ children }: { children: string }) => <div className="calm-state"><Icon name="check" size={28} /><p>{children}</p></div>
export function Vaccines() {
  const { data, error } = useLive<{ children: number; upToDate: number; due: { id: number; number: string; name: string; born: string; phone: string | null; wanted: { name: string; dueOn: string; state: 'due' | 'overdue' | 'soon' }[] }[] }>('/care/vaccines', [WARDS, HOUSE])
  const [only, setOnly] = useState<'now' | 'soon'>('now')
  if (!data) return <p>{error || 'Loading…'}</p>
  const list = data.due.filter((c) => only === 'soon' ? !c.wanted.some((w) => w.state !== 'soon') : c.wanted.some((w) => w.state !== 'soon'))
  return (
    <div className="wards"><div className="title"><div><h1>Child vaccinations</h1><p>Children under two who have a file here. Call the families of those who are late.</p></div></div>
      <dl className="stats three"><div><dt>Children</dt><dd>{data.children}</dd></div><div><dt>Up to date</dt><dd>{data.upToDate}</dd></div><div className={data.children > data.upToDate ? 'hot' : ''}><dt>Vaccines due</dt><dd>{data.children - data.upToDate}</dd></div></dl>
      <div className="segments list-tools" role="group" aria-label="Show"><button aria-pressed={only === 'now'} onClick={() => setOnly('now')}>Due now</button><button aria-pressed={only === 'soon'} onClick={() => setOnly('soon')}>In the next two weeks</button></div>
      {!list.length ? <Calm>{only === 'now' ? 'Every child is up to date.' : 'Nobody has a vaccine due in the next two weeks.'}</Calm> : <ul className="rows">{list.map((c) => {
        const late = c.wanted.filter((w) => w.state === 'overdue')
        return <li key={c.id}><span><strong>{c.name}</strong>{c.number}, born {long(c.born)}{late.length > 0 && <em>Overdue since {long(late.map((w) => w.dueOn).sort()[0])}</em>}</span><span>{c.wanted.filter((w) => only === 'soon' || w.state !== 'soon').map((w) => w.name).join(', ')}</span>{c.phone ? <a className="button" href={`tel:${c.phone}`}>Call {c.phone}</a> : <span className="muted">No phone number</span>}</li>
      })}</ul>}
      <p className="muted">To record a vaccine, open the child’s file on the day they come.</p></div>
  )
}

type Expected = Omit<Pregnancy, 'checks' | 'births'> & { fileId: number; number: string; name: string; phone: string | null; age: number | null; seenAt: string | null; concerns: string[]; missed: number | null }
export function Maternity() {
  const { data, error } = useLive<{ expecting: Expected[]; births: { id: number; bornAt: string; way: keyof typeof WAY; sex: string | null; weight: number | null; mother: string; baby: string }[] }>('/care/maternity', [WARDS, HOUSE])
  const [show, setShow] = useState<'all' | 'doctor' | 'missed' | 'soon'>('all')
  if (!data) return <p>{error || 'Loading…'}</p>
  const lists = { all: data.expecting, doctor: data.expecting.filter((p) => p.concerns.length), missed: data.expecting.filter((p) => p.missed), soon: data.expecting.filter((p) => p.days >= 252) }
  const names = { all: 'Everyone', doctor: 'Needs a doctor', missed: 'Missed a visit', soon: 'Due within 4 weeks' }
  return (
    <div className="wards"><div className="title"><div><h1>Maternity</h1><p>Everyone expecting a baby here, the nearest due date first.</p></div></div>
      <dl className="stats three"><div><dt>Expecting</dt><dd>{lists.all.length}</dd></div><div className={lists.doctor.length ? 'hot' : ''}><dt>Needs a doctor</dt><dd>{lists.doctor.length}</dd></div><div><dt>Born this month</dt><dd>{data.births.length}</dd></div></dl>
      <div className="segments list-tools" role="group" aria-label="Show">{(Object.keys(names) as (keyof typeof names)[]).map((k) => <button key={k} aria-pressed={show === k} onClick={() => setShow(k)}>{names[k]} ({lists[k].length})</button>)}</div>
      {!lists[show].length ? <Calm>Nobody in this list.</Calm> : <ul className="rows expected">{lists[show].map((p) => <li key={p.id}>
        <span><strong>{p.name}</strong>{[p.number, p.age && `${p.age} years`, p.pastBirths ? `${p.pastBirths} before` : 'first baby'].filter(Boolean).join(', ')}{p.concerns.length > 0 && <em>{p.concerns.join('. ')}</em>}{p.missed && <em>Missed the week {p.missed} visit</em>}</span>
        <span className="how-far">{weeks(p.days)}, due {long(p.dueOn)}<Progress days={p.days} /></span>
        {p.phone ? <a className="button" href={`tel:${p.phone}`}>Call {p.phone}</a> : <span className="muted">{p.seenAt ? `Seen ${long(localDay(p.seenAt))}` : 'Not seen yet'}</span>}</li>)}</ul>}
      {data.births.length > 0 && <><h2 className="next">Born in the last 30 days</h2><ul className="rows">{data.births.map((b) => <li key={b.id}><span><strong>{b.baby}</strong>{WAY[b.way]}, {long(localDay(b.bornAt))}</span><span>{b.weight ? `${(b.weight / 1000).toFixed(2)} kg` : ''}</span></li>)}</ul></>}
      <p className="muted">Open a mother’s file on the day she comes to record a visit or a birth.</p></div>
  )
}
