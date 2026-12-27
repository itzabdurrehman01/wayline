// The patient's own website: a full page on a computer, and a bar of tabs under the thumb on a phone.
import { useCallback, useState } from 'react'
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router'
import { t } from '../../../mobile/src/lib/language.ts'
import { Brand, Icon, lineStyle, ThemeButton, useAway, useHospital, type IconName } from '../ui.tsx'
import { AskPage, Card, Family, Settings } from './Account.tsx'
import { Appointments, Book, Doctors } from './Doctors.tsx'
import { HomePage } from './HomePage.tsx'
import { BillPage, Bills, Prices } from './Money.tsx'
import { RecordPage, VisitPage } from './Record.tsx'
import { MyLetter } from './Scans.tsx'
import { Share } from './Share.tsx'
import { Which } from './Which.tsx'
import { patientToken, SessionProvider, useSession } from './session.tsx'
import { VideoVisit } from './Video.tsx'
import './my.css'

const MAIN: [string, IconName, string][] = [['/my', 'home', 'Home'], ['/my/doctors', 'stethoscope', 'Find a doctor'], ['/my/appointments', 'calendar', 'Appointments'], ['/my/record', 'pulse', 'Health record'], ['/my/bills', 'receipt', 'Bills'], ['/my/ask', 'chat', 'Ask us']]
const MORE: [string, IconName, string][] = [['/my/family', 'heart', 'Family'], ['/my/card', 'badge', 'Your hospital card'], ['/my/share', 'globe', 'Show your record to a doctor'], ['/my/prices', 'money', 'What things cost'], ['/my/settings', 'gear', 'Settings']]

export function My() {
  const go = useNavigate()
  const out = useCallback(() => go('/portal/patient', { replace: true }), [go])
  return patientToken() ? <SessionProvider onOut={out}><Frame /></SessionProvider> : <Navigate to="/portal/patient" replace />
}

function Frame() {
  const { language, member, visit, online, alert, dismiss, demo } = useSession()
  const saved = (useLocation().state as { saved?: string } | null)?.saved
  // Where each kind of news is read.
  const ABOUT: Record<string, string> = { answered: '/my/ask', repeatReady: '/my/record/medicines', repeatRefused: '/my/record/medicines', result: '/my/record/results', corrected: '/my/record/results', reminder: '/my/appointments', vaccine: '/my/record/vaccines', letters: '/my/record/letters', doses: '/my', earlier: '/my/appointments', recordOpened: '/my/share' }
  return (
    <div className="my" lang={language} dir={language === 'ur' ? 'rtl' : 'ltr'}>
      <a className="my-skip" href="#page">{t('Skip to the page')}</a>
      <Top />
      {demo && <p className="my-strip">{t('A demo hospital with invented people. Please don’t enter real details.')}</p>}
      {!online && <p className="offline" role="alert">{t('You’re offline. Your place is safe, but this may be out of date.')}</p>}
      <div role="alert">{alert && <p className="my-alert"><Icon name="bell" /><span><strong>{alert.title}</strong>{alert.body}</span><Link to={ABOUT[alert.about ?? ''] ?? '/my'} className="button" onClick={dismiss}>{t('See it')}</Link><button className="icon" onClick={dismiss} aria-label={t('Close')}><Icon name="close" size={18} /></button></p>}</div>
      {/* Starting the pages again for each person means one person's answer never shows under another's name. */}
      <Routes key={member ?? 'me'}>
        <Route index element={<HomePage />} />
        <Route path="doctors" element={<Doctors />} />
        <Route path="book/:id" element={<Book />} />
        <Route path="appointments" element={<Appointments saved={saved} />} />
        <Route path="record" element={<Navigate to="/my/record/overview" replace />} />
        <Route path="record/:part" element={<RecordPage />} />
        <Route path="letters/:id" element={<MyLetter />} />
        <Route path="visits/:id" element={<VisitPage />} />
        <Route path="bills" element={<Bills />} />
        <Route path="bills/:id" element={<BillPage />} />
        <Route path="prices" element={<Prices />} />
        <Route path="family" element={<Family />} />
        <Route path="ask" element={<AskPage />} />
        <Route path="which" element={<Which />} />
        <Route path="share" element={<Share />} />
        <Route path="card" element={<Card />} />
        <Route path="video" element={<VideoVisit />} />
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/my" replace />} />
      </Routes>
      <Foot />
      <nav className="my-bar" aria-label={t('Main')}>{MAIN.slice(0, 5).map(([to, icon, name]) => <NavLink key={to} to={to} end={to === '/my'}><Icon name={icon} />{t(({ 'Find a doctor': 'Doctors', Appointments: 'Booked', 'Health record': 'Record' } as Record<string, string>)[name] ?? name)}{to === '/my' && visit?.active && <b className="my-dot" />}</NavLink>)}</nav>
    </div>
  )
}

function Top() {
  const { people, member, person, select, visit, language, setLanguage, leave, me } = useSession()
  const [open, setOpen] = useState(false)
  const menu = useAway(open, () => setOpen(false)), step = visit?.active
  const link = ([to, icon, name]: [string, IconName, string]) => <NavLink key={to} to={to} end={to === '/my'} onClick={() => setOpen(false)}><Icon name={icon} size={20} />{t(name)}</NavLink>
  return (
    <header className="my-top">
      <Link to="/my" aria-label={t('Home')}><Brand /></Link>
      <nav aria-label={t('Main')}>{MAIN.map(([to, , name]) => <NavLink key={to} to={to} end={to === '/my'}>{t(name)}</NavLink>)}</nav>
      {step && <Link to="/my" className={`my-live ${step.status}`} style={lineStyle(step.color)} aria-label={t('Token {token} today', { token: step.token })}><i /><b dir="ltr">{step.token}</b></Link>}
      {people.length > 1 && <label className="my-who"><span className="sr">{t('Whose pages to show')}</span><select value={member ?? ''} onChange={(e) => select(Number(e.target.value) || null)}>{people.map((p) => <option key={p.id ?? ''} value={p.id ?? ''}>{p.id === null ? t('Me') : p.name}{p.token ? ` (${p.token})` : ''}</option>)}</select></label>}
      <button className="my-language" lang={language === 'ur' ? 'en' : 'ur'} onClick={() => setLanguage(language === 'ur' ? 'en' : 'ur')}>{language === 'ur' ? 'English' : 'اردو'}</button>
      <ThemeButton />
      <div className="my-menu" ref={menu}>
        <button className="my-face" aria-expanded={open} aria-label={t('Your account')} onClick={() => setOpen(!open)}>{person.trim()[0]}</button>
        {open && <nav aria-label={t('Your account')}><p><strong>{me.name}</strong>{!me.email.endsWith('.invalid') && <span dir="ltr">{me.email}</span>}</p><div className="my-menu-main">{MAIN.map(link)}</div>{MORE.map(link)}<a href="/app/"><Icon name="phone" size={20} />{t('Open the phone app')}</a><button onClick={leave}><Icon name="out" size={20} />{t('Log out')}</button></nav>}
      </div>
    </header>
  )
}

function Foot() {
  const h = useHospital()
  return <footer className="my-foot"><Brand />{h && <p><strong>{t(h.name)}</strong>{t(h.address)}</p>}<nav aria-label={t('More')}>{MORE.map(([to, , name]) => <Link key={to} to={to}>{t(name)}</Link>)}<Link to="/">{t('Hospital website')}</Link></nav></footer>
}
