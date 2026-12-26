import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { useLive, useOnline, type Display as Data } from './api.ts'

export function Display() {
  const id = Number(useParams().id)
  const [ids, setIds] = useState<number[]>([])
  const { data, error } = useLive<Data>(`/display/${id}`, ids)
  const online = useOnline()
  const [sound, setSound] = useState(false)
  const announced = useRef<Map<number, string> | null>(null)

  useEffect(() => {
    if (!data) return
    setIds([...new Set(data.rooms.map((r) => r.queueId))])
    const calls = new Map(data.rooms.filter((r) => r.ticketStatus === 'called').map((r) => [r.id, `${r.token} ${r.calledAt}`]))
    // The first load is old news. After that, read out each new or repeated call.
    if (announced.current && sound) for (const r of data.rooms) {
      if (calls.has(r.id) && announced.current.get(r.id) !== calls.get(r.id)) {
        const [letter, number] = r.token!.split('-')
        speechSynthesis.speak(new SpeechSynthesisUtterance(`Token ${letter} ${Number(number)}, please go to ${r.room}`))
      }
    }
    announced.current = calls
  }, [data])

  if (!data) return <p className="center">{error || 'Loading…'}</p>
  return (
    <main className="display" style={{ '--line': data.color } as React.CSSProperties}>
      <header><h1>{data.name}</h1><p>{data.location}</p>
        {!sound && <button onClick={() => { setSound(true); speechSynthesis.speak(new SpeechSynthesisUtterance('Announcements are on')) }}>Turn on announcements</button>}</header>
      {!online && <p className="offline" role="alert">Connection lost. Please ask at reception.</p>}
      <ul>
        {data.rooms.map((r) => (
          <li key={r.id} className={r.ticketStatus === 'called' ? 'calling' : ''}>
            <span className="room">{r.room}<small>{r.queue}</small></span>
            <span className="now" key={`${r.token}${r.calledAt}`}>{r.token ?? <small>{r.status === 'open' ? 'Free' : r.status === 'paused' ? 'Paused' : 'Closed'}</small>}</span>
            <span className="state">{r.ticketStatus === 'called' ? 'Please go in' : r.ticketStatus === 'serving' ? 'Being seen' : ''}</span>
          </li>
        ))}
      </ul>
      <footer><h2>Next</h2>{data.next.length ? data.next.map((t) => <span key={t}>{t}</span>) : <p>Nobody is waiting</p>}</footer>
    </main>
  )
}
