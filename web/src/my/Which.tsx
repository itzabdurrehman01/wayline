// "Which doctor do I need?" Danger first, then who it's for, then the main problem. A guide, never a diagnosis.
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { t } from '../../../mobile/src/lib/language.ts'
import { Icon, useHospital, type IconName } from '../ui.tsx'
import { canJoin, clinics, DoctorCard, useDoctors } from './Doctors.tsx'
import { Loading, Page, Panel, Wrong } from './parts.tsx'

const DANGER = ['Chest pain or pressure', 'Trouble breathing', 'Bleeding that won’t stop', 'A drooping face, a weak arm, or trouble speaking', 'Fainted, very drowsy, or can’t be woken', 'A fit', 'Poison, a snake bite or a bad burn', 'In pregnancy: bleeding, a severe headache or strong pain', 'A fever in a baby under three months']
type Kind = 'general' | 'heart' | 'children' | 'bones' | 'skin' | 'eyes' | 'ears' | 'women' | 'teeth'
/** How a clinic's own description shows what it treats. */
const FINDS: Record<Kind, RegExp> = { general: /general|family|medicine|physician/i, heart: /heart|cardi/i, children: /child|paed|pedia/i, bones: /bone|ortho|joint/i, skin: /skin|derma/i, eyes: /eye|ophth/i, ears: /ear|ent\b|throat/i, women: /women|gyn|obst|matern/i, teeth: /teeth|dent/i }
const PROBLEMS: [string, Kind, IconName][] = [['Fever, cough or flu', 'general', 'pulse'], ['Stomach pain or vomiting', 'general', 'drop'], ['Sugar or blood pressure', 'general', 'stethoscope'], ['Fast heartbeat or swollen legs', 'heart', 'heart'], ['Bones, joints or an old injury', 'bones', 'user'], ['Skin or hair', 'skin', 'shield'], ['Eyes', 'eyes', 'search'], ['Ears, nose or throat', 'ears', 'bell'], ['Pregnancy or women’s health', 'women', 'heart'], ['Teeth', 'teeth', 'plus' as IconName], ['Something else', 'general', 'chat']]

export function Which() {
  const [step, setStep] = useState<'danger' | 'now' | 'who' | 'problem' | 'answer'>('danger'), [child, setChild] = useState(false), [picked, setPicked] = useState<Kind>('general')
  const hospital = useHospital(), { departments, error, branch } = useDoctors(), head = useRef<HTMLHeadingElement>(null), first = useRef(true)
  useEffect(() => { if (first.current) first.current = false; else head.current?.focus() }, [step]) // the question changes without a new page
  const kind = child && picked === 'general' ? 'children' : picked
  const all = clinics(departments, branch?.id), found = all?.filter(({ q }) => FINDS[kind].test(q.detail)) ?? [], general = all?.filter(({ q }) => FINDS[child ? 'children' : 'general'].test(q.detail)) ?? []
  const list = (found.length ? found : general).sort((a, b) => Number(canJoin(b)) - Number(canJoin(a)) || a.q.wait.high - b.q.wait.high)
  const back = (to: typeof step) => <button className="plain" onClick={() => setStep(to)}>{t('Go back')}</button>
  const title = (words: string) => <h2 ref={head} tabIndex={-1}>{t(words)}</h2>
  return <Page title={t('Which doctor do I need?')} about={t('Three short questions. Nothing you choose is saved.')}>
    {step === 'danger' && <section className="my-triage signs">{title('Is any of this happening now?')}<ul>{DANGER.map((d) => <li key={d}><Icon name="siren" size={20} />{t(d)}</li>)}</ul><div className="acts"><button className="big my-red" onClick={() => setStep('now')}>{t('Yes, one of these')}</button><button className="primary big" onClick={() => setStep('who')}>{t('No, none of these')}</button></div></section>}
    {step === 'now' && <section className="my-triage now" role="alert">{title('Don’t wait for a token')}<p>{t('Call an ambulance, or come straight to Emergency. It’s open day and night, and the sickest people are seen first.')}</p>
      <div className="acts">{hospital?.emergency && <a className="button big" href={`tel:${hospital.emergency}`}><Icon name="phone" />{t('Call')} <b dir="ltr">{hospital.emergency}</b></a>}{hospital?.ambulancePage && <a className="button" href="/ambulance">{t('Can’t call? Ask for an ambulance here')}</a>}</div>{back('danger')}</section>}
    {step === 'who' && <section className="my-triage">{title('Who is it for?')}<div className="my-options"><button onClick={() => { setChild(false); setStep('problem') }}><Icon name="user" size={28} />{t('An adult')}</button><button onClick={() => { setChild(true); setStep('problem') }}><Icon name="heart" size={28} />{t('A child under 14')}</button></div>{back('danger')}</section>}
    {step === 'problem' && <section className="my-triage">{title('What’s the main problem?')}<div className="my-options">{PROBLEMS.filter(([, k]) => !child || k !== 'women').map(([name, k, icon]) => <button key={name} onClick={() => { setPicked(k); setStep('answer') }}><Icon name={icon} size={24} />{t(name)}</button>)}</div>{back('who')}</section>}
    {step === 'answer' && <section className="my-part">{title(found.length ? 'These doctors can help' : 'Start with these doctors')}
      {!found.length && departments && <p>{t('This branch has no clinic just for that. A doctor here can examine you and send you to the right place.')}</p>}<Wrong>{error}</Wrong>{!departments && !error && <Loading />}
      <ul className="my-doctors">{list.map(({ d, q }) => <DoctorCard key={q.id} department={d} queue={q} />)}</ul>
      <Panel title={t('Before you decide')}><p>{t('This is a guide, not a diagnosis. If you get worse while you wait, tell the staff or call an ambulance.')}</p><p className="acts"><Link className="button" to="/my/ask">{t('Ask the hospital')}</Link><Link className="button" to="/my/doctors">{t('See every doctor')}</Link><button onClick={() => setStep('danger')}>{t('Start again')}</button></p></Panel></section>}
  </Page>
}
