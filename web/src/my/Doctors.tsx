import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { dayName, place, t } from '../../../mobile/src/lib/language.ts'
import type { Department } from '../api.ts'
import { Icon, lineStyle, useBranch, useHospital } from '../ui.tsx'
import { arrivalWords, Ask, Choice, Empty, For, Loading, Page, Panel, waitWords, Wrong } from './parts.tsx'
import { ltr, useMine, useSession, useWork, type Appointment, type Visit } from './session.tsx'

type Queue = Department['queues'][number]
/** Every clinic with its live line, asked again every 15 seconds. */
export function useDoctors() {
  const { call, tick } = useSession()
  const [departments, setDepartments] = useState<Department[] | null>(null)
  const [error, setError] = useState('')
  const { branches, branch, choose } = useBranch()
  const load = useCallback(() => call<Department[]>('/departments').then((d) => { setDepartments(d); setError('') }).catch((e) => setError(e.message)), [call])
  useEffect(() => { void load(); const timer = setInterval(load, 15_000); return () => clearInterval(timer) }, [load, tick])
  return { departments, error, branches, branch, choose }
}
const shut = (q: Queue) => q.hours === 'off' ? t('Not working today') : q.hours === 'finished' ? t('Finished for today') : q.full ? t('Full for today') : q.status === 'paused' ? t('Paused') : q.status === 'closed' ? t('Closed') : null

const initials = (name: string) => name.replace(/^Dr\.? /, '').split(/\s+/).slice(0, 2).map((w) => w[0]).join('')
/** One doctor: who they are, how long the line is now, and both ways to be seen. */
export function DoctorCard({ department: d, queue: q }: { department: Department; queue: Queue }) {
  const { call, member, setVisit, visit } = useSession(), go = useNavigate()
  const { busy, error, run } = useWork()
  const closed = shut(q), doctor = !closed && arrivalWords(q.arrival)
  return (
    <li className={closed ? 'closed' : ''} style={lineStyle(d.color)}>
      <header><span className="my-doctor-face" aria-hidden="true">{initials(q.name)}{q.arrival?.arrived && !closed && <i />}</span><div><strong>{t(q.name)}</strong><span>{q.detail ? t(q.detail) : place(d.name, d.location)}</span>{doctor && <small>{doctor}</small>}</div></header>
      <div className="my-wait">{closed ? <b>{closed}</b> : <><b>{waitWords(q.wait)}</b><span>{q.waiting === 0 ? t('Nobody waiting') : t('{n} waiting', { n: q.waiting })}</span></>}
        {!closed && <span className="my-queue" aria-hidden="true">{Array.from({ length: Math.min(10, q.waiting) }, (_, i) => <i key={i} />)}<i className="you" /></span>}</div>
      <p className="my-slot">{q.nextSlot && <><Icon name="calendar" size={18} />{t(q.nextSlot.today ? 'Next appointment: today at {time}' : 'Next appointment: {day} at {time}', { day: dayName(q.nextSlot.day), time: q.nextSlot.time })}</>}</p>
      <div className="acts">
        <button className="primary" disabled={busy || !!closed || !!visit?.active} aria-label={`${t('Join now')}: ${t(q.name)}`} onClick={() => run(async () => { setVisit(await call<Visit>('/my/join', { queueId: q.id, memberId: member })); go('/my') })}>{t('Join now')}</button>
        {q.nextSlot && <Link className="button" to={`/my/book/${q.id}`} aria-label={`${t('Book')}: ${t(q.name)}`}>{t('Book')}</Link>}
      </div>
      <Wrong>{error}</Wrong>
    </li>
  )
}
/** The clinics a patient can join, for this branch. */
export const clinics = (all: Department[] | null, branchId?: number) => all?.filter((d) => d.selfJoin && (!branchId || d.branchId === branchId)).flatMap((d) => d.queues.map((q) => ({ d, q })))
export const canJoin = ({ q }: { q: Queue }) => !shut(q)

export function Doctors() {
  const { departments, error, branches, branch, choose } = useDoctors()
  const { visit } = useSession(), hospital = useHospital()
  const [q, setQ] = useState(useSearchParams()[0].get('q') ?? '')
  const [now, setNow] = useState(false)
  const words = q.trim().toLowerCase()
  const shown = departments?.filter((d) => d.selfJoin && (!branch || d.branchId === branch.id)).map((d) => ({ ...d, queues: d.queues.filter((x) => (!now || !shut(x)) && (!words || [d.name, x.name, x.detail].some((s) => s.toLowerCase().includes(words) || t(s).includes(q.trim())))) })).filter((d) => d.queues.length)
  const here = clinics(departments, branch?.id), open = here?.filter(canJoin), kinds = [...new Set(here?.map((x) => x.q.detail).filter(Boolean))]
  return (
    <Page title={t('Find a doctor')} about={<><For />{t('Waits are live. Join from home and come when your turn is near, or book a time.')}</>}
      facts={open?.length ? [[t('Open now'), open.length], [t('People waiting'), open.reduce((n, x) => n + x.q.waiting, 0)], [t('Shortest wait'), waitWords(open.reduce((a, b) => a.q.wait.high <= b.q.wait.high ? a : b).q.wait)]] : []}>
      {hospital?.emergency && <p className="my-urgent"><Icon name="siren" /><span>{t('Chest pain, heavy bleeding or trouble breathing? Don’t take a token. Come straight to Emergency.')}</span><a href={`tel:${hospital.emergency}`} dir="ltr">{hospital.emergency}</a></p>}
      <p><Link to="/my/which">{t('Not sure? Find out which doctor you need')}</Link></p>
      <div className="my-filters">
        <label className="my-search"><span className="sr">{t('Search doctors and clinics')}</span><Icon name="search" size={20} /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search doctors and clinics')} /></label>
        {branches.length > 1 && <div className="segments" role="group" aria-label={t('Branch')}>{branches.map((b) => <button key={b.id} aria-pressed={b.id === branch?.id} onClick={() => choose(b.id)}>{t(b.name)}</button>)}</div>}
        <label className="check"><input type="checkbox" checked={now} onChange={(e) => setNow(e.target.checked)} />{t('Only those open now')}</label>
        {kinds.length > 1 && <div className="my-kinds" role="group" aria-label={t('Kind of doctor')}>{kinds.map((k) => <button key={k} aria-pressed={q === k || q === t(k)} onClick={() => setQ(q === k || q === t(k) ? '' : t(k))}>{t(k)}</button>)}</div>}
      </div>
      {visit?.active && <p className="my-note">{t('You already have a token today, so you can only book for another day.')} <Link to="/my">{t('See your token')}</Link></p>}
      <Wrong>{error}</Wrong>{!departments && !error && <Loading />}
      {shown?.length === 0 && <Empty title={t('Nothing matches.')}><p>{t('Try another word, or show everyone.')}</p><button onClick={() => { setQ(''); setNow(false) }}>{t('Show everyone')}</button></Empty>}
      {shown?.map((d) => <section key={d.id} className="my-part"><h2>{place(d.name, d.location)}</h2><ul className="my-doctors">{d.queues.map((x) => <DoctorCard key={x.id} department={d} queue={x} />)}</ul></section>)}
    </Page>
  )
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** Two weeks as a calendar, starting on Monday. Books a time, or moves an appointment when the address names one. */
export function Book() {
  const queueId = Number(useParams().id), move = Number(useSearchParams()[0].get('move')) || null
  const { call, member, person } = useSession(), go = useNavigate()
  const { departments } = useDoctors()
  const { data: days, error, load } = useMine<{ day: string; times: string[] }[]>(`/queues/${queueId}/slots`, { person: false })
  const [picked, setPicked] = useState({ day: '', time: '' })
  const work = useWork(), [byVideo, setByVideo] = useState(false)
  const d = departments?.find((x) => x.queues.some((y) => y.id === queueId)), q = d?.queues.find((x) => x.id === queueId)
  const day = days?.find((x) => x.day === picked.day) ?? days?.[0]
  const grid = useMemo(() => {
    const start = new Date(); start.setHours(12, 0, 0, 0)
    const today = iso(start); start.setDate(start.getDate() - (start.getDay() + 6) % 7)
    return Array.from({ length: 21 }, (_, i) => { const x = new Date(start); x.setDate(start.getDate() + i); return { day: iso(x), past: iso(x) < today, today: iso(x) === today } })
  }, [])
  const last = days?.at(-1)?.day ?? ''
  const save = async () => {
    const ok = await work.run(async () => { await call(move ? `/my/appointments/${move}/move` : '/my/appointments', { queueId, day: day!.day, time: picked.time, ...(!move && { memberId: member, byVideo: byVideo && !!q?.video }) }) })
    if (ok) go('/my/appointments', { state: { saved: move ? 'moved' : 'booked' } }); else { setPicked({ day: day?.day ?? '', time: '' }); void load() } // someone else may have taken it
  }
  const parts = ([['Morning', '00', '12'], ['Afternoon', '12', '17'], ['Evening', '17', '24']] as const).map(([name, from, to]) => ({ name, times: day?.times.filter((x) => x >= from && x < to) ?? [] })).filter((x) => x.times.length)
  return (
    <Page title={q ? t(q.name) : t('Book a time')} about={d && place(d.name, d.location)} actions={<Link className="button" to={move ? '/my/appointments' : '/my/doctors'}>{t('Go back')}</Link>}>
      <Wrong>{error}</Wrong>{!days && !error && <Loading />}
      {days && !day && <Empty title={t('There are no free times in the next two weeks. You can still join the queue on the day.')}><Link className="button" to="/my/doctors">{t('See every doctor')}</Link></Empty>}
      {days && day && <div className="my-home my-book">
        <div>
          <Panel title={t('Day')}><div className="my-calendar" role="group" aria-label={t('Day')}>
            {grid.slice(0, 7).map((x) => <span key={x.day} aria-hidden="true">{dayName(x.day).split(' ')[0]}</span>)}
            {grid.filter((x, i) => i < 14 || x.day <= last || grid[i - i % 7].day <= last).map((x) => { const free = days.find((y) => y.day === x.day)?.times.length ?? 0
              return <button key={x.day} disabled={!free} aria-pressed={x.day === day.day} aria-label={`${dayName(x.day)}: ${free ? t('{n} free', { n: free }) : t('No free times')}`} onClick={() => setPicked({ day: x.day, time: '' })}><b>{Number(x.day.slice(8))}</b><small>{free ? t('{n} free', { n: free }) : x.past ? '' : t('None')}</small></button> })}
          </div></Panel>
          <Panel title={`${t('Time')}, ${dayName(day.day)}`}>{parts.map((p) => <div key={p.name} className="my-times"><h3>{t(p.name)}</h3><div>{p.times.map((x) => <button key={x} dir="ltr" aria-pressed={x === picked.time} onClick={() => setPicked({ day: day.day, time: x })}>{x}</button>)}</div></div>)}</Panel>
        </div>
        <aside><Panel title={move ? t('Your new time') : t('Your appointment')} className="lined">
          <dl className="my-facts"><div><dt>{t('Who')}</dt><dd>{person}</dd></div><div><dt>{t('With')}</dt><dd>{q ? t(q.name) : ''}</dd></div><div><dt>{t('Day')}</dt><dd>{dayName(day.day)}</dd></div><div><dt>{t('Time')}</dt><dd>{picked.time || t('Choose a time')}</dd></div></dl>
          {!move && q?.video && <Choice label={t('How')} options={{ here: t('At the hospital'), video: t('By video') }} value={byVideo ? 'video' : 'here'} onChange={(x) => setByVideo(x === 'video')} />}
          <Wrong>{work.error}</Wrong>
          <button className="primary big" disabled={work.busy || !picked.time} onClick={() => void save()}>{!picked.time ? t('Choose a time') : move ? t('Move to {day} at {time}', { day: dayName(day.day), time: picked.time }) : t('Book {day} at {time}', { day: dayName(day.day), time: picked.time })}</button>
          <p className="muted">{byVideo && q?.video ? t('Open Appointments 15 minutes before your time and press “Join by video”. You need a camera and a microphone.') : t('Check in when you arrive and you’ll go next once your time comes. If you’re more than 15 minutes late, you join the end of the line, unless you tell us in the app.')}</p>
        </Panel></aside>
      </div>}
    </Page>
  )
}

/** The first free times, for someone who has nothing booked. */
function Soonest() {
  const { departments, branch } = useDoctors()
  const list = clinics(departments, branch?.id)?.filter((x) => x.q.nextSlot).sort((a, b) => `${a.q.nextSlot!.day} ${a.q.nextSlot!.time}`.localeCompare(`${b.q.nextSlot!.day} ${b.q.nextSlot!.time}`)).slice(0, 4)
  return !list?.length ? null : <Panel title={t('First free times')}><ul className="my-tasks">{list.map(({ d, q }) => <li key={q.id} style={lineStyle(d.color)}><span className="my-doctor-face small" aria-hidden="true">{initials(q.name)}</span><div><strong>{q.nextSlot!.today ? t('Today at {time}', { time: q.nextSlot!.time }) : t('{day} at {time}', { day: dayName(q.nextSlot!.day), time: q.nextSlot!.time })}</strong><span>{t(q.name)}{q.detail && `, ${t(q.detail)}`}</span></div><Link className="button" to={`/my/book/${q.id}`} aria-label={`${t('Book')}: ${t(q.name)}`}>{t('Book')}</Link></li>)}</ul></Panel>
}

export function Appointments({ saved }: { saved?: string }) {
  const { call, refresh, demo } = useSession(), go = useNavigate(), join = useWork()
  const { data: list, setData, error, load } = useMine<Appointment[]>('/my/appointments')
  const [asking, setAsking] = useState<{ a: Appointment; about: 'late' | 'cancel' } | null>(null)
  const [minutes, setMinutes] = useState(10)
  const { busy, error: wrong, run, setError } = useWork()
  const act = (path: string, body: object) => run(async () => { setData(await call<Appointment[]>(`/my/appointments/${asking!.a.id}/${path}`, body)); void load() })
  const close = () => { setAsking(null); setError('') }
  return (
    <Page title={t('Appointments')} about={<><For />{t('Move, cancel, or tell us you’re running late.')}</>} actions={<Link className="button primary" to="/my/doctors">{t('Book another')}</Link>}>
      {saved && <p className="my-note" role="status">{t(saved === 'moved' ? 'Moved. Your old time is free for someone else.' : 'Booked. We’ll remind you about an hour before.')}</p>}
      <Wrong>{error || join.error}</Wrong>{demo && list?.some((a) => a.byVideo) && <p className="my-demo"><span>{t('In the demo you can join a video visit at once. Normally it opens 15 minutes before.')}</span></p>}{!list && !error && <Loading />}
      {list?.length === 0 && <Empty title={t('No appointments yet.')}><p>{t('Book a time with a doctor and it appears here.')}</p><Link className="button primary" to="/my/doctors">{t('Find a doctor')}</Link></Empty>}
      <div className="my-home"><div>{list?.length === 0 && <Soonest />}
      <ul className="my-appointments">{list?.map((a) => <li key={a.id} style={lineStyle(a.color)}>
        <p className="my-date"><b>{Number(a.day.slice(8))}</b><span>{dayName(a.day, false).split(' ').slice(1).join(' ')}</span><span>{a.today ? t('Today') : dayName(a.day).split(' ')[0]}</span></p>
        <div><h2 dir="ltr">{a.time}</h2><strong>{t(a.queue)}</strong><span>{a.byVideo ? t('By video') : place(a.department, a.location)}</span>
          {a.lapsed ? <p className="my-warn">{t('Your time has passed. Check in when you arrive and you’ll join the end of the line.')}</p> : a.lateMinutes > 0 && <p>{t('We’ve told them you’re about {n} min late. Your turn is kept.', { n: a.lateMinutes })}</p>}
          {!a.today && <label className="check"><input type="checkbox" checked={a.wantsEarlier} disabled={join.busy} onChange={(e) => { const on = e.target.checked; void join.run(async () => setData(await call<Appointment[]>(`/my/appointments/${a.id}/earlier`, { on }))) }} />{t('Tell me if an earlier time frees up')}</label>}
          {a.earlier && <p className="my-earlier"><span>{t('Free now: {day} at {time}', { day: dayName(a.earlier.day), time: ltr(a.earlier.time) })}</span><button className="primary" disabled={join.busy} onClick={() => void join.run(async () => { try { setData(await call<Appointment[]>(`/my/appointments/${a.id}/move`, a.earlier)) } catch (e) { void load(); throw e } })}>{t('Take this time')}</button></p>}</div>
        <div className="acts">
          {a.byVideo && <button className="primary" disabled={join.busy} onClick={() => void join.run(async () => { await call(`/my/appointments/${a.id}/join`, {}); await refresh(); go('/my/video') })}>{t('Join by video')}</button>}
          {a.today && !a.byVideo && <a className="button primary" href="/app/scan">{t('Scan to check in')}</a>}
          {a.today && !a.lapsed && <button onClick={() => setAsking({ a, about: 'late' })}>{t('I’m running late')}</button>}
          <Link className="button" to={`/my/book/${a.queueId}?move=${a.id}`}>{t('Move')}</Link>
          <a className="button" href={`/api${a.calendar}`}>{t('Add to calendar')}</a>
          <button onClick={() => setAsking({ a, about: 'cancel' })}>{t('Cancel')}</button>
        </div>
      </li>)}</ul></div>
      <aside><Panel title={t('Before you come')}><ul className="my-ticks">{['Bring your hospital card, or have it open on your phone', 'Bring the medicines you take, in their boxes', 'Write down what you want to ask', 'Check in as soon as you arrive'].map((x) => <li key={x}><Icon name="check" size={20} />{t(x)}</li>)}</ul><Link className="button" to="/my/card"><Icon name="badge" size={20} />{t('Your hospital card')}</Link></Panel></aside></div>
      {asking?.about === 'cancel' && <Ask title={t('Cancel this appointment?')} yes={t('Cancel appointment')} no={t('Keep it')} busy={busy} error={wrong} onClose={close} onYes={() => act('cancel', {})}><p>{t(asking.a.queue)}, {dayName(asking.a.day)} {asking.a.time}. {t('Someone else can then take the time.')}</p></Ask>}
      {asking?.about === 'late' && <Ask title={t('How late will you be?')} yes={t('Tell them')} busy={busy} error={wrong} onClose={close} onYes={() => act('late', { minutes })}><div className="segments" role="group" aria-label={t('How late will you be?')}>{[10, 20, 30].map((m) => <button type="button" key={m} aria-pressed={m === minutes} onClick={() => setMinutes(m)}>{t('{n} min', { n: m })}</button>)}</div></Ask>}
    </Page>
  )
}
