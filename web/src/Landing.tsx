import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, dayName, getToken, type Department } from './api.ts'
import { HospitalMap, MapKey, type Data } from './HospitalMap.tsx'
import { Brand, closedReason, DEMO_ROLES, enterDemo, lineStyle, ThemeButton, useHospital, waitText, BranchPicker, useBranch } from './ui.tsx'

const CODE = 'https://github.com/itzabdurrehman01/wayline'
const BLUE = '#1D5FC4', PINK = '#B3246B', GREEN = '#1A7A4C', ORANGE = '#B8430B', VIOLET = '#6A4BB5'

const STOPS = [
  { color: BLUE, token: 'A-014', now: '6 people ahead of you', more: 'About 45 to 80 min', title: 'Join from home', text: 'Pick a doctor and see the real wait before leaving the house.' },
  { color: BLUE, token: 'A-014', now: '2 people ahead of you', more: 'Checked in', title: 'Check in at the door', text: 'Scan the poster. Nobody is called before they’ve arrived.' },
  { color: 'called', token: 'A-014', now: 'Go to Room 1', more: 'It’s your turn', title: 'Go in when called', text: 'The phone, the waiting-room screen and a spoken announcement agree.' },
  { color: PINK, token: 'L-009', now: 'You’re next', more: 'Laboratory, first floor', title: 'Follow the line', text: 'The doctor sends you on, and your place in the next queue is already held.' },
]

const DAY = [
  { at: '08:40', color: BLUE, title: 'A doctor is stuck in traffic', text: 'One tap says “45 minutes late”. Everyone waiting is told, and their wait times change.' },
  { at: '09:05', color: BLUE, title: 'Someone arrives without a phone', text: 'The kiosk at the entrance prints a token. Its code opens a live page on any relative’s phone.' },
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
  ['Names stay private', 'Waiting-room screens, tracking links and the map above carry token numbers. The server never sends them a name.'],
  ['Wait times come from today', 'Estimates use the last 20 finished visits, the number of rooms, and whether the doctor has arrived.'],
]

function Services() {
  const [departments, setDepartments] = useState<Department[] | null>(null)
  useEffect(() => {
    const load = () => { api<Department[]>('/departments').then(setDepartments).catch(() => {}) } // the next try is soon
    load()
    const timer = setInterval(load, 20_000)
    return () => clearInterval(timer)
  }, [])
  const { branch } = useBranch()
  if (!departments) return null
  return (
    <section id="services" className="services">
      <h2>Who you can see today</h2>
      <p>Join now and wait where you like, or book a time.</p>
      <BranchPicker />
      <ul>
        {departments.filter((d) => !branch || d.branchId === branch.id).flatMap((d) => d.queues.map((q) => {
          const closed = closedReason(q, d.emergency)
          return (
            <li key={q.id} style={lineStyle(d.color)}>
              <div><h3>{q.name}</h3><p>{[q.detail, d.name].filter(Boolean).join(', ')}</p></div>
              <p><strong>{closed ?? `${q.waiting} waiting`}</strong><br />{!closed && (d.emergency ? 'The sickest are seen first' : `Wait ${waitText(q.wait)}`)}</p>
              <p>{d.emergency ? 'Come straight to the door, day or night' : !d.selfJoin ? 'A doctor sends you here' : q.nextSlot ? <>Next appointment<br /><strong>{q.nextSlot.today ? 'Today' : dayName(q.nextSlot.day)} at {q.nextSlot.time}</strong></> : 'No free appointments'}</p>
              {d.selfJoin ? <a className="button" href="/app/" target="_blank" aria-label={`Join or book with ${q.name} in the patient app`}>Join or book</a> : <span />}
            </li>
          )
        }))}
      </ul>
    </section>
  )
}

/** The newest call in the hospital, on a sign like the ones over a corridor. */
function HangingSign({ data }: { data: Data | null }) {
  const person = data?.people.find((p) => p.status === 'called') ?? data?.people.filter((p) => p.status === 'serving').at(-1)
  const line = data?.lines.find((l) => l.id === person?.queueId)
  return (
    <div className="hanging" style={lineStyle(line?.color ?? BLUE)}>
      <div className="hanging-plate">
        <span>{person ? person.status === 'called' ? 'Now calling' : 'Being seen now' : 'Live from the hospital'}</span>
        <b key={person?.token}>{person?.token ?? 'Open'}</b>
        <span>{person && line ? `${line.rooms.find((r) => r.id === person.roomId)?.name}, ${line.department}` : 'The next call shows here'}</span>
      </div>
      <i style={lineStyle(BLUE)} /><i style={lineStyle(PINK)} /><i style={lineStyle(GREEN)} />
    </div>
  )
}

export function Landing() {
  const hospital = useHospital()
  const [live, setLive] = useState<Data | null>(null)
  const [kiosk, setKiosk] = useState('')
  const navigate = useNavigate()
  const [demo, setDemo] = useState<boolean | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { api<{ demo: boolean; kiosk?: string }>('/config').then((c) => { setDemo(c.demo); setKiosk(c.kiosk ?? '') }).catch(() => setDemo(false)) }, [])
  async function open(role: string) {
    setBusy(role); setError('')
    try { await enterDemo(role); navigate('/desk') } catch (e) { setError((e as Error).message); setBusy('') }
  }
  return (
    <div className="landing">
      {hospital?.notice && <p className="notice"><strong>{hospital.name}:</strong> {hospital.notice}</p>}
      <div className="board">
        <header className="bar">
          <Brand />
          <nav aria-label="Main"><a href="#services">Who’s in today</a><a href="#day">A day here</a>{demo && <a href="#roles">Try a role</a>}<a href="#built">How it’s built</a></nav>
          <ThemeButton />
          <Link to="/desk" className="button">{getToken() ? 'Your desk' : 'Staff log in'}</Link>
        </header>
        <div className="board-text">
          <div>
            <h1>Wait anywhere. Walk in on time.</h1>
            <p>Wayline gives every hospital patient a live place in line, calls them when it’s their turn, and guides them from doctor to lab to pharmacy. If they stay the night, it runs the ward too.</p>
            <div className="actions">
              {demo && <Link to="/tour" className="button primary big">Take the tour</Link>}
              <a href="/app/" target="_blank" className="button big">Open the patient app</a>
            </div>
          </div>
          <HangingSign data={live} />
        </div>
      </div>
      <main>
        <section className="hero">
          <div className="hero-panel">
            <HospitalMap onData={setLive} />
            <div className="hero-foot"><p>{demo ? 'This is live. Each dot is an invented patient in the demo hospital, moving as staff call them.' : 'This is live. Each dot is a patient’s token.'}</p><MapKey /></div>
          </div>
        </section>

        <Services />

        <section id="visit" className="visit">
          <h2>One visit, start to finish</h2>
          <ol>
            {STOPS.map((s) => (
              <li key={s.title} className={s.color === 'called' ? 'called' : ''} style={lineStyle(s.color === 'called' ? '#ffc93c' : s.color)}>
                <div className="mini"><b>{s.token}</b><strong>{s.now}</strong><span>{s.more}</span></div>
                <h3>{s.title}</h3><p>{s.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="day" className="day">
          <div><h2>Built for the days that don’t go to plan</h2><p>Nine ordinary moments, and what Wayline does about each.</p></div>
          <ol>{DAY.map((d) => <li key={d.at} style={lineStyle(d.color)}><time>{d.at}</time><div><h3>{d.title}</h3><p>{d.text}</p></div></li>)}</ol>
        </section>

        {demo && <section id="roles" className="roles">
          <h2>Pick a door</h2>
          <p>Everyone works in the same live hospital. Open two doors in different tabs and watch each other’s changes arrive.</p>
          <ul>
            <li><a className="door" href="/app/" target="_blank" style={lineStyle(BLUE)}><strong>Patient</strong><span>Join from home, follow each stop, look after family</span></a></li>
            {DEMO_ROLES.map((r) => (
              <li key={r.role}><button className="door" style={lineStyle(r.color)} disabled={!!busy} onClick={() => open(r.role)}><strong>{busy === r.role ? 'Opening…' : r.name}</strong><span>{r.does}</span></button></li>
            ))}
            {kiosk && <li><a className="door" href={`/kiosk/${kiosk}`} target="_blank" style={lineStyle(PINK)}><strong>Entrance kiosk</strong><span>Take a paper token without a phone</span></a></li>}
            <li><a className="door" href="/display/1" target="_blank" style={lineStyle(GREEN)}><strong>Waiting room</strong><span>The big screen that shows and speaks each call</span></a></li>
          </ul>
          {error && <p className="error" role="alert">{error}</p>}
        </section>}

        <section id="built" className="built">
          <div><h2>How it’s built</h2>
            <p>React and Vite for this site, Expo and React Native for the patient app, Node, Express and Socket.IO on the server, PostgreSQL underneath.</p>
            <a className="button" href={CODE} target="_blank" rel="noreferrer">Read the code on GitHub</a></div>
          <dl>{FACTS.map(([title, text]) => <div key={title}><dt>{title}</dt><dd>{text}</dd></div>)}</dl>
        </section>
      </main>
      <footer className="foot">
        <div><Brand /><p>{demo ? 'A portfolio project. The hospital and its people are invented, so please don’t enter real details.' : 'Live queues for the whole hospital.'}</p></div>
        {hospital?.name && <address><strong>{hospital.name}</strong>{hospital.address && <span>{hospital.address}</span>}{hospital.phone && <span>Phone {hospital.phone}</span>}{hospital.emergency && <span>Emergency {hospital.emergency}</span>}</address>}
      </footer>
    </div>
  )
}
