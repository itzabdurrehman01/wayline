// Small pieces every patient page uses.
import { useEffect, useRef, type ReactNode } from 'react'
import { dayName, isUrdu, t } from '../../../mobile/src/lib/language.ts'
import { ltr, useSession, type Arrival, type Health, type Step, type Visit, type Wait } from './session.tsx'

export const year = (day: string) => `${dayName(day, false)} ${day.slice(0, 4)}`
export const dayOf = (at: string) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
export const clock = (at: string) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
export const waitWords = ({ low, high }: Wait) => low < 5 ? t('Up to {n} min', { n: high }) : low >= high ? t('About {n} min', { n: high }) : t('About {a} to {b} min', { a: low, b: high })
/** What to tell patients about the doctor, or null for a lab or pharmacy. */
export const arrivalWords = (a: Arrival | null) => !a ? null : a.arrived ? t('The doctor is here') : a.lateMinutes ? t('The doctor is running about {n} min late', { n: a.lateMinutes })
  : a.opens ? t('The doctor isn’t here yet. Hours today: {a} to {b}', { a: a.opens, b: a.closes! }) : t('The doctor isn’t here yet')

export const numbers = (usual: string): [number, number] | undefined => { const m = usual.match(/^([\d.]+) to ([\d.]+)$/); return m ? [Number(m[1]), Number(m[2])] : undefined }
/** `facts` are the page's own headline numbers, and `band` sits under the title on the dark tiles. */
export function Page({ title, about, actions, facts, band, children }: { title: string; about?: ReactNode; actions?: ReactNode; facts?: [name: string, value: ReactNode, mark?: boolean][]; band?: ReactNode; children: ReactNode }) {
  useEffect(() => { document.title = `${title} | Wayline`; return () => { document.title = 'Wayline' } }, [title])
  return <main className="my-page" id="page"><header className="my-title"><div><h1>{title}</h1>{about && <p>{about}</p>}</div>{actions && <div className="acts">{actions}</div>}
    {!!facts?.length && <dl className="my-headline">{facts.map(([name, value, mark]) => <div key={name} className={mark ? 'mark' : ''}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}{band}</header><div className="my-body">{children}</div></main>
}
export const Panel = ({ title, more, className = '', children }: { title: string; more?: ReactNode; className?: string; children: ReactNode }) => (
  <section className={`my-panel ${className}`}><header><h2>{title}</h2>{more}</header>{children}</section>
)
export const Wrong = ({ children }: { children: string }) => children ? <p className="error" role="alert">{children}</p> : null
export const Loading = () => <div className="skeleton" role="status" aria-label={t('Loading…')} />
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="my-empty"><strong>{title}</strong>{children}</div>
export const Choice = <T extends string>({ label, options, value, onChange }: { label: string; options: Record<T, string>; value: T | null; onChange: (v: T) => void }) => (
  <div className="segments" role="group" aria-label={label}>{(Object.keys(options) as T[]).map((k) => <button type="button" key={k} aria-pressed={value === k} onClick={() => onChange(k)}>{options[k]}</button>)}</div>
)

/** A question before something that can't be taken back. */
export function Ask({ title, yes, no = t('Go back'), busy, error, onYes, onClose, children }: { title: string; yes: string; no?: string; busy: boolean; error: string; onYes: () => Promise<unknown>; onClose: () => void; children?: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => { box.current?.showModal() }, [])
  return (
    <dialog ref={box} onClose={onClose} aria-labelledby="ask-title"><form onSubmit={async (e) => { e.preventDefault(); if (await onYes()) box.current?.close() }}>
      <h2 id="ask-title">{title}</h2>{children}<Wrong>{error}</Wrong>
      <div className="dialog-actions"><button type="button" onClick={() => box.current?.close()}>{no}</button><button className="primary" disabled={busy}>{yes}</button></div>
    </form></dialog>
  )
}

export function headline(step: Step): [string, string] {
  if (step.byVideo && step.status !== 'skipped') return step.status === 'waiting' ? [step.ahead === 0 ? t('You’re next') : t('You’re in line'), t('Keep this page open. The doctor will call you by video.')] : [t('The doctor is ready'), t('Open your video visit now.')]
  if (step.status === 'called') return [t('Go to {room}', { room: step.room ?? '' }), t('It’s your turn. The staff are expecting you.')]
  if (step.status === 'serving') return [t('You’re being seen'), t(step.room ?? '')]
  if (step.status === 'skipped') return [t('Your turn was skipped'), t('Ask the staff to put you back in the queue.')]
  if (step.early) return [t('Booked for {time}', { time: step.slot! }), t('You’re checked in. Your turn comes close to that time.')]
  if (step.emergency) return [t('You’re in line'), t('The sickest people are seen first, so the order can change. Tell staff at once if you feel worse.')]
  const ahead = step.ahead === 0 ? t('You’re next') : step.ahead === 1 ? t('1 person ahead of you') : t('{n} people ahead of you', { n: step.ahead ?? 0 })
  return [ahead, step.queueStatus === 'paused' ? t('The queue is paused. You keep your place.') : step.wait ? waitWords(step.wait) : '']
}

const STATUS: Record<string, string> = { done: 'Done', waiting: 'You are here', called: 'Your turn', serving: 'Being seen', skipped: 'Skipped', no_show: 'Missed', cancelled: 'Left the queue', planned: 'Later' }
/** The visit as the hospital's floor line: finished stops are solid, later ones are open. */
export const Route = ({ visit }: { visit: Pick<Visit, 'steps' | 'planned'> }) => (
  <ol className="my-route">{[...visit.steps.map((s) => ({ ...s, status: s.status as string })), ...visit.planned.map((p) => ({ ...p, status: 'planned' }))].map((s, i) => (
    <li key={i} className={s.status} style={{ '--line': s.color } as React.CSSProperties}><i /><div><strong>{t(s.department)}</strong><span>{t(s.queue)}</span><span>{t(s.location)}</span></div><em>{t(STATUS[s.status])}</em></li>
  ))}</ol>
)

export const directions = (m: { dose: string; howOften: string; days?: number | null }) => [m.dose, m.howOften.toLowerCase(), m.days ? `for ${m.days} days` : ''].filter(Boolean).join(', ')
export const TestValues = ({ order: o }: { order: Pick<Health['orders'][number], 'results' | 'today' | 'note' | 'corrected'> }) => <>
  {!o.results ? <p className="muted">{o.today ? t('Waiting for the laboratory') : t('Not done')}</p> : <ul className="my-values">{o.results.map((r) => <li key={r.name} className={r.outside ? 'outside' : ''}><span dir="ltr">{r.name}</span><b dir="ltr">{r.value} {r.unit}</b><small>{r.outside ? t('Outside the usual') : t('Usual')}: {ltr(r.usual)}</small></li>)}</ul>}
  {o.note && <p dir="auto">{o.note}</p>}{o.corrected && <p className="muted">{t('The laboratory corrected this result.')}</p>}
</>
/** Shown where staff's own words appear on an Urdu page. */
export const AsWritten = () => isUrdu() ? <p className="muted">{t('What staff wrote, including medicine directions, is shown exactly as they wrote it.')}</p> : null
/** Whose page this is, when the account looks after more than one person. */
export const For = () => { const { people, person } = useSession(); return people.length > 1 ? <>{t('For {name}', { name: person })}. </> : null }
