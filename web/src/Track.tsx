import { useState } from 'react'
import { useParams } from 'react-router'
import { api, useLive, useOnline } from './api.ts'
import { Brand, lineStyle, ThemeButton, useHospital } from './ui.tsx'
import { direction, placeIn, sayIn, useNames, waitIn, type Language, type Say } from './urdu.ts'

type Stop = { queueId: number; queue: string; department: string; location: string; color: string }
type Step = Stop & { id: number; token: string; status: string; checkedIn: boolean; emergency: boolean; early: boolean; slot: string | null; queueStatus: string; room: string | null; ahead: number | null; wait: { low: number; high: number } | null }
type Visit = { steps: Step[]; active: Step | null; planned: Stop[]; rating: number | null; language: Language; texts: boolean }

function words(s: Step, say: Say): [string, string] {
  if (s.status === 'called') return [say('Go to {room}', { room: s.room ?? '' }), say('It’s time to go in.')]
  if (s.status === 'serving') return [say('Being seen'), say(s.room ?? '')]
  if (s.status === 'skipped') return [say('The turn was skipped'), say('Ask the staff to put the token back in the queue.')]
  if (s.early) return [say('Booked for {time}', { time: s.slot! }), say('Checked in. The call comes close to that time.')]
  if (s.emergency) return [say('You’re in line'), say('The sickest people are seen first, so the order can change. Tell staff at once if you feel worse.')]
  const ahead = s.ahead === 0 ? say('Next to go in') : s.ahead === 1 ? say('1 person ahead') : say('{n} people ahead', { n: s.ahead ?? 0 })
  return [ahead, s.queueStatus === 'paused' ? say('The queue is paused. The place is kept.') : !s.checkedIn ? say('Not checked in yet. Tell reception on arrival.') : s.wait ? say('Expected wait: {wait}', { wait: waitIn(say, s.wait) }) : '']
}

export function Track() {
  const { code } = useParams()
  const [ids, setIds] = useState<number[]>([])
  const { data: visit, setData, error } = useLive<Visit>(`/track/${code}`, ids)
  const online = useOnline()
  const hospital = useHospital(), names = useNames()
  const [picked, setPicked] = useState<Language | null>(null)
  const language = picked ?? visit?.language ?? 'en', say = sayIn(language, names)
  const [stopped, setStopped] = useState(false)
  const [problem, setProblem] = useState('')
  const now = visit?.active ? [visit.active.queueId] : []
  if (now.join() !== ids.join()) setIds(now)
  const finished = visit && !visit.active && visit.steps.some((s) => s.status === 'done')
  async function rate(rating: number) {
    try { setData(await api<Visit>(`/track/${code}/feedback`, { rating })); setProblem('') } catch (e) { setProblem((e as Error).message) }
  }
  async function stopTexts() {
    try { setData(await api<Visit>(`/track/${code}/texts-off`, {})); setStopped(true); setProblem('') } catch (e) { setProblem((e as Error).message) }
  }
  return (
    <main className="track" {...direction(language)}>
      <header><Brand /><span className="row">{hospital?.urdu && <button {...direction(language === 'en' ? 'ur' : 'en')} onClick={() => setPicked(language === 'en' ? 'ur' : 'en')}>{language === 'en' ? 'اردو' : 'English'}</button>}<ThemeButton /></span></header>
      {!online && <p className="offline" role="alert">{say('Connection lost. The place in line is safe, but this may be out of date.')}</p>}
      {!visit && <p>{say(error || 'Loading…')}</p>}
      {visit?.active && <section className={`sign${visit.active.status === 'called' ? ' calling' : ''}`} style={lineStyle(visit.active.color)} aria-live="polite">
        <p>{placeIn(say, language, visit.active.department, visit.active.location)}<br />{say(visit.active.queue)}</p>
        <div className="sign-token">{visit.active.token}</div>
        <h1>{words(visit.active, say)[0]}</h1><p>{words(visit.active, say)[1]}</p>
      </section>}
      {visit && !visit.active && <h1>{say(finished ? 'Today’s visit is finished' : 'This token is no longer in line')}</h1>}
      {finished && <fieldset className="rate"><legend>{say('How was the visit?')}</legend>
        <div>{['Very bad', 'Bad', 'Fine', 'Good', 'Very good'].map((word, i) => <button key={word} aria-pressed={visit.rating === i + 1} onClick={() => rate(i + 1)}><b>{i + 1}</b>{say(word)}</button>)}</div>
        <p role="status">{visit.rating ? say('Thank you. The hospital sees the score without your name.') : ''}</p></fieldset>}
      {visit && <ol className="journey">
        {[...visit.steps, ...visit.planned.map((p) => ({ ...p, status: 'planned' }))].map((s, i) => (
          <li key={i} className={s.status} style={lineStyle(s.color)}><strong>{say(s.department)}</strong><span>{placeIn(say, language, s.queue, s.location)}</span>
            <em>{say({ done: 'Done', planned: 'Later', cancelled: 'Left the queue', no_show: 'Missed' }[s.status] ?? 'Now')}</em></li>
        ))}
      </ol>}
      {visit?.texts && <button onClick={stopTexts}>{say('Stop the text messages')}</button>}
      <p role="status">{problem ? say(problem) : stopped ? say('Text messages have stopped for this visit.') : ''}</p>
    </main>
  )
}
