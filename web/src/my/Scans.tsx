import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { t } from '../../../mobile/src/lib/language.ts'
import { LetterPaper, Picture, ShareLink, type Letter, type Referral } from '../Scans.tsx'
import { dayOf, Empty, Loading, Page, Panel, Wrong, year } from './parts.tsx'
import { patientToken, useMine, useSession, useWork } from './session.tsx'

type Scan = { id: number; name: string; at: string; status: 'ordered' | 'done'; findings: string; conclusion: string; doneAt: string | null; corrected: boolean; reportedBy: string | null; images: number[]; sample: boolean }
export function MyScans() {
  const { data, error } = useMine<Scan[]>('/my/scans'), { member } = useSession()
  const words = { open: t('Open the picture'), close: t('Close'), light: t('Brightness'), size: t('Size'), swap: t('Swap black and white'), sample: t('Sample drawing'), failed: t('The picture didn’t load. Try again later.') }
  if (!data) return <><Wrong>{error}</Wrong>{!error && <Loading />}</>
  if (!data.length) return <Empty title={t('No scans yet.')}><p>{t('When a doctor orders an X-ray or a scan, its report and pictures appear here.')}</p></Empty>
  return <><p className="muted">{t('Your doctor explains what a scan means for you. If you’re worried, ask at your next visit.')}</p>
    <div className="my-cards">{data.map((s) => <Panel key={s.id} title={t(s.name)} more={<span className="muted">{year(dayOf(s.doneAt ?? s.at))}</span>}>
      {s.status === 'ordered' ? <p>{t('Not done yet. The report appears here as soon as it’s ready.')}</p> : <>
        <p dir="auto"><strong>{s.conclusion}</strong></p><p dir="auto">{s.findings}</p>
        {s.images.length > 0 && <div className="scan-pictures">{s.images.map((i) => <Picture key={i} path={`/my/scans/${s.id}/images/${i}${member ? `?member=${member}` : ''}`} name={t(s.name)} sample={s.sample} token={patientToken()} words={words} />)}</div>}
        <p className="muted">{t('Written by {name}', { name: s.reportedBy ?? '' })}{s.corrected && `. ${t('This report was corrected.')}`}</p></>}</Panel>)}</div></>
}

export function MyLetters() {
  const { data, error, load } = useMine<Referral[]>('/my/letters'), { call, member } = useSession(), work = useWork()
  const [link, setLink] = useState<{ id: number; url: string } | null>(null)
  if (!data) return <><Wrong>{error}</Wrong>{!error && <Loading />}</>
  if (!data.length) return <Empty title={t('No letters yet.')}><p>{t('When a doctor sends you to another hospital, the letter appears here.')}</p></Empty>
  return <><Wrong>{work.error}</Wrong><p className="muted">{t('These letters go with you to another hospital. You decide whether their link stays open.')}</p>
    <div className="my-cards">{data.map((r) => <Panel key={r.id} title={r.hospital} more={<span className="muted">{year(dayOf(r.at))}</span>}>
      <p dir="auto"><strong>{r.department}</strong><br />{r.reason}</p>
      {r.reply && <blockquote><strong>{t('Reply from {name}', { name: r.repliedBy! })}</strong><p dir="auto">{r.reply}</p></blockquote>}
      <p className="muted">{r.stopped || r.expired ? t('The link is closed. Nobody can open it.') : t('Whoever has the link can read it until {day}.', { day: year(dayOf(r.openUntil)) })}</p>
      {link?.id === r.id && <ShareLink link={link.url} words={{ about: t('Give this link only to the hospital you’re going to. It’s shown only now.'), copy: t('Copy the link'), copied: t('Copied') }} />}
      <div className="acts"><Link className="button" to={`/my/letters/${r.id}`}>{t('Read the letter')}</Link><button disabled={work.busy} onClick={() => work.run(async () => { setLink({ id: r.id, url: (await call<{ link: string }>(`/my/letters/${r.id}/link`, { memberId: member })).link }); await load() })}>{t('Make a new link')}</button>
        {!r.stopped && !r.expired && <button className="plain" disabled={work.busy} onClick={() => work.run(async () => { await call(`/my/letters/${r.id}/stop`, { memberId: member }); setLink(null); await load() })}>{t('Close the link')}</button>}</div></Panel>)}</div></>
}
export function MyLetter() {
  const { data, error } = useMine<Letter>(`/my/letters/${useParams().id}`)
  return <Page title={t('Letter to another hospital')} actions={<><Link className="button no-print" to="/my/record/letters">{t('All letters')}</Link><button className="primary no-print" onClick={() => print()}>{t('Print')}</button></>}><Wrong>{error}</Wrong>{!data && !error && <Loading />}{data && <LetterPaper l={data} />}</Page>
}
