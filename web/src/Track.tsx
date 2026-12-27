import { useState } from 'react'
import { useParams } from 'react-router'
import { api, useLive, useOnline } from './api.ts'
import { Brand, lineStyle, ThemeButton, waitText } from './ui.tsx'

type Stop = { queueId: number; queue: string; department: string; location: string; color: string }
type Step = Stop & { id: number; token: string; status: string; checkedIn: boolean; early: boolean; slot: string | null; queueStatus: string; room: string | null; ahead: number | null; wait: { low: number; high: number } | null }
type Visit = { steps: Step[]; active: Step | null; planned: Stop[]; rating: number | null }

function words(s: Step): [string, string] {
  if (s.status === 'called') return [`Go to ${s.room}`, 'It’s time to go in.']
  if (s.status === 'serving') return ['Being seen', s.room ?? '']
  if (s.status === 'skipped') return ['The turn was skipped', 'Ask the staff to put the token back in the queue.']
  if (s.early) return [`Booked for ${s.slot}`, 'Checked in. The call comes close to that time.']
  const ahead = s.ahead === 0 ? 'Next to go in' : s.ahead === 1 ? '1 person ahead' : `${s.ahead} people ahead`
  return [ahead, s.queueStatus === 'paused' ? 'The queue is paused. The place is kept.' : !s.checkedIn ? 'Not checked in yet. Tell reception on arrival.' : s.wait ? `Expected wait: ${waitText(s.wait)}` : '']
}

export function Track() {
  const { code } = useParams()
  const [ids, setIds] = useState<number[]>([])
  const { data: visit, setData, error } = useLive<Visit>(`/track/${code}`, ids)
  const online = useOnline()
  const [problem, setProblem] = useState('')
  const now = visit?.active ? [visit.active.queueId] : []
  if (now.join() !== ids.join()) setIds(now)
  const finished = visit && !visit.active && visit.steps.some((s) => s.status === 'done')
  async function rate(rating: number) {
    try { setData(await api<Visit>(`/track/${code}/feedback`, { rating })); setProblem('') } catch (e) { setProblem((e as Error).message) }
  }
  return (
    <main className="track">
      <header><Brand /><ThemeButton /></header>
      {!online && <p className="offline" role="alert">Connection lost. The place in line is safe, but this may be out of date.</p>}
      {!visit && <p>{error || 'Loading…'}</p>}
      {visit?.active && <section className={`sign${visit.active.status === 'called' ? ' calling' : ''}`} style={lineStyle(visit.active.color)} aria-live="polite">
        <p>{visit.active.department}, {visit.active.location.toLowerCase()}<br />{visit.active.queue}</p>
        <div className="sign-token">{visit.active.token}</div>
        <h1>{words(visit.active)[0]}</h1><p>{words(visit.active)[1]}</p>
      </section>}
      {visit && !visit.active && <h1>{finished ? 'Today’s visit is finished' : 'This token is no longer in line'}</h1>}
      {finished && <fieldset className="rate"><legend>How was the visit?</legend>
        <div>{['Very bad', 'Bad', 'Fine', 'Good', 'Very good'].map((word, i) => <button key={word} aria-pressed={visit.rating === i + 1} onClick={() => rate(i + 1)}><b>{i + 1}</b>{word}</button>)}</div>
        <p role="status">{problem || (visit.rating ? 'Thank you. The hospital sees the score without your name.' : '')}</p></fieldset>}
      {visit && <ol className="journey">
        {[...visit.steps, ...visit.planned.map((p) => ({ ...p, status: 'planned' }))].map((s, i) => (
          <li key={i} className={s.status} style={lineStyle(s.color)}><strong>{s.department}</strong><span>{s.queue}, {s.location.toLowerCase()}</span>
            <em>{{ done: 'Done', planned: 'Later', cancelled: 'Left the queue', no_show: 'Missed' }[s.status] ?? 'Now'}</em></li>
        ))}
      </ol>}
    </main>
  )
}
