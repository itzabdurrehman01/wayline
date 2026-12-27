import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, dayName, type Department } from './api.ts'
import { HospitalMap, MapKey, type Data } from './HospitalMap.tsx'
import example from './monitor-example.json'
import { Tape, SiteBar, SiteFoot } from './Site.tsx'
import { BranchPicker, calm, closedReason, enterDemo, Icon, lineStyle, PORTALS, useBranch, useConfig, useHospital, useNames, waitText } from './ui.tsx'

const Building = lazy(() => import('./Building.tsx'))
const CODE = 'https://github.com/itzabdurrehman01/wayline'
const BLUE = '#1D5FC4', PINK = '#B3246B', GREEN = '#1A7A4C', ORANGE = '#B8430B', VIOLET = '#6A4BB5'

const SLIDES = [
  { photo: 'nishtar', name: 'Nishtar Hospital, Multan', by: 'QamarHafeez', at: '50% 42%' },
  { photo: 'aku', name: 'Aga Khan University Hospital, Karachi', by: 'khadim-un-nabi Rao', at: '50% 40%' },
  { photo: 'services', name: 'Services Hospital, Lahore', by: 'S.M. Samee', at: '50% 30%' },
]

const STOPS = [
  { color: BLUE, token: 'A-014', now: '6 people ahead of you', more: 'About 45 to 80 min', title: 'Join from home', text: 'Pick a doctor and see the real wait before leaving the house.' },
  { color: BLUE, token: 'A-014', now: '2 people ahead of you', more: 'Checked in', title: 'Check in at the door', text: 'Scan the poster. Nobody is called before they’ve arrived.' },
  { color: 'called', token: 'A-014', now: 'Go to Room 1', more: 'It’s your turn', title: 'Go in when called', text: 'The phone, the waiting-room screen and a spoken announcement agree.' },
  { color: PINK, token: 'L-009', now: 'You’re next', more: 'Laboratory, first floor', title: 'Follow the line', text: 'The doctor sends you on, and your place in the next queue is already held.' },
]

const DAY = [
  { at: '08:40', color: BLUE, title: 'A doctor is stuck in traffic', text: 'One tap says “45 minutes late”. Everyone waiting is told, and their wait times change.' },
  { at: '09:05', color: BLUE, title: 'Someone arrives without a phone', text: 'The kiosk prints a token, in Urdu if they like. Its code opens a live page on any relative’s phone.' },
  { at: '10:30', color: BLUE, title: 'A booked patient walks in', text: 'They go next, because it’s their time. Walk-ins keep moving between bookings.' },
  { at: '11:50', color: BLUE, title: 'The doctor is called to an emergency', text: 'Reception moves the whole line to a colleague. Order, urgent cases and booked times are kept.' },
  { at: '12:20', color: ORANGE, title: 'Someone arrives with chest pain', text: 'A nurse gives them level 2, and they go ahead of the cut hands and sore ankles. Nobody has to argue about it.' },
  { at: '13:15', color: PINK, title: '“Where is my mother?”', text: 'Reception types two letters of a name and sees she’s being seen at Booth 2.' },
  { at: '15:20', color: GREEN, title: 'A visit ends at the pharmacy', text: 'The doctor’s advice is waiting in the app: take with food, come back in a week.' },
  { at: '16:00', color: VIOLET, title: 'The night nurse takes over', text: 'One page lists each patient, the last note about them, and every medicine still due.' },
  { at: '18:00', color: GREEN, title: 'The administrator plans tomorrow', text: 'Busy hours, missed turns and ratings show where another room would help.' },
]

const FACTS = [
  ['Two doctors can’t call the same patient', 'Each change locks its queue inside a PostgreSQL transaction, and database rules catch anything that slips past. One test has 30 patients join at the same instant.'],
  ['One bed, one patient', 'Two nurses can press the same free bed at the same second. The database lets one through. It also refuses any two operations that need the same theatre, surgeon, machine or patient at once.'],
  ['Every screen agrees', 'A live message says only which queue changed. Each screen then fetches what it’s allowed to see, so a dropped connection always catches up.'],
  ['Booked and walk-in patients share one line', 'Someone with an appointment goes next once their time arrives. Bookings are spaced out, so walk-ins keep moving between them, and a place that’s booked is never given away.'],
  ['Names stay private', 'Waiting-room screens, tracking links and the hospital model above carry token numbers. The server never sends them a name.'],
  ['Wait times come from today', 'Estimates use the last 20 finished visits, the number of rooms, and whether the doctor has arrived.'],
]

/** Loads the live numbers once for the whole page. */
function useDepartments() {
  const [departments, setDepartments] = useState<Department[] | null>(null)
  useEffect(() => {
    const load = () => { api<Department[]>('/departments').then(setDepartments).catch(() => {}) } // the next try is soon
    load()
    const timer = setInterval(load, 20_000)
    return () => clearInterval(timer)
  }, [])
  return departments
}

function Slides({ children }: { children: React.ReactNode }) {
  const [at, setAt] = useState(0)
  const [playing, setPlaying] = useState(() => !calm())
  // The other photos load only once the first one is on screen.
  const [rest, setRest] = useState(false)
  useEffect(() => { const t = setTimeout(() => setRest(true), 2500); return () => clearTimeout(t) }, [])
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => { if (!document.hidden) setAt((n) => (n + 1) % SLIDES.length) }, 7000)
    return () => clearInterval(timer)
  }, [playing, at])
  const go = (by: number) => { setRest(true); setAt((n) => (n + by + SLIDES.length) % SLIDES.length) }
  const s = SLIDES[at]
  return (
    <section className="hero" aria-label="Welcome">
      <div className="slides" aria-hidden="true">
        {SLIDES.map((x, i) => (i === 0 || rest) && <img key={x.photo} className={i === at ? 'on' : ''} src={`/photos/${x.photo}-1920.webp`} srcSet={`/photos/${x.photo}-960.webp 960w, /photos/${x.photo}-1920.webp 1920w`} sizes="100vw" alt="" style={{ objectPosition: x.at }} fetchPriority={i ? 'low' : 'high'} />)}
      </div>
      {children}
      <div className="slide-tools">
        <p>Pictured: {s.name}. <Link to="/credits">Photo by {s.by}</Link></p>
        <div role="group" aria-label="Background photos">
          <button className="round" onClick={() => go(-1)} aria-label="Previous photo"><Icon name="left" size={18} /></button>
          <button className="round" onClick={() => setPlaying(!playing)} aria-label={playing ? 'Stop changing photos' : 'Change photos by themselves'}><Icon name={playing ? 'pause' : 'play'} size={18} /></button>
          <button className="round" onClick={() => go(1)} aria-label="Next photo"><Icon name="right" size={18} /></button>
        </div>
      </div>
    </section>
  )
}

/** The newest call in the hospital, as on the sign over a corridor. */
function NowCalling({ data }: { data: Data | null }) {
  const person = data?.people.find((p) => p.status === 'called') ?? data?.people.filter((p) => p.status === 'serving').at(-1)
  const line = data?.lines.find((l) => l.id === person?.queueId)
  const waiting = data?.people.filter((p) => p.status === 'waiting').length
  return (
    <div className="calling-now" style={lineStyle(line?.color ?? GREEN)}>
      <p><i className="pulse-dot" />{person ? person.status === 'called' ? 'Now calling' : 'Being seen now' : 'Live from the hospital'}</p>
      <b key={person?.token}>{person?.token ?? 'Open'}</b>
      <p>{person && line ? `${line.rooms.find((r) => r.id === person.roomId)?.name}, ${line.department}` : 'The next call shows here'}</p>
      {waiting !== undefined && <p className="calling-foot">{waiting} waiting in the whole hospital</p>}
    </div>
  )
}

/** Every portal, one press away. */
function PortalDock() {
  return (
    <nav className="dock" aria-label="Portals" id="portals">
      <Link to="/portal/patient" className="dock-patient" style={lineStyle(PORTALS[0].color)}><Icon name="heart" size={30} /><span><strong>Patient portal</strong>Take a token, book a doctor, see your results</span></Link>
      <div><h2>Hospital staff</h2>
        <ul>{PORTALS.slice(1).map((p) => <li key={p.key}><Link to={`/portal/${p.key}`} style={lineStyle(p.color)} title={p.does}><Icon name={p.icon} />{p.name}</Link></li>)}</ul></div>
    </nav>
  )
}

function Services({ departments }: { departments: Department[] | null }) {
  const { branch } = useBranch(), names = useNames()
  if (!departments) return null
  return (
    <section id="services" className="services">
      <div className="lead"><div><h2>Who you can see today</h2><p>Take a token now and wait where you like, or book a time.</p></div><BranchPicker /></div>
      <ul>
        {departments.filter((d) => !branch || d.branchId === branch.id).flatMap((d) => d.queues.map((q) => {
          const closed = closedReason(q, d.emergency)
          return (
            <li key={q.id} style={lineStyle(d.color)}>
              <div><h3>{q.name} {names[q.name] && <span lang="ur" dir="rtl">{names[q.name]}</span>}</h3><p>{[q.detail, d.name].filter(Boolean).join(', ')}</p></div>
              <p><strong>{closed ?? `${q.waiting} waiting`}</strong><br />{!closed && (d.emergency ? 'The sickest are seen first' : `Wait ${waitText(q.wait)}`)}</p>
              <p>{d.emergency ? 'Come straight to the door, day or night' : !d.selfJoin ? 'A doctor sends you here' : q.nextSlot ? <>Next appointment<br /><strong>{q.nextSlot.today ? 'Today' : dayName(q.nextSlot.day)} at {q.nextSlot.time}</strong></> : 'No free appointments'}</p>
              {d.selfJoin ? <Link className="button primary" to="/portal/patient" aria-label={`Take a token or book with ${q.name} in the patient portal`}>Token or booking</Link> : <span />}
            </li>
          )
        }))}
      </ul>
    </section>
  )
}


function Inside({ departments }: { departments: Department[] | null }) {
  const { branch } = useBranch()
  const [active, setActive] = useState<number | null>(null)
  const [near, setNear] = useState(false)
  const [flat, setFlat] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!box.current) return
    const seen = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); seen.disconnect() } }, { rootMargin: '500px' })
    seen.observe(box.current)
    return () => seen.disconnect()
  }, [])
  const here = departments?.filter((d) => !branch || d.branchId === branch.id) ?? []
  return (
    <section className="inside" id="inside">
      <div className="inside-text">
        <h2>Look inside, right now</h2>
        <p>Each coloured block is a department, and each light is a person waiting there. The wards are upstairs. Turn the building, or pick a department.</p>
        <ul>{here.map((d) => {
          const waiting = d.queues.reduce((n, q) => n + q.waiting, 0)
          return <li key={d.id}><button style={lineStyle(d.color)} aria-pressed={active === d.id} onPointerEnter={() => setActive(d.id)} onFocus={() => setActive(d.id)} onClick={() => setActive(d.id)}><i /><span><strong>{d.name}</strong>{d.location}</span><b>{waiting}<small>waiting</small></b></button></li>
        })}</ul>
      </div>
      <div className={`inside-model${flat ? ' flat' : ''}`} ref={box}>
        {near && !flat && here.length > 0 && <Suspense fallback={<p>Building the model…</p>}><Building key={branch?.id} departments={here} active={active} onActive={setActive} onFail={() => setFlat(true)} /></Suspense>}
        {flat && <p>This browser can’t draw the model. The list shows the same numbers.</p>}
      </div>
    </section>
  )
}

/** Forty-five minutes of one simulated patient, judged by the monitor engine the wards use. */
function Quiet() {
  const { hr, alarms, alerts, ill, end } = example as { hr: [number, number | null, number | null][]; alarms: number[]; alerts: [number, string, number][]; ill: number; end: number }
  const x = (t: number) => 30 + t / end * 940, y = (v: number) => 178 - (v - 40) * 1.12
  const path = hr.map(([t, v], i) => v === null ? '' : `${i && hr[i - 1][1] !== null ? 'L' : 'M'}${x(t).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  const first = alerts[0], early = alarms.filter((a) => a < ill).length
  return (
    <section className="hush" id="monitors">
      <div className="hush-text">
        <h2>Monitors that speak up when it matters</h2>
        <p>An ordinary bedside monitor rings when a finger clip slips. After the tenth false alarm, people stop listening. Wayline learns what is usual for each patient and checks whether the other signs agree before it calls anyone.</p>
      </div>
      <figure>
        <svg viewBox="0 0 1000 330" role="img" aria-label={`A heart rate over 45 minutes. An ordinary monitor rang ${early} times while the patient was well. Wayline stayed quiet, then called a nurse ${Math.round((first[0] - ill) / 60)} minutes after the patient became ill.`}>
          <rect x={x(ill)} y="8" width={x(end) - x(ill)} height="306" rx="14" className="hush-ill" /><text x={x(ill) + 14} y="32" className="hush-label">The patient becomes ill</text>
          <text x="30" y="32">Heart rate</text>
          <path d={path} className="hush-line" pathLength={1} />
          <line x1="30" x2="970" y1="222" y2="222" /><text x="30" y="202">Ordinary monitor rings</text>{alarms.map((a) => <rect key={a} x={x(a) - 3} y="212" width="6" height="20" rx="3" className={a < ill ? 'false' : 'true'} />)}
          <line x1="30" x2="970" y1="292" y2="292" /><text x="30" y="272">Wayline calls a nurse</text>{alerts.map(([t, what]) => <circle key={what} cx={x(t)} cy="292" r="10" className="true-dot" />)}
        </svg>
        <figcaption><strong>{early} false alarms, then one that mattered.</strong> A simulated patient, judged by the same engine the wards here use. It comes from <a href="https://github.com/muhmmadalikhan94/vitalwatch" target="_blank" rel="noreferrer">VitalWatch</a>, a project by Muhammad Ali Khan. It has never been tested on real patients and is not a medical device.</figcaption>
      </figure>
    </section>
  )
}

export function Landing() {
  const hospital = useHospital(), config = useConfig(), names = useNames(), departments = useDepartments()
  const [live, setLive] = useState<Data | null>(null)
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const demo = !!config?.demo, kiosk = config?.kiosk
  async function open(role: string) {
    setError('')
    try { await enterDemo(role); navigate('/home') } catch (e) { setError((e as Error).message) }
  }
  return (
    <div className="site">
      <Tape notices={hospital?.notices ?? []} names={names} />
      <SiteBar hospital={hospital} over />
      <Slides>
        <div className="hero-text">
          <p className="hero-name">{hospital?.name ?? 'Your district hospital'} {hospital && names[hospital.name] && <span lang="ur" dir="rtl">{names[hospital.name]}</span>}</p>
          <h1>Wait at home. Walk in on time.</h1>
          <p className="hero-lead">Take your OPD token from your phone, see the real wait, and come when it’s nearly your turn. From the doctor to the lab to the pharmacy, your place is kept.</p>
          <div className="actions"><Link to="/portal/patient" className="button primary big">Take a token</Link>{demo && <Link to="/tour" className="button glass big">See a visit, step by step</Link>}</div>
        </div>
        <NowCalling data={live} />
      </Slides>
      <PortalDock />
      <main>
        <Services departments={departments} />
        <Inside departments={departments} />

        <section id="visit" className="visit">
          <h2>One visit, start to finish</h2>
          <ol>{STOPS.map((s) => (
            <li key={s.title} className={s.color === 'called' ? 'called-stop' : ''} style={lineStyle(s.color === 'called' ? '#ffc23c' : s.color)}>
              <div className="ticket"><span>{s.title}</span><b>{s.token}</b><strong>{s.now}</strong><span>{s.more}</span></div><p>{s.text}</p>
            </li>))}</ol>
        </section>

        <Quiet />

        <section className="floor-line">
          <div className="lead"><div><h2>Every patient, on their way</h2><p>{demo ? 'This is live. Each dot is an invented patient, moving as staff call them.' : 'This is live. Each dot is a patient’s token. Names are never shown.'}</p></div><MapKey /></div>
          <HospitalMap onData={setLive} />
        </section>

        <section id="day" className="moments">
          <div><h2>Ready for the days that don’t go to plan</h2><p>Nine ordinary moments in a district hospital, and what happens next.</p></div>
          <ol>{DAY.map((d) => <li key={d.at} style={lineStyle(d.color)}><time>{d.at}</time><div><h3>{d.title}</h3><p>{d.text}</p></div></li>)}</ol>
        </section>

        {demo && <section className="try">
          <div><h2>See it from the other side</h2><p>This hospital is invented and open to everyone. Open two of these in different tabs and watch each other’s changes arrive.</p>{error && <p className="error" role="alert">{error}</p>}</div>
          <ul>
            <li><button onClick={() => void open('doctor')}><Icon name="stethoscope" />Be a doctor</button></li><li><button onClick={() => void open('nurse')}><Icon name="pulse" />Be a nurse</button></li><li><button onClick={() => void open('admin')}><Icon name="building" />Run the hospital</button></li>
            {kiosk && <li><a className="button" href={`/kiosk/${kiosk}`} target="_blank"><Icon name="badge" />Entrance kiosk</a></li>}<li><a className="button" href="/display/1" target="_blank"><Icon name="screen" />Waiting-room screen</a></li>
          </ul>
        </section>}

        <section id="built" className="built">
          <div><h2>How it’s built</h2><p>React and Vite for this site, Expo and React Native for the patient app, Node, Express and Socket.IO on the server, PostgreSQL underneath.</p>
            <a className="button" href={CODE} target="_blank" rel="noreferrer">Read the code on GitHub</a></div>
          <div>{FACTS.map(([title, text], i) => <details key={title} name="facts" open={!i}><summary>{title}</summary><p>{text}</p></details>)}</div>
        </section>
      </main>
      <SiteFoot hospital={hospital} names={names} departments={departments} demo={demo} />
    </div>
  )
}
