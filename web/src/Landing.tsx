import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, dayName, getToken, type Department } from './api.ts'
import { HospitalMap, MapKey } from './HospitalMap.tsx'
import { Brand, DEMO_ROLES, enterDemo, lineStyle, ThemeButton, waitText } from './ui.tsx'

const CODE = 'https://github.com/itzabdurrehman01/wayline'
const BLUE = '#1D5FC4', PINK = '#B3246B'

const STOPS = [
  { color: BLUE, token: 'A-014', now: '6 people ahead of you', more: 'About 45 to 80 min', title: 'Join from home', text: 'Pick a doctor and see the real wait before leaving the house.' },
  { color: BLUE, token: 'A-014', now: '2 people ahead of you', more: 'Checked in', title: 'Check in at the door', text: 'Scan the poster. Nobody is called before they’ve arrived.' },
  { color: 'called', token: 'A-014', now: 'Go to Room 1', more: 'It’s your turn', title: 'Go in when called', text: 'The phone, the waiting-room screen and a spoken announcement agree.' },
  { color: PINK, token: 'L-009', now: 'You’re next', more: 'Laboratory, first floor', title: 'Follow the line', text: 'The doctor sends you on, and your place in the next queue is already held.' },
]

const FACTS = [
  ['Two doctors can’t call the same patient', 'Each change locks its queue inside a PostgreSQL transaction, and database rules catch anything that slips past. One test has 30 patients join at the same instant.'],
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
  const status = (q: Department['queues'][number]) => q.hours === 'off' ? 'Not working today' : q.hours === 'finished' ? 'Finished for today'
    : q.status === 'closed' ? 'Closed to new patients' : q.status === 'paused' ? 'Paused for now' : q.full ? 'Full for today' : null
  if (!departments) return null
  return (
    <section id="services" className="services">
      <h2>Who you can see today</h2>
      <p>Join now and wait where you like, or book a time.</p>
      <ul>
        {departments.flatMap((d) => d.queues.map((q) => {
          const closed = status(q)
          return (
            <li key={q.id} style={lineStyle(d.color)}>
              <div><h3>{q.name}</h3><p>{[q.detail, d.name].filter(Boolean).join(', ')}</p></div>
              <p><strong>{closed ?? `${q.waiting} waiting`}</strong><br />{!closed && `Wait ${waitText(q.wait)}`}</p>
              <p>{!d.selfJoin ? 'A doctor sends you here' : q.nextSlot ? <>Next appointment<br /><strong>{q.nextSlot.today ? 'Today' : dayName(q.nextSlot.day)} at {q.nextSlot.time}</strong></> : 'No free appointments'}</p>
              {d.selfJoin ? <a className="button" href="/app/" target="_blank" aria-label={`Join or book with ${q.name} in the patient app`}>Join or book</a> : <span />}
            </li>
          )
        }))}
      </ul>
    </section>
  )
}

export function Landing() {
  const navigate = useNavigate()
  const [demo, setDemo] = useState<boolean | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { api<{ demo: boolean }>('/config').then((c) => setDemo(c.demo)).catch(() => setDemo(false)) }, [])
  async function open(role: string) {
    setBusy(role); setError('')
    try { await enterDemo(role); navigate('/desk') } catch (e) { setError((e as Error).message); setBusy('') }
  }
  return (
    <div className="landing">
      <header className="bar">
        <Brand />
        <nav aria-label="Main"><a href="#services">Who’s in today</a><a href="#visit">A visit</a>{demo && <a href="#roles">Try a role</a>}<a href="#built">How it’s built</a></nav>
        <ThemeButton />
        <Link to="/desk" className="button">{getToken() ? 'Your desk' : 'Staff log in'}</Link>
      </header>
      <main>
        <section className="hero">
          <div className="hero-text">
            <h1>Wait anywhere. Walk in on time.</h1>
            <div>
              <p>Wayline gives every hospital patient a live place in line, calls them when it’s their turn, and guides them from doctor to lab to pharmacy.</p>
              <div className="actions">
                {demo && <Link to="/tour" className="button primary big">Take the tour</Link>}
                <a href="/app/" target="_blank" className="button big">Open the patient app</a>
              </div>
            </div>
          </div>
          <HospitalMap />
          <div className="hero-foot"><p>{demo ? 'This is live. Each dot is an invented patient in the demo hospital, moving as staff call them.' : 'This is live. Each dot is a patient’s token.'}</p><MapKey /></div>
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

        {demo && <section id="roles" className="board">
          <div><h2>Take a job for a minute</h2><p>Everyone here works on the same live hospital. Open two of them in different tabs and watch each other’s changes arrive.</p></div>
          <ul>
            {DEMO_ROLES.map((r) => (
              <li key={r.role}><strong>{r.name}</strong><span>{r.does}</span><button disabled={!!busy} onClick={() => open(r.role)}>{busy === r.role ? 'Opening…' : r.button}</button></li>
            ))}
            <li><strong>Waiting room</strong><span>The big screen that shows and speaks each call</span><a className="button" href="/display/1" target="_blank">Open screen</a></li>
          </ul>
          {error && <p role="alert">{error}</p>}
        </section>}

        <section id="built" className="built">
          <div><h2>How it’s built</h2>
            <p>React and Vite for this site, Expo and React Native for the patient app, Node, Express and Socket.IO on the server, PostgreSQL underneath.</p>
            <a className="button" href={CODE} target="_blank" rel="noreferrer">Read the code on GitHub</a></div>
          <dl>{FACTS.map(([title, text]) => <div key={title}><dt>{title}</dt><dd>{text}</dd></div>)}</dl>
        </section>
      </main>
      <footer className="foot"><Brand /><p>{demo ? 'A portfolio project. The hospital and its people are invented, so please don’t enter real details.' : 'Live queues for the whole hospital.'}</p></footer>
    </div>
  )
}
