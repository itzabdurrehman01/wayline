import { Devices } from '../Devices.tsx'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { dayName, t, type Language } from '../../../mobile/src/lib/language.ts'
import { alertsOn, canAlert, turnOff, turnOn } from './alerts.ts'
import { ThemeButton, useHospital } from '../ui.tsx'
import { Ask, Choice, dayOf, For, Loading, Page, Panel, Wrong, year } from './parts.tsx'
import { ltr, useMine, useSession, useWork, type Health, type Person } from './session.tsx'

export function Family() {
  const { people, call, select, refresh, member } = useSession(), go = useNavigate()
  const [name, setName] = useState(''), [removing, setRemoving] = useState<Person | null>(null)
  const add = useWork(), remove = useWork()
  return (
    <Page title={t('Family')} about={t('Add a child or a parent to join queues and book for them. Each person gets their own place in line and their own record.')}>
      <ul className="my-people">{people.map((p) => <li key={p.id ?? 'me'} aria-current={p.id === member || undefined}><span className="my-face" aria-hidden="true">{p.name.trim()[0]}</span><div><strong>{p.name}</strong><span className="muted">{p.id === null ? t('You') : t('You look after them')}{p.token && <>{'. '}{t('Token {token} today', { token: ltr(p.token) })}</>}</span></div>
        <div className="acts">{p.id === member ? <em>{t('On screen now')}</em> : <button onClick={() => { select(p.id); go('/my') }}>{t('Show their pages')}</button>}{p.id !== null && <button className="plain" onClick={() => setRemoving(p)} aria-label={t('Remove {name}', { name: p.name })}>{t('Remove')}</button>}</div></li>)}</ul>
      <Panel title={t('Add someone')}><form className="my-form" onSubmit={async (e) => { e.preventDefault(); let id: number | undefined; if (await add.run(async () => { id = (await call<{ id: number }>('/my/people', { name: name.trim() })).id })) { select(id!); go('/my') } }}>
        <label>{t('Their full name')}<input value={name} required minLength={2} maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} dir="auto" /></label><Wrong>{add.error}</Wrong><button className="primary" disabled={add.busy}>{t('Add person')}</button></form></Panel>
      {removing && <Ask title={t('Remove {name}?', { name: removing.name })} yes={t('Remove')} no={t('Keep')} busy={remove.busy} error={remove.error} onClose={() => { setRemoving(null); remove.setError('') }} onYes={() => remove.run(async () => { await call(`/my/people/${removing.id}`, undefined, 'DELETE'); if (member === removing.id) select(null); else await refresh() })}><p>{t('Their past visits stay in your list.')}</p></Ask>}
    </Page>
  )
}

type Question = { id: number; topic: keyof typeof TOPICS; text: string; at: string; answer: string | null; answeredAt: string | null; person: string | null }
const TOPICS = { visit: 'A visit', bill: 'A bill', results: 'Results or medicines', complaint: 'A complaint', thanks: 'Thanks', other: 'Something else' }
export function AskPage() {
  const { call, member, demo } = useSession(), hospital = useHospital()
  const { data, setData, error } = useMine<Question[]>('/my/questions', { person: false })
  const [topic, setTopic] = useState<keyof typeof TOPICS>('visit'), [text, setText] = useState(''), [sent, setSent] = useState(false)
  const { busy, error: wrong, run } = useWork()
  return (
    <Page title={t('Ask the hospital')} about={<><For />{t('Reception reads every message, and the answer appears here.')}</>}>
      {hospital?.emergency && <p className="my-urgent"><span>{t('This isn’t for emergencies. If someone is in danger, call now.')}</span><a href={`tel:${hospital.emergency}`} dir="ltr">{hospital.emergency}</a></p>}
      <div className="my-home">
        <Panel title={t('New message')}><form className="my-form" onSubmit={async (e) => { e.preventDefault(); setSent(false); if (await run(async () => setData(await call<Question[]>('/my/questions', { topic, text: text.trim(), memberId: member })))) { setText(''); setSent(true) } }}>
          <div><b>{t('What is it about?')}</b><Choice label={t('What is it about?')} options={Object.fromEntries(Object.entries(TOPICS).map(([k, v]) => [k, t(v)])) as Record<keyof typeof TOPICS, string>} value={topic} onChange={setTopic} /></div>
          <label>{t('Your message')}<textarea rows={5} value={text} required minLength={5} maxLength={600} onChange={(e) => setText(e.target.value)} dir="auto" /><small>{t('{n} letters left', { n: 600 - text.length })}{demo && `. ${t('This is a public demo, so write only invented details.')}`}</small></label>
          <Wrong>{wrong}</Wrong><p role="status">{sent && t('Sent. We’ll tell you when there’s an answer.')}</p><button className="primary big" disabled={busy}>{t('Send')}</button></form></Panel>
        <Panel title={t('Your messages')}><Wrong>{error}</Wrong>{!data && !error && <Loading />}{data?.length === 0 && <p className="muted">{t('Nothing yet. What you ask and what we answer stays here.')}</p>}
          <ol className="my-thread">{data?.map((q) => <li key={q.id}><p className="said"><small>{t(TOPICS[q.topic])}, {dayName(dayOf(q.at))}{q.person && `, ${q.person}`}</small><span dir="auto">{q.text}</span></p>
            {q.answer ? <p className="answer"><small>{t('The hospital')}, {dayName(dayOf(q.answeredAt!))}</small><span dir="auto">{q.answer}</span></p> : <p className="my-waiting">{t('Waiting for an answer')} <button className="plain" disabled={busy} onClick={() => run(async () => setData(await call<Question[]>(`/my/questions/${q.id}`, undefined, 'DELETE')))}>{t('Take it back')}</button></p>}</li>)}</ol></Panel>
      </div>
    </Page>
  )
}

/** The hospital number as a card to show or print. The square holds the number and nothing else. */
export function Card() {
  const { data, error } = useMine<Health>('/my/health'), hospital = useHospital()
  const [image, setImage] = useState('')
  const number = data?.patient.number
  useEffect(() => { if (number) QRCode.toDataURL(number, { width: 320, margin: 1 }).then(setImage).catch(() => {}) }, [number])
  const allergies = data?.notes.filter((n) => n.kind === 'allergy') ?? [], p = data?.patient
  return (
    <Page title={t('Your hospital card')} about={<><For />{t('Show it at any desk. Staff find your file with the number.')}</>} actions={<button className="primary no-print" disabled={!p} onClick={() => print()}>{t('Print the card')}</button>}>
      <Wrong>{error}</Wrong>{!p && !error && <Loading />}
      {p && <article className="my-card"><header><strong>{hospital && t(hospital.name)}</strong><span>{t('Patient card')}</span></header>
        <div><h2>{p.name}</h2><p className="my-number" dir="ltr">{p.number}</p>
          <dl><div><dt>{t('Date of birth')}</dt><dd>{p.born ? year(p.born) : t('Not added yet')}</dd></div><div><dt>{t('Blood group')}</dt><dd dir="ltr">{p.bloodGroup ?? t('Not known')}</dd></div></dl></div>
        {image && <img src={image} alt={t('QR code of your hospital number')} width="150" height="150" />}
        <p className={allergies.length ? 'allergies' : ''}><b>{t('Allergies')}:</b> <span dir="auto">{allergies.map((a) => a.name).join(', ') || t('None added')}</span></p>
        {hospital?.emergency && <footer>{t('In an emergency')} <b dir="ltr">{hospital.emergency}</b></footer>}</article>}
    </Page>
  )
}

type Saved = { language: string; texts: boolean; phone: string | null; textsOn: boolean; confirming?: string }
type Privacy = { sharing: boolean; keepYears: number | null; choices: { id: number; kind: 'texts' | 'sharing'; given: boolean; at: string }[]; systems: { name: string; at: string; times: number }[] }
export function Settings() {
  const { language, setLanguage, large, setLarge, call, demo, guest, member, leave } = useSession()
  const [saved, setSaved] = useState<Saved | null>(null), [phone, setPhone] = useState(''), [code, setCode] = useState('')
  const [closing, setClosing] = useState(false), [password, setPassword] = useState('')
  const [alerts, setAlerts] = useState<'on' | 'off' | 'blocked'>(() => 'Notification' in window && Notification.permission === 'denied' ? 'blocked' : 'off'), alarm = useWork()
  useEffect(() => { void alertsOn().then((on) => { if (on) setAlerts('on') }) }, [])
  const { data: privacy, setData: setPrivacy, error, load } = useMine<Privacy>('/my/privacy')
  const texts = useWork(), own = useWork(), end = useWork()
  useEffect(() => { call<Saved>('/my/settings').then((s) => { setSaved(s); setPhone(s.phone ?? '') }).catch(() => {}) }, [call])
  const setTexts = (on: boolean) => texts.run(async () => setSaved(await call<Saved>('/my/settings', on ? { texts: true, phone: phone.trim() } : { texts: false }, 'PUT')))
  const copy = () => {
    const tab = window.open('', '_blank') // opened before asking, because browsers block windows that open after a wait
    return own.run(async () => { try { const { link } = await call<{ link: string }>('/my/privacy/copy', {}); if (tab) tab.location.href = link; else location.href = link } catch (e) { tab?.close(); throw e } })
  }
  return (
    <Page title={t('Settings')}>
      <div className="my-cards">
        <Panel title={t('Language')}><Choice label={t('Language')} options={{ en: 'English', ur: 'اردو' } as Record<Language, string>} value={language} onChange={setLanguage} />{language === 'ur' && <p className="muted">{t('The Urdu is a draft and hasn’t been checked by a professional translator.')}</p>}</Panel>
        <Panel title={t('How it looks')}><Choice label={t('Text size')} options={{ normal: t('Normal text'), large: t('Large text') }} value={large ? 'large' : 'normal'} onChange={(v) => setLarge(v === 'large')} /><p className="inline"><ThemeButton />{t('Light or dark')}</p></Panel>
        <Panel title={t('Alerts on this device')}><p>{t('Get told when it’s your turn, even after you close this page.')}</p><Wrong>{alarm.error}</Wrong>
          {!canAlert() ? <p className="muted">{t('This browser can’t show alerts. On an iPhone, add Wayline to your home screen first.')}</p> : alerts === 'on' ? <><p className="ok">{t('Alerts are on.')}</p><button disabled={alarm.busy} onClick={() => void alarm.run(async () => { await turnOff(call); setAlerts('off') })}>{t('Turn off alerts')}</button></>
            : alerts === 'blocked' ? <p className="muted">{t('Your browser blocks alerts from this site. You can allow them in its settings.')}</p>
            : <button disabled={alarm.busy} onClick={() => void alarm.run(async () => setAlerts(await turnOn(call)))}>{t('Turn on alerts')}</button>}</Panel>
        {saved?.textsOn && <Panel title={t('Text messages')}><p>{t('Get a text when your turn is near, when you’re called and about your appointments. Health results are never texted.')}{demo && ` ${t('This is a demo, so no text is really sent.')}`}</p>
          {saved.texts ? <><p>{t('Texts go to {phone}.', { phone: ltr(saved.phone!) })}</p><button disabled={texts.busy} onClick={() => setTexts(false)}>{t('Turn off texts')}</button></>
            : saved.confirming ? <form className="my-form" onSubmit={(e) => { e.preventDefault(); void texts.run(async () => { setSaved(await call<Saved>('/my/settings/confirm', { code: code.trim() })); setCode('') }) }}><p>{t('We sent a code to {phone}. Enter it to turn on texts.', { phone: ltr(saved.confirming) })}</p><label>{t('6-digit code')}<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} minLength={6} required value={code} onChange={(e) => setCode(e.target.value)} dir="ltr" /></label><button className="primary" disabled={texts.busy}>{t('Confirm number')}</button><button type="button" onClick={() => { setCode(''); texts.setError(''); setSaved({ ...saved, confirming: undefined }) }}>{t('Use another number')}</button></form>
            : <form className="my-form" onSubmit={(e) => { e.preventDefault(); void setTexts(true) }}><label>{t('Mobile number')}<input type="tel" autoComplete="tel" required value={phone} placeholder="0300 1234567" onChange={(e) => setPhone(e.target.value)} dir="ltr" /></label><button className="primary" disabled={texts.busy}>{t('Turn on texts')}</button></form>}<Wrong>{texts.error}</Wrong></Panel>}
        <Panel title={t('Where you’re logged in')}><p>{t('If you don’t recognise a device, log it out and change your password.')}</p><Devices who="patient" /></Panel>
        <Panel title={t('Share with other clinics')}><For /><p>{t('Clinics and laboratories connected to this hospital can read this health record only if you allow it. You can stop at any time.')}</p><Wrong>{error}</Wrong>
          {privacy && <><Choice label={t('Share with other clinics')} options={{ yes: t('Allow'), no: t('Don’t allow') }} value={privacy.sharing ? 'yes' : 'no'} onChange={(v) => void own.run(async () => { setPrivacy(await call<Privacy>('/my/privacy', { sharing: v === 'yes', memberId: member }, 'PUT')); await load() })} />
            {privacy.systems.length ? privacy.systems.map((s) => <p key={s.name}>{t('{name} read it, last on {day}', { name: s.name, day: dayName(dayOf(s.at)) })}</p>) : <p className="muted">{t('No other system has read it.')}</p>}
            {privacy.choices.length > 0 && <details><summary>{t('Your choices so far')}</summary><ul className="my-list">{privacy.choices.map((c) => <li key={c.id}><span>{t(c.kind === 'texts' ? 'Text messages' : 'Sharing with other health systems')}: {t(c.given ? 'Yes' : 'No')}</span><span className="muted">{dayName(dayOf(c.at))}</span></li>)}</ul></details>}</>}</Panel>
        <Panel title={t('A copy of everything')}><p>{t('See, print or download what the hospital keeps about you and your family. The link works for 10 minutes.')}</p><button disabled={own.busy} onClick={() => void copy()}>{t('Open my copy')}</button><Wrong>{own.error}</Wrong></Panel>
        <Panel title={t('Close your account')}><p>{t('Your login, contact details, family list and coming appointments are removed. Hospitals must keep health records for some years, so the record of your care stays there without your account.')}{privacy?.keepYears && ` ${t('This hospital erases them {n} years after the last visit.', { n: privacy.keepYears })}`}</p><button className="danger" onClick={() => setClosing(true)}>{t('Close my account')}</button></Panel>
      </div>
      {closing && <Ask title={t('Close your account')} yes={t('Close it for good')} no={t('Keep my account')} busy={end.busy} error={end.error} onClose={() => { setClosing(false); setPassword(''); end.setError('') }} onYes={async () => { const ok = await end.run(() => call('/my/privacy/close', { password })); if (ok) leave(); return ok }}>
        <p>{t('This can’t be undone.')}</p>{!guest && <label>{t('Password')}<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} dir="ltr" /></label>}</Ask>}
    </Page>
  )
}
