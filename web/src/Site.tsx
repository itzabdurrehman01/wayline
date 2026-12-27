// What every public page shares: the notice tape, the bar on top and the foot of the page.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { getToken, type Department } from './api.ts'
import { Brand, calm, Icon, PORTALS, ThemeButton, useAway, useHospital, useNames, type Hospital, type Notice } from './ui.tsx'

/** Notices run past like a news tape. It stops under a finger, under the mouse, for the keyboard, and for good with its button. */
export function Tape({ notices, names = {} }: { notices: Notice[]; names?: Record<string, string> }) {
  const [still, setStill] = useState(calm)
  if (!notices.length) return null
  const urgent = notices.some((n) => n.level === 'urgent')
  const list = (copy: boolean) => (
    <ul aria-hidden={copy || undefined}>{notices.map((n) => <li key={n.id} className={n.level}>{n.level !== 'info' && <b>{n.level === 'urgent' ? 'Urgent' : 'Important'}</b>}{n.text}{names[n.text] && <span lang="ur" dir="rtl">{names[n.text]}</span>}</li>)}</ul>
  )
  return (
    <aside className={`tape${still ? ' still' : ''}`} aria-label="Hospital notices">
      <p className={urgent ? 'urgent' : ''}><Icon name="megaphone" size={18} /><span>Notices</span></p>
      <div className="tape-window" tabIndex={0}><div className="tape-run" style={{ animationDuration: `${Math.max(24, notices.reduce((n, x) => n + x.text.length + (names[x.text]?.length ?? 0), 0) / 7)}s` }}>{list(false)}{!still && list(true)}</div></div>
      <button className="round" onClick={() => setStill(!still)} aria-label={still ? 'Let the notices move' : 'Stop the notices'}><Icon name={still ? 'play' : 'pause'} size={16} /></button>
    </aside>
  )
}

const LINKS = [['/#services', 'Doctors today'], ['/#inside', 'Inside the hospital'], ['/#visit', 'Your visit'], ['/#monitors', 'Safer wards'], ['/portals', 'Portals']]
export function SiteBar({ hospital, over = false }: { hospital: Hospital | null; over?: boolean }) {
  const [open, setOpen] = useState(false)
  const [low, setLow] = useState(false)
  const menu = useAway(open, () => setOpen(false))
  const mark = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!mark.current) return
    const seen = new IntersectionObserver(([e]) => setLow(!e.isIntersecting))
    seen.observe(mark.current)
    return () => seen.disconnect()
  }, [])
  const link = ([to, name]: string[]) => to.startsWith('/#') ? <a key={to} href={to} onClick={() => setOpen(false)}>{name}</a> : <Link key={to} to={to} onClick={() => setOpen(false)}>{name}</Link>
  return (
    <>
      <span ref={mark} className="bar-mark" />
      <header className={`site-bar${over && !low && !open ? ' over' : ''}`} ref={menu as React.RefObject<HTMLElement & HTMLDivElement>}>
        <Link to="/" aria-label="Wayline home"><Brand /></Link>
        <nav aria-label="Main">{LINKS.map(link)}</nav>
        {hospital?.emergency && <a className="sos" href={`tel:${hospital.emergency}`} aria-label={`Call ${hospital.emergency} for an ambulance`}><Icon name="phone" size={18} /><span>Ambulance</span><b>{hospital.emergency}</b></a>}
        <ThemeButton />
        <Link to={getToken() ? '/home' : '/portals'} className="button primary log-in">{getToken() ? 'Your desk' : 'Log in'}</Link>
        <button className="icon burger" aria-expanded={open} aria-controls="site-menu" aria-label={open ? 'Close the menu' : 'Open the menu'} onClick={() => setOpen(!open)}><Icon name={open ? 'close' : 'menu'} /></button>
        {open && <nav id="site-menu" className="site-menu" aria-label="Menu">{LINKS.map(link)}<div><ThemeButton /><span>Light or dark</span></div><Link to={getToken() ? '/home' : '/portals'} className="button primary big">{getToken() ? 'Your desk' : 'Log in'}</Link></nav>}
      </header>
    </>
  )
}

export function SiteFoot({ hospital, names, departments, demo }: { hospital: Hospital | null; names: Record<string, string>; departments?: Department[] | null; demo: boolean }) {
  const here = hospital?.branches[0]?.id
  return (
    <footer className="site-foot">
      <div className="foot-call">
        <p><strong>In an emergency, don’t wait for a token.</strong> Come straight to the Emergency door, day or night.</p>
        {hospital?.emergency && <a className="button" href={`tel:${hospital.emergency}`}><Icon name="phone" />Call {hospital.emergency}</a>}
        {hospital?.ambulancePage && <Link className="foot-ask" to="/ambulance">Can’t call? Ask for an ambulance here</Link>}
      </div>
      <div className="foot-parts">
        <address><Brand />{hospital && <><strong>{hospital.name}</strong>{names[hospital.name] && <strong lang="ur" dir="rtl">{names[hospital.name]}</strong>}
          {hospital.branches.length > 1 ? hospital.branches.map((b) => <span key={b.id}>{b.name}: {b.address}{b.phone && <><br /><a href={`tel:${b.phone.replace(/\s/g, '')}`}>{b.phone}</a></>}</span>) : <span>{hospital.address}<br /><a href={`tel:${hospital.phone.replace(/\s/g, '')}`}>{hospital.phone}</a></span>}</>}</address>
        <nav aria-label="For patients"><h2>For patients</h2><Link to="/portal/patient">Take a token</Link><Link to="/portal/patient">Book a doctor</Link><Link to="/portal/patient">See your results</Link><a href="/#services">Who you can see today</a>{demo && <Link to="/tour">A visit, step by step</Link>}</nav>
        {!!departments?.length && <div><h2>Departments</h2>{departments.filter((d) => d.branchId === here).map((d) => <p key={d.id}>{d.name}<small>{d.location}</small></p>)}</div>}
        <nav aria-label="For staff" className="foot-staff"><h2>For staff</h2>{PORTALS.slice(1).map((p) => <Link key={p.key} to={`/portal/${p.key}`}>{p.name}</Link>)}</nav>
      </div>
      <div className="foot-end">
        <p>{demo ? 'A portfolio project. The hospital, its staff and its patients are invented, so please don’t enter real details.' : `Times are for Pakistan. ${hospital?.name ?? ''}`}</p>
        <Link to="/credits">Photos and credits</Link><Link to="/developers">API</Link><a href="https://github.com/itzabdurrehman01/wayline" target="_blank" rel="noreferrer">Source code</a>
      </div>
    </footer>
  )
}

/** The bar and foot around a smaller public page. */
export function SitePage({ children, demo }: { children: ReactNode; demo: boolean }) {
  const hospital = useHospital(), names = useNames()
  return <div className="site"><Tape notices={hospital?.notices ?? []} names={names} /><SiteBar hospital={hospital} />{children}<SiteFoot hospital={hospital} names={names} demo={demo} /></div>
}

const PHOTOS = [
  ['Nishtar Hospital, Multan', 'QamarHafeez', 'https://commons.wikimedia.org/w/index.php?curid=53579888', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/'],
  ['Aga Khan University Hospital, Karachi', 'khadim-un-nabi Rao', 'https://commons.wikimedia.org/w/index.php?curid=61015370', 'CC BY-SA 3.0', 'https://creativecommons.org/licenses/by-sa/3.0/'],
  ['Services Hospital, Lahore', 'S.M. Samee', 'https://commons.wikimedia.org/w/index.php?curid=39852521', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/'],
]
export const Credits = ({ demo }: { demo: boolean }) => (
  <SitePage demo={demo}><main className="credits"><h1>Photos and credits</h1>
    <p>These real hospitals are pictured to show the country this is made for. None of them runs, uses or endorses Wayline.</p>
    <ul>{PHOTOS.map(([name, by, page, licence, terms]) => <li key={name}><strong>{name}</strong><span>Photo by {by}, on <a href={page}>Wikimedia Commons</a>, under <a href={terms}>{licence}</a>. Cropped, resized and tinted.</span></li>)}</ul>
    <h2>Bedside monitors</h2><p>The engine that judges readings is a port of <a href="https://github.com/muhmmadalikhan94/vitalwatch">VitalWatch</a> by Muhammad Ali Khan, under the MIT licence. It learned from simulated patients only. It is not a medical device.</p>
    <h2>Letters</h2><p>Plus Jakarta Sans by Tokotype, and Noto Nastaliq Urdu by Google, both under the SIL Open Font License.</p>
  </main></SitePage>
)
