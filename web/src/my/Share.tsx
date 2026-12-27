// A private link that shows this record to a doctor somewhere else, for as long as the patient chooses.
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { dayName, t } from '../../../mobile/src/lib/language.ts'
import { ShareLink } from '../Scans.tsx'
import { Choice, clock, dayOf, For, Loading, Page, Panel, Wrong } from './parts.tsx'
import { ltr, useMine, useSession, useWork } from './session.tsx'

type Shared = { id: number; shownTo: string; at: string; openUntil: string; opens: number; openedAt: string | null; open: boolean }
const when = (at: string) => `${dayName(dayOf(at))} ${ltr(clock(at))}`
export function Share() {
  const { call, member } = useSession(), { data, setData, error, load } = useMine<Shared[]>('/my/shares'), work = useWork()
  const [shownTo, setShownTo] = useState(''), [hours, setHours] = useState<'1' | '24' | '168'>('24'), [link, setLink] = useState(''), [image, setImage] = useState('')
  useEffect(() => { setImage(''); if (link) QRCode.toDataURL(link, { width: 360, margin: 1 }).then(setImage).catch(() => {}) }, [link])
  return <Page title={t('Show your record to a doctor')} about={<><For />{t('Seeing someone at another hospital? They can read your record from a link, without an account.')}</>}>
    <div className="my-home"><div>
      <Panel title={t('Make a link')} className="lined"><form className="my-form" onSubmit={(e) => { e.preventDefault(); void work.run(async () => { setLink((await call<{ link: string }>('/my/shares', { shownTo: shownTo.trim(), hours: Number(hours), memberId: member })).link); setShownTo(''); void load() }) }}>
        <label>{t('Who is it for?')}<input value={shownTo} required minLength={2} maxLength={80} onChange={(e) => setShownTo(e.target.value)} placeholder={t('For example: Dr. Asad, City Hospital')} dir="auto" /></label>
        <div><b>{t('How long should it work?')}</b><Choice label={t('How long should it work?')} options={{ 1: t('1 hour'), 24: t('1 day'), 168: t('7 days') }} value={hours} onChange={setHours} /></div>
        <Wrong>{work.error}</Wrong><button className="primary big" disabled={work.busy}>{t('Make the link')}</button></form>
        {link && <div className="my-made">{image && <img src={image} width="180" height="180" alt={t('QR code of the link')} />}<div><ShareLink link={link} words={{ about: t('They can scan the square from your screen, or open the link. For safety, it’s shown only now.'), copy: t('Copy the link'), copied: t('Copied') }} /></div></div>}</Panel>
      <Panel title={t('Links you made')}><Wrong>{error}</Wrong>{!data && !error && <Loading />}{data?.length === 0 && <p className="muted">{t('None yet.')}</p>}
        <ul className="my-list">{data?.map((s) => <li key={s.id}><div><strong dir="auto">{s.shownTo}</strong><span className="muted">{s.open ? t('Works until {time}', { time: when(s.openUntil) }) : t('Ended')}</span><span>{s.opens ? t(s.opens > 1 ? 'Opened {n} times, last {time}' : 'Opened once, {time}', { n: s.opens, time: when(s.openedAt!) }) : t('Not opened yet')}</span></div>
          {s.open && <button disabled={work.busy} aria-label={`${t('Stop')}: ${s.shownTo}`} onClick={() => void work.run(async () => { setData(await call<Shared[]>(`/my/shares/${s.id}/stop`, { memberId: member })); setLink('') })}>{t('Stop')}</button>}</li>)}</ul></Panel></div>
      <aside><Panel title={t('What they can read')}><ul className="my-ticks">{['Name, age, blood group and hospital number', 'Allergies, long-term conditions and medicines', 'Test and scan results, and what doctors found', 'Your latest readings from home'].map((x) => <li key={x}>{t(x)}</li>)}</ul>
        <p>{t('They can’t change anything. Your phone number, bills and messages aren’t shown.')}</p><p className="muted">{t('Anyone who has the link can open it, so send it only to the person it’s for. We tell you the first time it’s opened.')}</p></Panel></aside></div>
  </Page>
}
