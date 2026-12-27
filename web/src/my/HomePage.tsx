import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { comma, place, t } from '../../../mobile/src/lib/language.ts'
import { Icon, lineStyle, useHospital, type IconName } from '../ui.tsx'
import { canJoin, clinics, DoctorCard, useDoctors } from './Doctors.tsx'
import { DosesToday } from './Doses.tsx'
import { ForYou, Snapshot } from './Overview.tsx'
import { arrivalWords, Ask, directions, headline, Page, Panel, Route, TestValues, waitWords, Wrong } from './parts.tsx'
import { useMine, useSession, useWork, type Health, type Repeat, type Stay, type Step, type Visit } from './session.tsx'

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning, {name}' : h < 17 ? 'Good afternoon, {name}' : 'Good evening, {name}' }

const QUICK: [string, IconName, string, string][] = [['/my/record/results', 'flask', 'Test results', '#b0246a'], ['/my/record/medicines', 'pill', 'Ask for a medicine again', '#1c7a45'], ['/my/bills', 'receipt', 'Bills', '#8a5310'], ['/my/ask', 'chat', 'Ask the hospital', '#1d5fc4'], ['/my/card', 'badge', 'Your hospital card', '#0a6b54'], ['/my/record/readings', 'pulse', 'Add a reading', '#5a4bb0']]

export function HomePage() {
  const { visit, person, demo, guest, error } = useSession()
  const health = useMine<Health>('/my/health').data, doctors = useDoctors()
  const active = visit?.active
  const finished = !active && visit?.steps.some((s) => s.status === 'done')
  // Guests are named "Guest 1234", which is no way to greet anyone.
  const hello = guest && person.startsWith('Guest') ? t(greeting().replace(', {name}', '')) : t(greeting(), { name: person.split(' ')[0] })
  return (
    <Page title={hello} about={active ? t('Your visit today, live.') : finished ? t('Today’s visit is finished') : t('Take a token now, or book a time that suits you.')}
      band={active ? <Token step={active} /> : <Start {...doctors} />}>
      <ul className="my-quick">{QUICK.map(([to, icon, name, color]) => <li key={to} style={lineStyle(color)}><Link to={to}><i><Icon name={icon} size={24} /></i>{t(name)}</Link></li>)}</ul>
      <Wrong>{error}</Wrong>
      {demo && !active && !finished && <p className="my-demo"><Icon name="play" size={18} /><span>{t('Try it: join a queue below and watch it move. Sample staff will call you in.')}</span></p>}
      {visit && (active || finished) && <Panel title={t('The visit')} more={active && <ShareLink code={visit.code} />}><Route visit={visit} />{visit.steps.filter((s) => s.advice).map((s) => <blockquote key={s.id} style={lineStyle(s.color)}><strong>{t('Advice from {name}', { name: s.queue })}</strong><p dir="auto">{s.advice}</p></blockquote>)}
        {finished && <Rate visit={visit} />}</Panel>}
      {visit !== undefined && !active && <Shortest {...doctors} />}
      <div className="my-home">
        <div>
          <StayPanel />
          {health && <Today health={health} />}
          <DosesToday />
          {health && <ForYou health={health} />}
          {health && <Medicines health={health} />}
        </div>
        <aside>
          <People />
        </aside>
      </div>
      {health && <Snapshot health={health} />}
      <HospitalPanel />
    </Page>
  )
}

type Live = ReturnType<typeof useDoctors>
/** The first thing to do when no visit is running: say what you need, beside the hospital as it is this minute. */
function Start({ departments, branch }: Live) {
  const go = useNavigate(), [q, setQ] = useState('')
  const all = clinics(departments, branch?.id), open = all?.filter(canJoin).sort((a, b) => a.q.wait.high - b.q.wait.high), kinds = [...new Set(all?.map((x) => x.q.detail).filter(Boolean))].slice(0, 5)
  const find = (words: string) => go(`/my/doctors${words ? `?q=${encodeURIComponent(words)}` : ''}`)
  return <div className="my-start">
    <form role="search" onSubmit={(e) => { e.preventDefault(); find(q.trim()) }}>
      <label htmlFor="need">{t('Who do you need to see?')}</label>
      <div className="my-search"><Icon name="search" size={22} /><input id="need" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('A doctor’s name or a clinic')} /><button className="primary">{t('Find a doctor')}</button></div>
      {kinds.length > 0 && <div className="my-kinds">{kinds.map((k) => <button type="button" key={k} onClick={() => find(k)}>{t(k)}</button>)}</div>}
      <p><Link to="/my/which">{t('Not sure? Find out which doctor you need')}</Link></p>
    </form>
    <section className="my-now" aria-label={t('The hospital now')}><h2><i />{t('The hospital now')}</h2>
      {!open ? <div className="skeleton" /> : !open.length ? <p>{t('Nobody is taking tokens at the moment. You can still book a time.')}</p> : <ul>{open.slice(0, 3).map(({ d, q }) => <li key={q.id} style={lineStyle(d.color)}><span>{t(q.name)}</span><b>{waitWords(q.wait)}</b></li>)}</ul>}
      {!!open?.length && <p>{t('{n} waiting in all, {m} lines open', { n: open.reduce((n, x) => n + x.q.waiting, 0), m: open.length })}</p>}</section>
  </div>
}

/** Everyone this account looks after, one press away. */
function People() {
  const { people, member, select } = useSession()
  return <Panel title={t('Family')} more={<Link to="/my/family">{t(people.length > 1 ? 'Change' : 'Add someone')}</Link>}>
    {people.length < 2 ? <p>{t('Add a child or a parent, and join queues for them too.')}</p>
      : <ul className="my-faces">{people.map((p) => <li key={p.id ?? 'me'}><button aria-pressed={p.id === member} onClick={() => p.id !== member && select(p.id)}><span className="my-face" aria-hidden="true">{p.name.trim()[0]}</span><b>{p.id === null ? t('Me') : p.name}</b>{p.token && <small dir="ltr">{p.token}</small>}</button></li>)}</ul>}</Panel>
}

function Token({ step }: { step: Step }) {
  const { call, refresh } = useSession()
  const [leaving, setLeaving] = useState(false)
  const { busy, error, run } = useWork()
  const [title, detail] = headline(step)
  useEffect(() => { document.title = `${step.token}: ${title}` }, [step.token, title])
  const doctor = step.status === 'waiting' && arrivalWords(step.arrival)
  return (
    <section className={`my-token ${step.status}`} style={lineStyle(step.color)}>
      <p className="my-token-place">{place(step.department, step.location)}<br /><b>{t(step.queue)}</b></p>
      <strong className="my-token-number" dir="ltr">{step.token}</strong>
      <div aria-live="polite"><h2>{title}</h2><p>{detail}</p>{doctor && <p>{doctor}</p>}</div>
      {step.status === 'waiting' && !step.checkedIn && <p className="my-token-note">{t('When you arrive, scan the poster or tell reception. You won’t be called before you check in.')}</p>}
      <div className="acts">
        {step.byVideo && (step.status === 'called' || step.status === 'serving') && <Link className="button primary" to="/my/video">{t('Open the video visit')}</Link>}
        {step.status === 'waiting' && !step.checkedIn && <a className="button" href="/app/scan"><Icon name="screen" size={18} />{t('Scan to check in')}</a>}
        {(step.status === 'waiting' || step.status === 'skipped') && <button className="ghost" onClick={() => setLeaving(true)}>{t('Leave the queue')}</button>}
      </div>
      {leaving && <Ask title={t('Leave the queue? You’ll lose token {token}.', { token: step.token })} yes={t('Leave the queue')} no={t('Keep my place')} busy={busy} error={error} onClose={() => setLeaving(false)}
        onYes={() => run(async () => { await call('/my/leave', { ticketId: step.id }); await refresh() })} />}
    </section>
  )
}

function ShareLink({ code }: { code: string }) {
  const [note, setNote] = useState('')
  const link = `${location.origin}/track/${code}`
  async function share() {
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: t('Follow my hospital visit'), url: link })
      else { await navigator.clipboard.writeText(link); setNote(t('Link copied. It works until midnight and never shows your name.')) }
    } catch (e) { if ((e as Error).name !== 'AbortError') setNote(t('Couldn’t share it. The link is {link}', { link })) }
  }
  return <span className="my-share"><span role="status">{note}</span><button onClick={share}>{t('Share with family')}</button></span>
}

const WORDS = ['Very bad', 'Bad', 'Fine', 'Good', 'Very good']
function Rate({ visit }: { visit: Visit }) {
  const { call, setVisit } = useSession()
  const { busy, error, run } = useWork()
  return <fieldset className="rate"><legend>{t('How was your visit?')}</legend>
    <div>{WORDS.map((word, i) => <button key={word} disabled={busy} aria-pressed={visit.rating === i + 1} onClick={() => run(async () => setVisit(await call<Visit>(`/track/${visit.code}/feedback`, { rating: i + 1 })))}><b>{i + 1}</b>{t(word)}</button>)}</div>
    <p role="status">{visit.rating ? t('Thank you. The hospital sees your score without your name.') : ''}</p><Wrong>{error}</Wrong></fieldset>
}

function StayPanel() {
  const stay = useMine<Stay | null>('/my/stay').data
  if (!stay) return null
  return <Panel title={stay.status === 'waiting' ? t('Waiting for a bed') : t('You’re staying in hospital')} className="lined"><p className="my-big">{place(stay.ward, stay.location)}{stay.bed && `${comma()}${t(stay.bed)}`}</p>
    <p>{stay.status === 'waiting' ? t('A nurse will take you there when it’s ready.') : t('Visitors can come from {a} to {b}, up to {n} at a time. They get a pass at reception.', { a: stay.visitFrom, b: stay.visitTo, n: stay.visitors })}</p></Panel>
}

/** What today's doctor prescribed and ordered. */
function Today({ health }: { health: Health }) {
  const medicines = health.prescriptions.filter((p) => p.today), orders = health.orders.filter((o) => o.today)
  if (!medicines.length && !orders.length) return null
  return <Panel title={t('From today’s doctor')}><div className="my-two">
    {orders.length > 0 && <div><h3>{t('Your tests')}</h3>{orders.map((o) => <div key={o.id} className="my-test"><strong>{t(o.name)}</strong><TestValues order={o} /></div>)}</div>}
    {medicines.length > 0 && <div><h3>{t('Your medicines')}</h3><ul className="my-list">{medicines.map((m) => <li key={m.id}><div><strong dir="ltr">{m.medicine}</strong><span dir="auto">{directions(m)}</span>{m.note && <span dir="auto">{m.note}</span>}</div><em>{m.status === 'ordered' ? t('Collect it at the pharmacy') : t(m.status === 'given' ? 'Collected' : 'Not given')}</em></li>)}</ul></div>}
  </div></Panel>
}

/** The quickest clinics to be seen in right now. */
function Shortest({ departments, error, branch }: Live) {
  const open = clinics(departments, branch?.id)?.filter(canJoin).sort((a, b) => a.q.wait.high - b.q.wait.high)
  return <section className="my-part"><header><h2>{t('Shortest waits now')}</h2><Link to="/my/doctors">{t('See every doctor')}</Link></header><Wrong>{error}</Wrong>
    {!departments && !error && <div className="skeleton" />}
    {open?.length === 0 && <p>{t('Nobody is taking tokens at the moment. You can still book a time.')}</p>}
    <ul className="my-doctors">{open?.slice(0, 3).map(({ d, q }) => <DoctorCard key={q.id} department={d} queue={q} />)}</ul></section>
}

function Medicines({ health }: { health: Health }) {
  const { call, setVisit } = useSession()
  const { data } = useMine<Repeat[]>('/my/repeats')
  const { busy, error, run } = useWork(), go = useNavigate()
  const ready = data?.filter((r) => r.status === 'approved') ?? [], asked = data?.filter((r) => r.status === 'asked') ?? []
  const last = health.prescriptions.filter((p) => !p.today && p.status === 'given'), names = [...new Set(last.map((p) => p.medicine))].slice(0, 3)
  if (!data || (!ready.length && !asked.length && !names.length)) return null
  return <Panel title={t('Your medicines')} more={<Link to="/my/record/medicines">{t('See all')}</Link>}>
    {ready.map((r) => <div key={r.id} className="my-ready"><p><strong dir="ltr">{r.medicine}</strong> {t('is approved')}</p><button className="primary" disabled={busy} onClick={() => run(async () => { setVisit(await call<Visit>(`/my/repeats/${r.id}/collect`, {})); go('/my') })}>{t('Get a pharmacy token')}</button></div>)}
    {asked.map((r) => <p key={r.id}><strong dir="ltr">{r.medicine}</strong><br /><span className="muted">{t('Waiting for the doctor’s answer')}</span></p>)}
    {!ready.length && !asked.length && <><p dir="ltr">{names.join(', ')}</p><p><Link to="/my/record/medicines">{t('Running low? Ask for more')}</Link></p></>}<Wrong>{error}</Wrong></Panel>
}

function HospitalPanel() {
  const h = useHospital()
  if (!h) return null
  const phone = (label: string, n: string) => n ? <a href={`tel:${n.replace(/[^\d+]/g, '')}`}><Icon name="phone" size={18} /><span>{label}</span><b dir="ltr">{n}</b></a> : null
  return <Panel title={t(h.name)}><div className="my-hospital"><div>{h.notices.map((n) => <p key={n.id} className={`my-notice ${n.level}`}><Icon name="megaphone" size={18} />{t(n.text)}</p>)}</div><div><p className="muted">{t(h.address)}</p><div className="my-phones">{phone(t('Phone'), h.phone)}{phone(t('Ambulance'), h.emergency)}</div></div></div></Panel>
}
