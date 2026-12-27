import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react'
import { Link } from 'react-router'
import { api, getToken, type Board, type User } from './api.ts'
import { Console } from './Console.tsx'
import { HospitalMap, MapKey } from './HospitalMap.tsx'
import { Brand, enterDemo, ThemeButton } from './ui.tsx'

// The patient app keeps its own login under this name (mobile/src/lib/storage.web.ts).
const PATIENT = 'wayline.patient-token'
type Step = { id: number; status: string; checkedIn: boolean; queueId: number; queue: string; department: string; token: string; room: string | null; ahead: number | null }
type Visit = { id: number; rating: number | null; steps: Step[]; active: Step | null } | null

const STAGES = ['Join', 'Check in', 'Call', 'See the doctor', 'Next stop', 'Finished']
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function asPatient<T>(path: string): Promise<T> {
  const res = await fetch(`/api${path}`, { headers: { authorization: `Bearer ${localStorage.getItem(PATIENT)}` } })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}

async function newPatient() {
  const res = await fetch('/api/auth/demo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"role":"patient"}' })
  const body = await res.json()
  if (!res.ok) throw new Error(body.error)
  localStorage.setItem(PATIENT, body.token)
}

/** Phones don't show scrollbars, but a computer would draw them inside this one. */
function hideScrollbars(e: SyntheticEvent<HTMLIFrameElement>) {
  const page = e.currentTarget.contentDocument
  page?.head.append(Object.assign(page.createElement('style'), { textContent: '* { scrollbar-width: none }' }))
}

export function Tour() {
  const [user, setUser] = useState<User | null>(null)
  const [round, setRound] = useState(0) // a new round reloads the phone
  const [visit, setVisit] = useState<Visit>(null)
  const [home, setHome] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [skipping, setSkipping] = useState(false)
  const [front, setFront] = useState(false) // skipped ahead: anyone still in front hasn't arrived
  const [side, setSide] = useState<'phone' | 'desk'>('phone')
  const started = useRef(false)

  const begin = useCallback(async () => {
    setError(''); setUser(null); setVisit(null); setFront(false)
    try {
      await newPatient()
      const me = getToken() ? await api<User>('/auth/me').catch(() => null) : null
      const staff = me && ['reception', 'admin'].includes(me.role) ? me : await enterDemo('reception')
      const queues = await api<{ id: number; prefix: string }[]>('/staff/queues')
      setHome((queues.find((q) => q.prefix === 'A') ?? queues[0]).id)
      setUser(staff); setRound((r) => r + 1); setSide('phone')
    } catch (e) { setError((e as Error).message) }
  }, [])
  useEffect(() => { if (!started.current) { started.current = true; void begin() } }, [begin])
  useEffect(() => {
    if (!user) return
    const look = () => asPatient<Visit>('/my/visit').then(setVisit).catch(() => {})
    const timer = setInterval(look, 1200)
    return () => clearInterval(timer)
  }, [user])

  const active = visit?.active ?? null
  const first = visit?.steps[0]
  const queueId = first?.queueId ?? home
  const stage = !visit ? 0
    : !active ? 5
    : visit.steps.length > 1 ? 4
    : active.status !== 'waiting' ? 3
    : active.checkedIn ? 2 : 1
  // Bring the side with the next thing to do into view on small screens.
  useEffect(() => { setSide(stage === 0 || stage === 5 ? 'phone' : 'desk') }, [stage])

  // The new patient joins at the end of the list, which may be below the fold.
  useEffect(() => { if (stage === 1) setTimeout(() => document.querySelector('.line .focus')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 400) }, [stage])

  // Follow the dot once it has moved to its next department.
  useEffect(() => {
    if (stage !== 4) return
    const timer = setTimeout(() => document.querySelector('.person.you')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 1300)
    return () => clearTimeout(timer)
  }, [stage, active?.queueId])

  /** Sees everyone in front, with the same buttons staff use, just faster. */
  async function skipAhead() {
    if (!active || !queueId) return
    setSkipping(true); setError('')
    try {
      for (let i = 0; i < 120; i++) {
        const board = await api<Board>(`/staff/queues/${queueId}`)
        const room = board.counters[0]
        const inside = board.tickets.find((t) => t.counterId === room.id)
        if (inside?.id === active.id) break
        if (inside) await api(`/staff/tickets/${inside.id}/${inside.status === 'called' ? 'start' : 'complete'}`, inside.status === 'called' ? {} : { route: [] })
        else {
          const next = board.tickets.find((t) => t.status === 'waiting' && t.checkedIn)
          if (!next || next.id === active.id) break
          await api(`/staff/queues/${queueId}/call-next`, { counterId: room.id })
        }
        await pause(450)
      }
      setFront(true)
    } catch (e) { setError((e as Error).message) }
    setSkipping(false)
  }

  const doctor = first?.queue ?? 'Dr. Sana Malik'
  const [title, text] = [
    ['Join a queue on the phone', 'You’re a patient at home. Press Join now next to Dr. Sana Malik.'],
    ['The patient has arrived. Check them in', `Now you’re the staff. Find ${active?.token} in the waiting list and press Check in.`],
    front || active?.ahead === 0 ? ['Your patient is next', 'Press Call next patient, and keep an eye on the phone.']
      : ['See the people in front', 'Call them one by one, or skip ahead. Watch the phone count down.'],
    active?.status === 'called' ? ['The phone has just changed', 'The patient knows which room to go to. Press Start when they walk in.']
      : ['Send the patient on', 'Press Finish, choose Laboratory and then Pharmacy, and confirm.'],
    [`${active?.department} already has the patient`, 'Nobody had to queue again. Autopilot staff run this part, so just follow the yellow dot.'],
    visit?.rating ? ['That’s the whole visit', 'Your rating counts in tomorrow’s insights, next to the waiting times.'] : ['The visit is over', 'Rate it on the phone. Administrators see the scores, never the names.'],
  ][stage]

  return (
    <div className="tour">
      <header className="bar"><Link to="/" aria-label="Wayline home"><Brand /></Link>
        <ol className="stages" aria-label="Progress">{STAGES.map((s, i) => <li key={s} className={i < stage ? 'past' : ''} aria-current={i === stage ? 'step' : undefined}>{s}</li>)}</ol>
        <ThemeButton /><button onClick={() => void begin()}>Start again</button></header>
      <section className="guide" aria-live="polite">
        <div><h1>{title}</h1><p>{text}</p>{error && <p className="error" role="alert">{error} <button onClick={() => void begin()}>Try again</button></p>}</div>
        {stage === 2 && (skipping || (!front && active?.ahead !== 0)) && <button className="primary big" disabled={skipping} onClick={() => void skipAhead()}>{skipping ? 'Seeing patients…' : 'Skip ahead'}</button>}
        {stage === 5 && <Link to="/" className="button primary big">Back to the start</Link>}
        <div className="sides" role="group" aria-label="Show"><button aria-pressed={side === 'phone'} onClick={() => setSide('phone')}>Patient’s phone</button><button aria-pressed={side === 'desk'} onClick={() => setSide('desk')}>{stage >= 4 ? 'Hospital map' : 'Staff desk'}</button></div>
      </section>
      <div className={`split show-${side}`}>
        <section className="phone" aria-label="The patient’s phone">{round > 0 && <iframe key={round} src="/app/" title="Patient app" onLoad={hideScrollbars} />}</section>
        <section className="desk" aria-label="The hospital’s side">
          {stage >= 4 ? <><h2>The hospital, live</h2><HospitalMap highlight={visit?.id} /><MapKey /></>
            : user && queueId ? <Console key={queueId} user={user} id={queueId} focus={active?.id} embedded /> : !error && <p>Setting up your patient and your desk…</p>}
          {stage < 4 && first && <p className="muted">You’re at reception, helping {doctor}.</p>}
        </section>
      </div>
    </div>
  )
}
