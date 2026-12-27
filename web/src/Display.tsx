import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { useLive, useOnline, type Display as Data } from './api.ts'
import { lineStyle, useHospital } from './ui.tsx'
import { sayIn, useNames } from './urdu.ts'

type Room = Data['rooms'][number]

/** Two soft notes, so people look up before the words start. */
function chime(audio: AudioContext) {
  for (const [i, pitch] of [660, 880].entries()) {
    const note = audio.createOscillator(), volume = audio.createGain(), at = audio.currentTime + i * 0.22
    note.frequency.value = pitch
    volume.gain.setValueAtTime(0.2, at)
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.6)
    note.connect(volume).connect(audio.destination)
    note.start(at); note.stop(at + 0.6)
  }
}

const urduVoice = () => speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith('ur'))

/** Says each call in English, then in Urdu if the hospital uses it and this device has an Urdu voice. */
function speak(r: Room, urduRoom: string | null) {
  const [letter, number] = r.token!.split('-')
  const english = new SpeechSynthesisUtterance(`Token ${letter} ${Number(number)}, please go to ${r.room}`)
  english.lang = 'en'
  speechSynthesis.speak(english)
  const voice = urduRoom && urduVoice()
  if (!voice) return
  const urdu = new SpeechSynthesisUtterance(`ٹوکن ${letter} ${Number(number)}، براہِ کرم ${urduRoom} میں جائیں`)
  urdu.lang = voice.lang; urdu.voice = voice
  speechSynthesis.speak(urdu)
}

export function Display() {
  const id = Number(useParams().id)
  const [ids, setIds] = useState<number[]>([])
  const { data, error } = useLive<Data>(`/display/${id}`, ids)
  const online = useOnline()
  const hospital = useHospital()
  const names = useNames(), urdu = !!hospital?.urdu, say = sayIn('ur', names)
  /** The Urdu for a word, beside its English. Nothing if there isn't any. */
  const also = (english: string) => urdu && say(english) !== english ? <span lang="ur" dir="rtl">{say(english)}</span> : null
  const both = (english: string) => <>{english} {also(english)}</>
  const speakable = useRef<(r: Room) => void>(() => {})
  speakable.current = (r) => speak(r, urdu ? say(r.room) : null)
  const [voiceless, setVoiceless] = useState(false)
  useEffect(() => {
    const check = () => setVoiceless(!urduVoice()) // browsers load their voices late
    check()
    speechSynthesis.addEventListener('voiceschanged', check)
    return () => speechSynthesis.removeEventListener('voiceschanged', check)
  }, [])
  const [now, setNow] = useState(() => new Date())
  const audio = useRef<AudioContext | null>(null)
  const [sound, setSound] = useState(false)
  const announced = useRef<Map<number, string> | null>(null)
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t) }, [])

  useEffect(() => {
    if (!data) return
    setIds([...new Set(data.rooms.map((r) => r.queueId))])
    const calls = new Map(data.rooms.filter((r) => r.ticketStatus === 'called').map((r) => [r.id, `${r.token} ${r.calledAt}`]))
    // The first load is old news. After that, read out each new or repeated call.
    const fresh = data.rooms.filter((r) => calls.has(r.id) && announced.current && announced.current.get(r.id) !== calls.get(r.id))
    if (audio.current && fresh.length) {
      chime(audio.current)
      setTimeout(() => fresh.forEach((r) => speakable.current(r)), 700)
    }
    announced.current = calls
  }, [data])

  if (!data) return <p className="center">{error || 'Loading…'}</p>
  return (
    <main className="display" style={lineStyle(data.color)}>
      <header>
        <h1>{both(data.name)}</h1><p>{both(data.location)}</p>
        <div className="display-tools">
          {!sound && urdu && voiceless && <small>This device has no Urdu voice, so calls are spoken in English only.</small>}
          {!sound && <button onClick={() => { audio.current = new AudioContext(); chime(audio.current); setSound(true) }}>Turn on announcements</button>}
          {document.fullscreenEnabled && !document.fullscreenElement && <button onClick={() => void document.documentElement.requestFullscreen()}>Full screen</button>}
        </div>
        <time>{now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</time>
      </header>
      {!online && <p className="offline" role="alert">Connection lost. Please ask at reception. {also('Connection lost. Please go to reception.')}</p>}
      <div className="display-body">
        <ul className="display-rooms" aria-live="polite">
          {data.rooms.map((r) => (
            <li key={r.id} className={r.ticketStatus === 'called' ? 'calling' : r.token ? 'busy' : ''}>
              <span className="room">{both(r.room)}<small>{both(r.queue)}</small></span>
              <span className="now" key={`${r.token}${r.calledAt}`}>{r.token ?? <small>{both(r.status === 'open' ? 'Free' : r.status === 'paused' ? 'Paused' : 'Closed')}</small>}</span>
              <span className="state">{r.ticketStatus === 'called' ? both('Please go in') : r.ticketStatus === 'serving' ? both('Being seen') : ''}</span>
            </li>
          ))}
        </ul>
        <aside><h2>{both('Next')}</h2>{data.next.length ? <ol>{data.next.map((t) => <li key={t}>{t}</li>)}</ol> : <p>{both('Nobody is waiting')}</p>}</aside>
      </div>
      {hospital?.notice && <p className="display-notice">{both(hospital.notice)}</p>}
    </main>
  )
}
