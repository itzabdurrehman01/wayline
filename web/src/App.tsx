/** @jsxImportSource ./say */
import { Fragment, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { Overview, Setup } from './Admin.tsx'
import { api, dayName, getToken, setToken, useLive, useOnline, type Department, type Found, type QueueRef, type User } from './api.ts'
import { ApiDocs } from './ApiDocs.tsx'
import { logOut } from './login.ts'
import { CLINICAL, PAPERS, keepLanguage, speaking, staffLanguage, type StaffLanguage } from './say/say.ts'
import { Console } from './Console.tsx'
import { Display } from './Display.tsx'
import { Insights } from './Insights.tsx'
import { Bell, Home, Profile, QueueList } from './Home.tsx'
import { Kiosk } from './Kiosk.tsx'
import { Landing } from './Landing.tsx'
import { MonitorBoard, MonitorPage } from './Monitors.tsx'
import { NoticeDesk } from './Notices.tsx'
import { PortalList, PortalPage } from './Portals.tsx'
import { Poster } from './Poster.tsx'
import { Ambulances } from './Ambulances.tsx'
import { BloodBank } from './Blood.tsx'
import { BillPage, Cashier, MoneyReport, Prices, PrintBill } from './Billing.tsx'
import { Reach } from './Reach.tsx'
import { NurseStation, PatientPage, PrintSummary } from './Record.tsx'
import { PublicLetter, StaffLetter } from './Scans.tsx'
import { Security } from './Security.tsx'
import { DataPrivacy, System } from './System.tsx'
import { Rota } from './Rota.tsx'
import { Credits } from './Site.tsx'
import { StockOrder, StockRoom } from './Stock.tsx'
import { Supplies } from './Supplies.tsx'
import { DayInTheatre } from './Theatre.tsx'
import { Track } from './Track.tsx'
import { Upkeep } from './Upkeep.tsx'
import { Visitors } from './Visitors.tsx'
import { BedMap, DischargeLetter, StayPage, WardPage } from './Wards.tsx'
import { WardSetup } from './WardSetup.tsx'
import { Brand, Icon, lineStyle, portalOf, ThemeButton, useAway, useDemo, useHospital, type IconName } from './ui.tsx'

const My = lazy(() => import('./my/My.tsx').then((m) => ({ default: m.My }))) // staff never need it
const page = <K extends keyof typeof import('./Worklists.tsx')>(name: K) => lazy(() => import('./Worklists.tsx').then((m) => ({ default: m[name] as React.ComponentType<{ user: User; watch: number[] }> })))
const report = <K extends keyof typeof import('./Reports.tsx')>(name: K) => lazy(() => import('./Reports.tsx').then((m) => ({ default: m[name] as React.ComponentType<{ watch: number[] }> })))
const OnDuty = page('OnDuty'), Arrivals = page('Arrivals'), Questions = page('Questions'), NursingRound = page('NursingRound'), ResultsInbox = page('ResultsInbox'), Repeats = page('Repeats'), EmergencyBoard = page('EmergencyBoard'), ServiceWork = page('ServiceWork')
const family = <K extends 'Vaccines' | 'Maternity'>(name: K) => lazy(() => import('./Family.tsx').then((m) => ({ default: m[name] })))
const Vaccines = family('Vaccines'), Maternity = family('Maternity')
const CashierBooks = report('CashierBooks'), Machines = report('Machines'), PatientVoice = report('PatientVoice'), AuditTrail = report('AuditTrail')
const CallAmbulance = lazy(() => import('./CallAmbulance.tsx').then((m) => ({ default: m.CallAmbulance }))), FollowAmbulance = lazy(() => import('./CallAmbulance.tsx').then((m) => ({ default: m.FollowAmbulance })))
const SharedRecord = lazy(() => import('./SharedRecord.tsx').then((m) => ({ default: m.SharedRecord })))
const SupplierOrder = lazy(() => import('./SupplierOrder.tsx').then((m) => ({ default: m.SupplierOrder })))
const PublicCredits = () => <Credits demo={useDemo()} />

export function App() {
  const { pathname, hash } = useLocation()
  // A link to a part of the first page works from every page, also while that part is still loading.
  useEffect(() => {
    if (!hash) { window.scrollTo(0, 0); return } // newer browsers return a promise here, which React must not get
    const find = () => document.getElementById(hash.slice(1))?.scrollIntoView()
    find()
    const again = setTimeout(find, 600)
    return () => clearTimeout(again)
  }, [pathname, hash])
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/portals" element={<PortalList />} />
      <Route path="/portal/:key" element={<PortalPage />} />
      <Route path="/developers" element={<ApiDocs />} />
      <Route path="/credits" element={<PublicCredits />} />
      <Route path="/my/*" element={<Suspense fallback={<main className="center"><p>Loading…</p></main>}><My /></Suspense>} />
      <Route path="/referral/:code" element={<PublicLetter />} />
      <Route path="/shared/:code" element={<Suspense fallback={null}><SharedRecord /></Suspense>} />
      <Route path="/ambulance" element={<Suspense fallback={null}><CallAmbulance /></Suspense>} />
      <Route path="/ambulance/:code" element={<Suspense fallback={null}><FollowAmbulance /></Suspense>} />
      <Route path="/supplier-order/:code" element={<Suspense fallback={null}><SupplierOrder /></Suspense>} />
      <Route path="/track/:code" element={<Track />} />
      <Route path="/kiosk/:code" element={<Kiosk />} />
      <Route path="/display/:id" element={<Display />} />
      <Route path="*" element={<Staff />} />
    </Routes>
  )
}

function Staff() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(!!getToken())
  const [error, setError] = useState('')
  const { pathname } = useLocation()
  useEffect(() => {
    if (getToken()) api<User>('/auth/me').then(setUser).catch((e) => setError(e.message)).finally(() => setLoading(false))
    const out = () => setUser(null)
    window.addEventListener('logged-out', out)
    return () => window.removeEventListener('logged-out', out)
  }, [])
  if (loading) return <p className="center">Loading…</p>
  if (!user) return getToken() && error ? <p className="center error" role="alert">{error}</p> : <Navigate to="/portals" replace state={{ from: pathname === '/desk' ? undefined : pathname }} />
  if (user.role === 'patient') return <PatientNotice onLeave={() => { setToken(null); setUser(null) }} />
  if (user.mustSetUp) return <main className="solo"><Brand /><Security onReady={() => api<User>('/auth/me').then(setUser).catch((e) => setError(e.message))} onLogout={() => { logOut('staff'); setUser(null) }} /></main>
  return <InLanguage>{(language, choose) => <Shell user={user} language={language} choose={choose} onLogout={() => { logOut('staff'); setUser(null) }} />}</InLanguage>
}

/** Draws the staff pages again from the start when the language changes, because the words live outside React. */
function InLanguage({ children }: { children: (language: StaffLanguage, choose: (l: StaffLanguage) => void) => ReactNode }) {
  const [language, setLanguage] = useState(staffLanguage), care = useHospital()?.careUrdu ?? false
  speaking.on = language === 'ur'; speaking.care = care // before anything below is drawn
  useEffect(() => {
    speaking.on = language === 'ur'
    const page = document.documentElement
    page.lang = language; page.dir = language === 'ur' ? 'rtl' : 'ltr'
    return () => { speaking.on = false; page.lang = 'en'; page.dir = 'ltr' }
  }, [language])
  return <Fragment key={`${language}${care}`}>{children(language, (l) => { keepLanguage(l); setLanguage(l) })}</Fragment>
}

const PatientNotice = ({ onLeave }: { onLeave: () => void }) => (
  <main className="center"><div><h1>This part is for staff</h1><p>Use the patient app to join a queue.</p><a className="button primary" href="/portal/patient">Open the patient portal</a> <button onClick={onLeave}>Log out</button></div></main>
)

type Jump = { to: string; name: string; group: string }

const STATE: Record<string, string> = { waiting: 'Waiting', called: 'Called now', serving: 'Being seen', skipped: 'Skipped', done: 'Finished', no_show: 'Missed', cancelled: 'Left' }
const toJump = (f: Found): Jump => ({
  to: f.kind === 'ticket' ? `/queue/${f.queueId}?ticket=${f.id}` : `/queue/${f.queueId}?booking=${f.id}`, name: f.name,
  group: `${f.kind === 'ticket' ? `${f.label}, ${STATE[f.status].toLowerCase()}` : `booked ${dayName(f.day!)} at ${f.label}`}, ${f.queue}`,
})

/** Ctrl+K: type part of a patient's name, phone or token, or of a page's name, to go straight there. */
function QuickJump({ places, onClose }: { places: Jump[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [at, setAt] = useState(0)
  useEffect(() => { dialog.current?.showModal() }, [])
  const [people, setPeople] = useState<Jump[]>([])
  const wanted = text.trim()
  useEffect(() => {
    if (wanted.length < 2) return setPeople([])
    let current = true
    const timer = setTimeout(() => { api<Found[]>(`/staff/search?q=${encodeURIComponent(wanted)}`).then((f) => { if (current) setPeople(f.map(toJump)) }).catch(() => { if (current) setPeople([]) }) }, 180)
    return () => { current = false; clearTimeout(timer) }
  }, [wanted])
  const found = [...people, ...places.filter((p) => `${p.name} ${p.group}`.toLowerCase().includes(wanted.toLowerCase()))]
  const go = (p?: Jump) => { if (p) { dialog.current?.close(); navigate(p.to) } }
  return (
    <dialog ref={dialog} className="jump" onClose={onClose} aria-label="Go to">
      <input autoFocus placeholder="Patient name, phone, token or page" role="combobox" aria-expanded="true" aria-controls="places" aria-activedescendant={found[at] && `place-${at}`} value={text}
        onChange={(e) => { setText(e.target.value); setAt(0) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (found.length) setAt((n) => (n + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length) }
          if (e.key === 'Enter') { e.preventDefault(); go(found[at]) }
        }} />
      <ul id="places" role="listbox">{found.map((p, i) => <li key={p.to} id={`place-${i}`} role="option" aria-selected={i === at} onClick={() => go(p)} onPointerMove={() => setAt(i)}><span>{p.name}</span><small>{p.group}</small></li>)}</ul>
      {!found.length && <p>Nothing matches “{text}”.</p>}
    </dialog>
  )
}

function QueuePage({ user }: { user: User }) {
  const id = Number(useParams().id)
  const [search] = useSearchParams()
  return <Console key={id} user={user} id={id} focus={Number(search.get('ticket')) || undefined} />
}

const PAGE_ICON: Record<string, IconName> = {
  '/admin': 'building', '/admin/notices': 'megaphone', '/admin/insights': 'chart', '/admin/money': 'money', '/admin/prices': 'receipt', '/wards': 'bed', '/admin/wards': 'scissors', '/admin/supplies': 'pill', '/admin/messages': 'chat', '/admin/privacy': 'shield', '/admin/system': 'pulse', '/admin/setup': 'gear',
  '/admin/voice': 'heart', '/admin/audit': 'search', '/arrivals': 'calendar', '/questions': 'chat', '/round': 'check', '/results': 'flask', '/repeats': 'pill', '/board': 'siren', '/worklist': 'check', '/books': 'money', '/machines': 'chart', '/on-duty': 'user',
  '/monitors': 'pulse', '/maternity': 'heart', '/vaccines': 'drop', '/theatres': 'scissors', '/rota': 'calendar', '/jobs': 'wrench', '/stock': 'box', '/blood': 'drop', '/ambulances': 'van',
}
function Shell({ user, language, choose, onLogout }: { user: User; language: StaffLanguage; choose: (l: StaffLanguage) => void; onLogout: () => void }) {
  const demo = useDemo()
  const [queues, setQueues] = useState<QueueRef[] | null>(null)
  const hospital = useHospital(), branches = hospital?.branches ?? []
  const [small, setSmall] = useState(() => localStorage.getItem('wayline.menu') === 'small')
  const [open, setOpen] = useState(false)
  const [account, setAccount] = useState(false)
  const menu = useAway(account, () => setAccount(false)), { pathname } = useLocation()
  useEffect(() => { setOpen(false); setAccount(false) }, [pathname])
  const fold = () => { localStorage.setItem('wayline.menu', small ? 'wide' : 'small'); setSmall(!small) }
  const [error, setError] = useState('')
  const [kiosk, setKiosk] = useState('')
  const [jumping, setJumping] = useState(false)
  const online = useOnline()
  const { data: live } = useLive<Department[]>('/departments', queues?.map((q) => q.id) ?? [])
  const nurse = user.role === 'nurse', cashier = user.role === 'cashier', support = user.role === 'support'
  const everywhere = live?.flatMap((d) => d.queues.map((q) => q.id)) ?? []
  const load = async () => nurse || cashier || support ? setQueues([]) : api<QueueRef[]>('/staff/queues').then(setQueues).catch((e) => setError(e.message))
  useEffect(() => { void load() }, [])
  useEffect(() => { if (user.role === 'reception' || user.role === 'admin') api<{ code: string }>('/staff/kiosk').then((k) => setKiosk(k.code)).catch(() => {}) }, [user.role])
  useEffect(() => {
    const press = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!nurse && !cashier && !support && !document.querySelector('dialog[open]')) setJumping(true) } }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [])
  if (!queues) return <p className="center">{error || 'Loading…'}</p>
  const searches = !nurse && !cashier && !support
  const watch = queues.length ? queues.map((q) => q.id) : everywhere
  const item = (to: string, name: string, icon: IconName, count?: number) => <NavLink key={to} to={to} end={to === '/admin'} title={name}><Icon name={icon} /><span>{name}</span>{!!count && <b className="count" aria-label={`${count} waiting`}>{count}</b>}</NavLink>
  const departments = [...new Map(queues.map((q) => [q.departmentId, q])).values()]
  const portal = portalOf(user.portal)!
  // Doctors see the wards. The laboratory and pharmacy don't.
  const works = (kind: string) => user.role === 'staff' && !!live?.some((d) => d.kind === kind && d.queues.some((q) => queues.some((x) => x.id === q.id)))
  const doctor = works('clinic')
  const desk = user.role === 'reception' || user.role === 'admin'
  const waiting = (id: number) => live?.flatMap((d) => d.queues).find((q) => q.id === id)?.waiting
  const may = (p: User['can'][number]) => user.can.includes(p)
  // The first branch is the usual one, so only the others are named.
  const place = (q: QueueRef) => q.branchId !== branches[0]?.id && branches.length > 1 ? `${q.department}, ${branches.find((b) => b.id === q.branchId)?.name}` : q.department
  const pages = user.role === 'admin' ? [['/admin', 'Hospital overview'], ['/admin/notices', 'Notices'], ['/admin/insights', 'Insights'], ['/admin/voice', 'What patients say'], ['/admin/audit', 'Who did what'], ['/admin/money', 'Money'], ['/admin/prices', 'Prices'], ['/wards', 'Beds'], ['/admin/wards', 'Wards and theatres'], ['/admin/supplies', 'Medicines and equipment'], ['/admin/messages', 'Messages and languages'], ['/admin/privacy', 'Records and privacy'], ['/admin/system', 'System health'], ['/admin/setup', 'Hospital setup']]
    : [...(may('insights') ? [['/admin/insights', 'Insights']] : []), ...(may('money') ? [['/admin/money', 'Money']] : [])]
  const wards = nurse || doctor ? [['/wards', 'Beds and patients'], ['/monitors', 'Bedside monitors'], ['/maternity', 'Maternity'], ['/vaccines', 'Child vaccinations'], ['/theatres', 'Operating theatres']] : []
  // The work of this job, first in the menu and on the first page.
  const work = [...(user.role === 'reception' ? [['/arrivals', 'Today’s bookings']] : []), ...(desk ? [['/questions', 'Patient questions']] : []), ...(nurse ? [['/round', 'Your round']] : []), ...(nurse || user.portal === 'emergency' ? [['/board', 'Emergency board']] : []),
    ...(doctor ? [['/results', 'Results to read'], ['/repeats', 'Medicines asked for']] : []), ...(works('lab') ? [['/worklist', 'Tests to do']] : works('imaging') ? [['/worklist', 'Scans to do']] : works('pharmacy') ? [['/worklist', 'Medicines to prepare']] : []), ...(cashier ? [['/books', 'Your books']] : []), ...(support ? [['/machines', 'Machine history']] : [])]
  const house = [['/on-duty', 'Who’s on duty'], ['/rota', 'Rota'], ['/jobs', 'Repairs and cleaning'], ...(user.role === 'admin' || works('pharmacy') ? [['/stock', 'Medicine stock']] : []), ...(works('lab') ? [['/blood', 'Blood bank']] : []), ...(nurse || support || user.role === 'reception' ? [['/ambulances', 'Ambulances']] : [])]
  const places = [{ to: '/home', name: 'Today', group: 'Your portal' }, ...work.map(([to, name]) => ({ to, name, group: 'Your work' })), ...house.map(([to, name]) => ({ to, name, group: 'Hospital' })), ...pages.map(([to, name]) => ({ to, name, group: 'Administration' })), ...wards.map(([to, name]) => ({ to, name, group: 'Wards' })), ...(desk ? [{ to: '/visitors', name: 'Visitor passes', group: 'Entrance' }] : []), ...queues.map((q) => ({ to: `/queue/${q.id}`, name: q.name, group: place(q) })), { to: '/profile', name: 'Your profile', group: 'Your account' },
    ...queues.map((q) => ({ to: `/queue/${q.id}/poster`, name: `${q.name} poster`, group: 'Check-in posters' })), ...departments.map((d) => ({ to: `/display/${d.departmentId}`, name: `${place(d)} screen`, group: 'Waiting-room screens' }))]
  return (
    <div className={`shell${small ? ' small' : ''}${open ? ' open' : ''}`} style={lineStyle(portal.color)}>
      <header className="top">
        <button className="icon burger" aria-expanded={open} aria-controls="side" aria-label={open ? 'Close the menu' : 'Open the menu'} onClick={() => setOpen(!open)}><Icon name={open ? 'close' : 'menu'} /></button>
        <Link to="/home" className="here"><strong>{portal.name}</strong><span>{hospital?.name}</span></Link>
        {searches && <button className="find" onClick={() => setJumping(true)}><Icon name="search" size={18} /><span>Find a patient or page</span><kbd>Ctrl K</kbd></button>}
        <Bell watch={watch} />
        <ThemeButton />
        <div className="menu" ref={menu}>
          <button className="me" aria-expanded={account} aria-label={`${user.name}, your account`} onClick={() => setAccount(!account)}><i>{user.name.replace(/^Dr\. /, '').split(' ').map((w) => w[0]).slice(0, 2).join('')}</i><span>{user.name}</span></button>
          {account && <div className="menu-panel"><Link to="/profile" onClick={() => setAccount(false)}><Icon name="user" />Your profile</Link><Link to="/security" onClick={() => setAccount(false)}><Icon name="shield" />Login security</Link><Link to="/"><Icon name="globe" />Public site</Link><button translate="no" lang={language === 'ur' ? 'en' : 'ur'} onClick={() => choose(language === 'ur' ? 'en' : 'ur')}><Icon name="chat" />{language === 'ur' ? 'English' : 'اردو'}</button><button onClick={onLogout}><Icon name="out" />Log out</button></div>}
        </div>
      </header>
      <nav id="side" aria-label={`${portal.name} portal`}>
        <Link to="/" className="side-brand" aria-label="Wayline home"><Brand /></Link>
        <section>{item('/home', 'Today', 'home')}{nurse && item('/nurse', 'Nurse station', 'pulse')}{cashier && item('/cashier', 'All bills', 'receipt')}{work.map(([to, name]) => item(to, name, PAGE_ICON[to]))}{queues.length > 1 && item('/queues', 'All queues', 'queue', live ? queues.reduce((n, q) => n + (waiting(q.id) ?? 0), 0) : undefined)}</section>
        {pages.length > 0 && <section><h2>{user.role === 'admin' ? 'Administration' : 'Reports'}</h2>{pages.map(([to, name]) => item(to, name, PAGE_ICON[to]))}</section>}
        {wards.length > 0 && <section><h2>Wards</h2>{wards.map(([to, name]) => item(to, name, PAGE_ICON[to]))}</section>}
        {departments.map((d) => (
          <section key={d.departmentId} style={lineStyle(d.color)} className="dept">
            <h2>{place(d)}</h2>
            {queues.filter((q) => q.departmentId === d.departmentId).map((q) => <NavLink key={q.id} to={`/queue/${q.id}`} title={q.name}><i className="dot" /><span>{q.name}</span>{!!waiting(q.id) && <b className="count" aria-label={`${waiting(q.id)} waiting`}>{waiting(q.id)}</b>}</NavLink>)}
            <a href={`/display/${d.departmentId}`} target="_blank" className="quiet" title="Waiting-room screen"><Icon name="screen" size={18} /><span>Waiting-room screen</span></a>
          </section>
        ))}
        {desk && <section><h2>Entrance</h2>{item('/visitors', 'Visitor passes', 'badge')}{kiosk && (branches.length > 1 ? branches.map((b) => <a key={b.id} href={`/kiosk/${kiosk}?branch=${b.id}`} target="_blank" title={`Kiosk, ${b.name}`}><Icon name="screen" /><span>Kiosk, {b.name}</span></a>) : <a href={`/kiosk/${kiosk}`} target="_blank" title="Open the kiosk"><Icon name="screen" /><span>Open the kiosk</span></a>)}</section>}
        <section><h2>Hospital</h2>{house.map(([to, name]) => item(to, name, PAGE_ICON[to]))}</section>
        <button className="fold" onClick={fold} aria-label={small ? 'Widen the menu' : 'Narrow the menu'}><Icon name={small ? 'right' : 'left'} size={18} /><span>Narrow menu</span></button>
      </nav>
      {open && <button className="shade" aria-label="Close the menu" onClick={() => setOpen(false)} />}
      <main {...(language === 'ur' && (PAPERS.test(pathname) || (!speaking.care && CLINICAL.test(pathname))) && { dir: 'ltr', lang: 'en' })}>
        {language === 'ur' && speaking.care && demo && CLINICAL.test(pathname) && !PAPERS.test(pathname) && <p className="urdu-draft" role="note"><span>This Urdu is a draft. A medical translator hasn’t checked it.</span><button onClick={() => choose('en')}>English</button></p>}
        {!online && <p className="offline" role="alert">Connection lost. This page may be out of date until it reconnects.</p>}
        <Suspense fallback={<p>Loading…</p>}><Routes>
          <Route path="/home" element={<Home user={user} watch={watch} places={places} />} />
          <Route path="/profile" element={<Profile user={user} queues={queues} />} />
          <Route path="/queues" element={<QueueList queues={queues} live={live} />} />
          <Route path="/queue/:id" element={<QueuePage user={user} />} />
          <Route path="/queue/:id/poster" element={<Poster />} />
          {nurse && <Route path="/nurse" element={<NurseStation departments={live} />} />}
          {(nurse || user.role === 'staff') && <>
            <Route path="/patient/:file" element={<PatientPage user={user} watch={nurse ? live?.filter((d) => d.kind === 'clinic').flatMap((d) => d.queues.map((q) => q.id)) ?? [] : queues.map((q) => q.id)} />} />
            <Route path="/patient/:file/print/:visit" element={<PrintSummary />} />
          </>}
          {(nurse || user.role === 'staff') && <>
            <Route path="/wards/:id" element={<WardPage user={user} />} />
            <Route path="/stay/:id" element={<StayPage user={user} />} />
            <Route path="/stay/:id/letter" element={<DischargeLetter />} />
            <Route path="/letter/:id" element={<StaffLetter />} />
            <Route path="/maternity" element={<Maternity />} />
            <Route path="/vaccines" element={<Vaccines />} />
            <Route path="/monitors" element={<MonitorBoard />} />
            <Route path="/monitors/:id" element={<MonitorPage />} />
            <Route path="/theatres" element={<DayInTheatre user={user} />} />
          </>}
          {(nurse || user.role === 'staff' || user.role === 'admin') && <Route path="/wards" element={<BedMap user={user} />} />}
          {desk && <Route path="/visitors" element={<Visitors />} />}
          <Route path="/rota" element={<Rota user={user} />} />
          <Route path="/jobs" element={<Upkeep user={user} />} />
          {(user.role === 'staff' || user.role === 'admin') && <><Route path="/stock" element={<StockRoom user={user} />} /><Route path="/stock/orders/:id" element={<StockOrder user={user} />} /></>}
          {user.role === 'staff' && <Route path="/blood" element={<BloodBank />} />}
          {(nurse || support || user.role === 'reception') && <Route path="/ambulances" element={<Ambulances />} />}
          {cashier && <>
            <Route path="/cashier" element={<Cashier watch={everywhere} />} />
            <Route path="/cashier/:id" element={<BillPage watch={everywhere} can={user.can} />} />
            <Route path="/cashier/:id/print" element={<PrintBill />} />
          </>}
          <Route path="/security" element={<Security />} />
          {may('insights') && <Route path="/admin/insights" element={<Insights canPlan={may('rota')} />} />}
          {may('money') && <Route path="/admin/money" element={<MoneyReport watch={everywhere} />} />}
          {user.role === 'admin' && <>
            <Route path="/admin/prices" element={<Prices />} />
            <Route path="/admin/wards" element={<WardSetup />} />
            <Route path="/admin/supplies" element={<Supplies />} />
            <Route path="/admin/messages" element={<Reach watch={everywhere} />} />
            <Route path="/admin" element={<Overview />} />
            <Route path="/admin/notices" element={<NoticeDesk />} />
            <Route path="/admin/privacy" element={<DataPrivacy />} />
            <Route path="/admin/system" element={<System />} />
            <Route path="/admin/setup" element={<Setup onChange={load} />} />
          </>}
          <Route path="/on-duty" element={<OnDuty user={user} watch={watch} />} />
          {desk && <><Route path="/arrivals" element={<Arrivals user={user} watch={everywhere} />} /><Route path="/questions" element={<Questions user={user} watch={watch} />} /></>}
          {nurse && <Route path="/round" element={<NursingRound user={user} watch={watch} />} />}
          {(nurse || user.portal === 'emergency') && <Route path="/board" element={<EmergencyBoard user={user} watch={watch} />} />}
          {user.role === 'staff' && <><Route path="/results" element={<ResultsInbox user={user} watch={watch} />} /><Route path="/repeats" element={<Repeats user={user} watch={watch} />} /><Route path="/worklist" element={<ServiceWork user={user} watch={watch} />} /></>}
          {cashier && <Route path="/books" element={<CashierBooks watch={everywhere} />} />}
          {(support || user.role === 'admin') && <Route path="/machines" element={<Machines watch={watch} />} />}
          {user.role === 'admin' && <><Route path="/admin/voice" element={<PatientVoice watch={watch} />} /><Route path="/admin/audit" element={<AuditTrail watch={watch} />} /></>}
          <Route path="*" element={<Navigate to="/home" replace />} />
        </Routes></Suspense>
      </main>
      {jumping && <QuickJump places={places} onClose={() => setJumping(false)} />}
    </div>
  )
}
