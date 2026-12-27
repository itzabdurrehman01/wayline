// X-ray and scans, and letters to other hospitals: ordering, the imaging room, the viewer and the letter itself.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { api, dayName, getToken, useLive, WARDS, type PatientFile, type TestInfo } from './api.ts'
import { Icon, useDemo, type Hospital } from './ui.tsx'
import { Dialog, useSend } from './Wards.tsx'

type Scan = { id: number; ticketId: number | null; stayId: number | null; scan: string; name: string; at: string; question: string; urgent: boolean; riskReason: string | null; status: 'ordered' | 'done'; findings: string; conclusion: string; attention: boolean; doneAt: string | null; corrected: boolean; doctor: string | null; reportedBy: string | null; images: number[]; sample: boolean }
type Scans = { pregnant: boolean; imaging: boolean; samples: boolean; scans: Scan[] }
const long = (at: string) => dayName(new Date(at).toLocaleDateString('en-CA'), { day: 'numeric', month: 'short', year: 'numeric' })
const formOf = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string> }

/** Pictures need the reader's login, so they are fetched, then shown from memory and let go. */
function usePicture(path: string, token: string | null) {
  const [url, setUrl] = useState<string | null>(null), [failed, setFailed] = useState(false)
  useEffect(() => {
    let mine: string | null = null, gone = false
    fetch(`/api${path}`, { headers: { authorization: `Bearer ${token}` } }).then(async (r) => { if (!r.ok) throw new Error(); const b = await r.blob(); if (!gone) setUrl(mine = URL.createObjectURL(b)) }).catch(() => { if (!gone) setFailed(true) })
    return () => { gone = true; if (mine) URL.revokeObjectURL(mine) }
  }, [path, token])
  return { url, failed }
}
type Words = { open: string; close: string; light: string; size: string; swap: string; sample: string; failed: string }
const ENGLISH: Words = { open: 'Open', close: 'Close', light: 'Brightness', size: 'Size', swap: 'Swap black and white', sample: 'Sample drawing', failed: 'The picture didn’t load. Reload the page.' }
function Viewer({ url, name, words, onClose }: { url: string; name: string; words: Words; onClose: () => void }) {
  const [light, setLight] = useState(100), [size, setSize] = useState(100), [swap, setSwap] = useState(false)
  return <dialog className="viewer" ref={(d) => { if (d && !d.open) d.showModal() }} onClose={onClose} aria-label={name}>
    <header><strong>{name}</strong><button type="button" onClick={onClose}>{words.close}</button></header>
    <div className="film" tabIndex={0} role="group" aria-label={name}><img src={url} alt={name} style={{ width: `${size}%`, filter: `brightness(${light}%)${swap ? ' invert(1)' : ''}` }} /></div>
    <div className="film-tools"><label>{words.size}<input type="range" min={50} max={300} step={10} value={size} onChange={(e) => setSize(Number(e.target.value))} /></label><label>{words.light}<input type="range" min={50} max={250} step={5} value={light} onChange={(e) => setLight(Number(e.target.value))} /></label><button type="button" aria-pressed={swap} onClick={() => setSwap(!swap)}>{words.swap}</button></div>
  </dialog>
}
export function Picture({ path, name, sample, token = getToken(), words = ENGLISH, children }: { path: string; name: string; sample: boolean; token?: string | null; words?: Words; children?: ReactNode }) {
  const { url, failed } = usePicture(path, token), [open, setOpen] = useState(false)
  if (failed) return <p className="error">{words.failed}</p>
  return <figure className="scan-picture"><button type="button" disabled={!url} onClick={() => setOpen(true)} aria-label={`${words.open}: ${name}`}>{url && <img src={url} alt="" />}</button><figcaption>{sample && words.sample}{children}</figcaption>{open && url && <Viewer url={url} name={name} words={words} onClose={() => setOpen(false)} />}</figure>
}
const Pictures = ({ s, remove }: { s: Scan; remove?: (image: number) => void }) => s.images.length ? <div className="scan-pictures">{s.images.map((i, n) => <Picture key={i} path={`/care/scans/${s.id}/images/${i}`} name={`${s.name}, picture ${n + 1}`} sample={s.sample}>{remove && <button type="button" className="plain" onClick={() => remove(i)} aria-label={`Remove picture ${n + 1}`}>Remove</button>}</Picture>)}</div> : null

/** A file's scans. Doctors order and read them; the imaging room takes and reports them. */
export function ScansPart({ fileId, watch, ticketId, stayId }: { fileId: number; watch: number[]; ticketId?: number | null; stayId?: number }) {
  const { data, reload } = useLive<Scans>(`/care/files/${fileId}/scans`, watch), { problem, send } = useSend(reload)
  if (!data) return null
  const here = data.scans.filter((s) => s.status === 'ordered'), past = data.scans.filter((s) => s.status === 'done')
  const place = stayId ? `/care/stays/${stayId}/scans` : ticketId ? `/care/tickets/${ticketId}/scans` : null
  return <>
    {problem && <p className="error" role="alert">{problem}</p>}
    {data.imaging && here.map((s) => <section key={s.id} className="work"><h3>{s.name}</h3>{s.urgent && <p><span className="flag">Urgent</span></p>}<p><strong>The doctor asks:</strong> {s.question}</p>
      {s.riskReason && <p className="warning"><strong>Pregnant.</strong> Ordered because: {s.riskReason}</p>}{data.pregnant && !s.riskReason && <p className="notice-line">This patient is pregnant.</p>}
      <Pictures s={s} remove={(i) => void send(`/care/scans/${s.id}/images/${i}`, undefined, 'DELETE')} /><AddPicture s={s} samples={data.samples} onAdded={reload} send={send} /><Report s={s} send={send} /></section>)}
    {data.imaging && !here.length && <p>No scans are waiting for this patient.</p>}
    {place && !data.imaging && <><h3>X-ray and scans</h3>
      {here.length > 0 && <ul className="items">{here.map((s) => <li key={s.id}><span><strong>{s.name}</strong>{s.question}{s.urgent && <em>Urgent</em>}</span>{s.images.length === 0 && <button className="plain" aria-label={`Take back ${s.name}`} onClick={() => send(`/care/scans/${s.id}/cancel`, {})}>Take back</button>}</li>)}</ul>}
      <OrderScan path={place} send={send} /></>}
    {past.length > 0 && <section><h3>Scan reports</h3><ul className="scan-reports">{past.map((s) => <li key={s.id} className={s.attention ? 'attention' : ''}><p><strong>{s.name}</strong><small>{long(s.doneAt!)}, {s.reportedBy}{s.corrected && '. Corrected'}</small></p><p><b>{s.conclusion}</b></p>
      <details><summary>Findings{s.images.length > 0 && ` and ${s.images.length === 1 ? 'picture' : `${s.images.length} pictures`}`}</summary><p className="muted">Asked: {s.question}</p><p className="written">{s.findings}</p><Pictures s={s} />{data.imaging && <details><summary>Correct this report</summary><Report s={s} send={send} /></details>}</details></li>)}</ul></section>}
  </>
}
type Send = (path: string, body?: unknown, method?: string) => Promise<any>
function OrderScan({ path, send }: { path: string; send: Send }) {
  const [scans, setScans] = useState<{ key: string; name: string; rays: boolean }[]>([]), [warning, setWarning] = useState('')
  useEffect(() => { api<typeof scans>('/care/scans').then(setScans).catch(() => {}) }, [])
  return <details><summary>Order a scan</summary><form className="row-form" onSubmit={async (e) => {
    const form = e.currentTarget, f = formOf(e), r = await send(path, { scan: f.scan, question: f.question, urgent: f.urgent === 'on', riskReason: f.riskReason ?? '' })
    if (r?.saved) { form.reset(); setWarning('') } else if (r) setWarning(r.warning)
  }}>
    <label>Scan<select name="scan" onChange={() => setWarning('')}>{scans.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}</select></label>
    <label className="grow">What do you want to know?<input name="question" required minLength={3} maxLength={400} placeholder="Fell yesterday. Is it broken?" autoComplete="off" /></label>
    <label className="check"><input type="checkbox" name="urgent" />Urgent</label>
    {warning && <div className="warning" role="alert"><strong>{warning}</strong><label>Reason to order it anyway<input name="riskReason" required minLength={3} maxLength={200} autoFocus autoComplete="off" /></label></div>}
    <button>{warning ? 'Order anyway' : 'Order scan'}</button></form></details>
}
function AddPicture({ s, samples, onAdded, send }: { s: Scan; samples: boolean; onAdded: () => Promise<void>; send: Send }) {
  const [state, setState] = useState<{ busy: boolean; error: string }>({ busy: false, error: '' })
  if (samples) return <p className="row"><button type="button" disabled={s.images.length > 0} onClick={() => send(`/care/scans/${s.id}/sample`, {})}>Add the sample picture</button><span className="muted">The public demo takes no real pictures.</span></p>
  const upload = async (files: FileList) => {
    setState({ busy: true, error: '' })
    let error = ''
    for (const file of files) {
      if (file.size > 5 * 1024 * 1024) { error = `${file.name} is larger than 5 MB.`; continue }
      const r = await fetch(`/api/care/scans/${s.id}/images`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${getToken()}` }, body: file }).catch(() => null)
      if (!r?.ok) error = (await r?.json().catch(() => null))?.error ?? 'Can’t reach the hospital server. Check the connection.'
    }
    await onAdded(); setState({ busy: false, error })
  }
  return <><label>Add pictures (JPEG, PNG or WebP, up to 5 MB each)<input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={state.busy} onChange={(e) => { const input = e.currentTarget; if (input.files?.length) void upload(input.files).then(() => { input.value = '' }) }} /></label>{state.busy && <p role="status">Sending…</p>}{state.error && <p className="error" role="alert">{state.error}</p>}</>
}
const Report = ({ s, send }: { s: Scan; send: Send }) => <form className="scan-form" onSubmit={(e) => { const f = formOf(e); void send(`/care/scans/${s.id}/report`, { findings: f.findings, conclusion: f.conclusion, attention: f.attention === 'on', correct: s.status === 'done' }) }}>
  <label>What the pictures show<textarea name="findings" rows={4} required minLength={3} maxLength={4000} defaultValue={s.findings} /></label>
  <label>Conclusion<input name="conclusion" required minLength={3} maxLength={500} defaultValue={s.conclusion} autoComplete="off" /></label>
  <label className="check"><input type="checkbox" name="attention" defaultChecked={s.attention} />The doctor should read this first</label>
  <button className="primary">{s.status === 'done' ? 'Save the correction' : 'Send the report'}</button></form>

/** Tests a doctor orders for someone in bed. The laboratory comes to the ward for the sample. */
export function WardTests({ fileId, stayId, mine }: { fileId: number; stayId: number; mine: boolean }) {
  const { data, reload } = useLive<PatientFile>(`/care/files/${fileId}`, [WARDS]), { problem, send } = useSend(reload)
  const [tests, setTests] = useState<TestInfo[]>([])
  useEffect(() => { if (mine) api<TestInfo[]>('/care/tests').then(setTests).catch(() => {}) }, [mine])
  if (!data?.orders) return null
  const orders = data.orders.filter((o) => o.stayId === stayId)
  return <section><h2>Tests and scans</h2>{problem && <p className="error" role="alert">{problem}</p>}
    {orders.length ? <ul className="items">{orders.map((o) => <li key={o.id}><span><strong>{o.name}</strong>{o.results ? o.results.map((r) => `${r.name} ${r.value} ${r.unit}`.trim()).join(', ') : 'Waiting for the laboratory'}{o.results?.some((r) => r.outside) && <em>Outside the usual</em>}</span>{mine && o.status === 'ordered' && <button className="plain" aria-label={`Take back ${o.name}`} onClick={() => send(`/care/tests/${o.id}`, undefined, 'DELETE')}>Take back</button>}</li>)}</ul> : <p>No tests ordered during this stay.</p>}
    {mine && <details><summary>Order tests</summary><div className="tests">{tests.map((t) => { const waiting = orders.some((o) => o.test === t.key && o.status === 'ordered'); return <button key={t.key} type="button" disabled={waiting} onClick={() => send(`/care/stays/${stayId}/tests`, { tests: [t.key] })}>{t.name}</button> })}</div></details>}
    <ScansPart fileId={fileId} watch={[WARDS]} stayId={mine ? stayId : undefined} /></section>
}

// ---- Letters to other hospitals ----
export type Referral = { id: number; at: string; hospital: string; department: string; urgency: 'now' | 'week' | 'routine'; reason: string; openedAt: string | null; openUntil: string; reply: string | null; repliedBy: string | null; repliedAt: string | null; stopped: boolean; expired: boolean; doctor: string }
const WHEN = { now: 'Today', week: 'Within a week', routine: 'Next free appointment' }
export function Referrals({ fileId, watch, canWrite }: { fileId: number; watch: number[]; canWrite: boolean }) {
  const { data, reload } = useLive<{ list: Referral[]; hospitals: string[] }>(`/care/files/${fileId}/referrals`, watch), { problem, send } = useSend(reload)
  const [writing, setWriting] = useState(false), [link, setLink] = useState<string | null>(null)
  if (!data || (!data.list.length && !canWrite)) return null
  const fresh = async (id: number) => { const r = await send(`/care/referrals/${id}/link`, {}); if (r?.link) setLink(r.link) }
  return <section><h3>Letters to other hospitals</h3>{problem && <p className="error" role="alert">{problem}</p>}
    {link && <ShareLink link={link} />}
    {data.list.length > 0 && <ul className="scan-reports">{data.list.map((r) => <li key={r.id}><p><strong>{r.hospital}</strong><small>{r.department}. {long(r.at)}, {r.doctor}</small></p><p>{r.reason}</p>
      {r.reply ? <blockquote><b>{r.repliedBy} replied, {long(r.repliedAt!)}</b><p className="written">{r.reply}</p></blockquote> : <p className="muted">{r.stopped ? 'The link was stopped.' : r.expired ? 'The link has expired.' : r.openedAt ? `Opened ${long(r.openedAt)}. No reply yet.` : 'Not opened yet.'}</p>}
      <p className="row"><Link className="button" to={`/letter/${r.id}`}>Open the letter</Link>{canWrite && <button onClick={() => void fresh(r.id)}>Make a new link</button>}{canWrite && !r.stopped && !r.expired && <button className="plain" onClick={() => send(`/care/referrals/${r.id}/stop`, {})}>Stop the link</button>}</p></li>)}</ul>}
    {canWrite && <button onClick={() => { setLink(null); setWriting(true) }}>Refer to another hospital</button>}
    {writing && <Dialog title="Refer to another hospital" action="Write the letter" onClose={() => setWriting(false)} onSend={async (f) => { try { const r = await api<{ link: string }>(`/care/files/${fileId}/referrals`, f); setLink(r.link); void reload(); return null } catch (e) { return (e as Error).message } }}>
      <p>The letter adds the patient’s details, allergies, medicines, recent results and scan reports from this file.</p>
      <label>Hospital<input name="hospital" required minLength={2} maxLength={120} list="hospitals" autoComplete="off" autoFocus /></label><datalist id="hospitals">{data.hospitals.map((h) => <option key={h} value={h} />)}</datalist>
      <label>Department or doctor<input name="department" required minLength={2} maxLength={120} placeholder="Heart surgery" autoComplete="off" /></label>
      <label>How soon<select name="urgency" defaultValue="week">{Object.entries(WHEN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label>Why you’re sending them<textarea name="reason" rows={4} required minLength={5} maxLength={1500} /></label></Dialog>}</section>
}
export function ShareLink({ link, words = { about: 'Send this link to the other hospital. Anyone who has it can read the letter for 30 days. For safety, it’s shown only now.', copy: 'Copy the link', copied: 'Copied' } }: { link: string; words?: { about: string; copy: string; copied: string } }) {
  const [copied, setCopied] = useState(false)
  return <div className="share-link" role="status"><p>{words.about}</p><p className="row"><input readOnly dir="ltr" value={link} aria-label={words.copy} onFocus={(e) => e.currentTarget.select()} /><button type="button" className="primary" onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true), () => {})}>{copied ? words.copied : words.copy}</button></p></div>
}

export type Letter = { at: string; hospital: string; department: string; urgency: keyof typeof WHEN; reason: string; doctor: string; openUntil: string; reply: string | null; repliedBy: string | null; repliedAt: string | null; from: Hospital
  patient: { name: string; number: string; born: string | null; sex: string | null; bloodGroup: string | null; phone: string | null }; notes: { kind: string; name: string; detail: string }[]
  medicines: { medicine: string; dose: string; howOften: string }[]; tests: { test: string; day: string; note: string; results: { name: string; value: string; unit: string; usual: string; outside: boolean }[] }[]; scans: { scan: string; day: string; conclusion: string }[]
  visits: { day: string; complaint: string; diagnosis: string }[]; vitals: Record<'temperature' | 'systolic' | 'diastolic' | 'pulse' | 'oxygen' | 'weight', number | null> | null }
const day = (d: string) => long(`${d.slice(0, 10)}T12:00:00`)
/** Written in English, as letters between doctors here are. */
export function LetterPaper({ l }: { l: Letter }) {
  const p = l.patient, v = l.vitals, allergies = l.notes.filter((n) => n.kind === 'allergy'), conditions = l.notes.filter((n) => n.kind === 'condition'), taking = l.notes.filter((n) => n.kind === 'medicine')
  const line = (n: { name: string; detail: string }) => n.detail ? `${n.name} (${n.detail.toLowerCase()})` : n.name
  return <article className="summary letter" dir="ltr" lang="en">
    <header><h1>{l.from.name}</h1><p>{[l.from.address, l.from.phone].filter(Boolean).join(', ')}</p></header>
    <p>{long(l.at)}</p><p>To <strong>{l.department}</strong>, {l.hospital}<br />Please see: <strong>{WHEN[l.urgency].toLowerCase()}</strong></p>
    <p><strong>{p.name}</strong>, {p.number}<br />{[p.born && `Born ${day(p.born)}`, p.sex, p.bloodGroup && `blood group ${p.bloodGroup}`, p.phone].filter(Boolean).join(', ')}</p>
    <p className={allergies.length ? 'warning' : ''}><strong>{allergies.length ? `Allergic to ${allergies.map(line).join(', ')}.` : 'No allergies recorded.'}</strong></p>
    <div><h2>Why we’re sending them</h2><p className="written">{l.reason}</p></div>
    {conditions.length > 0 && <div><h2>Long-term conditions</h2><p>{conditions.map(line).join(', ')}</p></div>}
    {(l.medicines.length > 0 || taking.length > 0) && <div><h2>Medicines</h2><ul>{l.medicines.map((m) => <li key={m.medicine}>{m.medicine}, {m.dose}, {m.howOften.toLowerCase()}</li>)}{taking.map((m) => <li key={m.name}>{line(m)}</li>)}</ul></div>}
    {v && <div><h2>Last readings</h2><p>{[v.systolic && `blood pressure ${v.systolic}/${v.diastolic}`, v.pulse && `pulse ${v.pulse}`, v.temperature && `${v.temperature} °C`, v.oxygen && `oxygen ${v.oxygen}%`, v.weight && `${v.weight} kg`].filter(Boolean).join(', ')}</p></div>}
    {l.visits.length > 0 && <div><h2>Recent visits</h2><ul>{l.visits.map((x, i) => <li key={i}>{day(x.day)}: {x.diagnosis}{x.complaint && ` (${x.complaint.toLowerCase()})`}</li>)}</ul></div>}
    {l.scans.length > 0 && <div><h2>Scans</h2><ul>{l.scans.map((x, i) => <li key={i}>{day(x.day)}, {x.scan}: {x.conclusion}</li>)}</ul></div>}
    {l.tests.length > 0 && <div><h2>Test results</h2><ul>{l.tests.map((x, i) => <li key={i}>{day(x.day)}, {x.test}: {x.results?.map((r) => `${r.name} ${r.value} ${r.unit}`.trim() + (r.outside ? ` (outside usual ${r.usual})` : '')).join(', ')}</li>)}</ul></div>}
    <p className="sign-here">{l.doctor}</p>
    {l.reply && <div><h2>Reply from {l.repliedBy}, {long(l.repliedAt!)}</h2><p className="written">{l.reply}</p></div>}
  </article>
}
export function StaffLetter() {
  const { id } = useParams(), [l, setLetter] = useState<Letter | null>(null), [error, setError] = useState('')
  useEffect(() => { api<Letter>(`/care/referrals/${id}`).then(setLetter).catch((e) => setError(e.message)) }, [id])
  return l ? <><div className="no-print actions"><button className="primary" onClick={() => print()}>Print letter</button></div><LetterPaper l={l} /></> : <p>{error || 'Loading…'}</p>
}
/** Opened by the other hospital from the link, without an account. */
export function PublicLetter() {
  const { code } = useParams(), demo = useDemo(), [l, setLetter] = useState<Letter | null>(null), [error, setError] = useState(''), [wrong, setWrong] = useState('')
  const load = () => api<Letter>(`/referral/${code}`).then(setLetter).catch((e) => setError(e.message))
  useEffect(() => { document.title = 'Letter from a hospital'; void load() }, [code])
  if (!l) return <main className="center letter-page">{error ? <div className="calm-state"><Icon name="shield" size={28} /><p><strong>This letter can’t be opened.</strong>{error}</p></div> : <p>Opening the letter…</p>}</main>
  return <main className="letter-page"><div className="no-print letter-top"><p>This letter is private. Only the hospital it was sent to should read it. The link works until {long(l.openUntil)}.</p><button className="primary" onClick={() => print()}>Print letter</button></div>
    {demo && <p className="demo-note no-print">This is a public demo. The patient and hospital are invented.</p>}<LetterPaper l={l} />
    {!l.reply && <form className="no-print scan-form reply" onSubmit={(e) => { const f = formOf(e); setWrong(''); api(`/referral/${code}/reply`, f).then(load).catch((x) => setWrong(x.message)) }}><h2>Reply to {l.doctor}</h2><p>One reply can be sent. The patient can read it too.</p>
      <label>Your name and job<input name="name" required minLength={2} maxLength={100} autoComplete="name" /></label><label>Reply<textarea name="reply" rows={4} required minLength={3} maxLength={1500} placeholder="Seen today. Operation planned for next week." /></label>{wrong && <p className="error" role="alert">{wrong}</p>}<button className="primary">Send reply</button></form>}</main>
}
