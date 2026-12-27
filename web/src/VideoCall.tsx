// Both sides of a video visit. The browsers talk to each other directly. The server only introduces them.
import { useCallback, useEffect, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import { freshToken } from './login.ts'
import './video.css'

type Joined = { side: 'patient' | 'doctor'; ways: RTCIceServer[]; relayOnly: boolean; other: boolean } | { error: string }
type Signal = { description?: RTCSessionDescription | null; candidate?: RTCIceCandidate | null }
type State = 'asking' | 'joining' | 'waiting' | 'connecting' | 'on' | 'elsewhere' | 'left'
const WORDS: Record<State, string> = {
  asking: 'Allow the camera and microphone when your browser asks.', joining: 'Opening the video visit…', waiting: 'Waiting for the other person to join.',
  connecting: 'Connecting…', on: 'Connected', elsewhere: 'The video visit was opened in another window.', left: 'You left the video. The visit is still open.',
}

export function VideoCall({ ticketId, who, name, say }: { ticketId: number; who: 'staff' | 'patient'; name: string; say: (words: string) => string }) {
  const [state, setState] = useState<State>('asking'), [error, setError] = useState('')
  const [sound, setSound] = useState(true), [picture, setPicture] = useState(true), [hasCamera, setHasCamera] = useState(true)
  const [round, setRound] = useState(0) // a new number starts again
  const mine = useRef<HTMLVideoElement>(null), theirs = useRef<HTMLVideoElement>(null), stream = useRef<MediaStream | null>(null), end = useRef(() => {})

  useEffect(() => {
    let gone = false, socket: Socket | undefined, link: RTCPeerConnection | undefined
    const stop = () => { gone = true; socket?.emit('video:leave'); socket?.close(); link?.close(); stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null }
    end.current = () => { stop(); setState('left') }
    setState('asking'); setError(''); setSound(true); setPicture(true); setHasCamera(true)
    void (async () => {
      let own: MediaStream
      try {
        if (!navigator.mediaDevices) throw new Error('insecure')
        own = await navigator.mediaDevices.getUserMedia({ audio: true, video: { width: { ideal: 960 }, facingMode: 'user' } })
          .catch(async (e: Error) => { if (e.name === 'NotAllowedError') throw e; const only = await navigator.mediaDevices.getUserMedia({ audio: true }); if (!gone) setHasCamera(false); return only }) // no camera: talk without a picture
      } catch (e) {
        if (!gone) setError((e as Error).name === 'NotAllowedError' ? 'Your browser blocked the camera or microphone. Allow them for this site, then try again.' : 'No microphone was found. Connect one, then try again.')
        return
      }
      if (gone) return own.getTracks().forEach((t) => t.stop())
      stream.current = own
      if (mine.current) mine.current.srcObject = own
      setState('joining')

      // Either side may offer first. If both do at once, the patient's side gives way.
      let polite = who === 'patient', offering = false, ignoring = false, ways: RTCIceServer[] = [], relayOnly = false
      let early: RTCIceCandidateInit[] = [] // routes that came before the description they belong to. Through a relay, each one counts.
      const tell = (s: Signal) => socket!.emit('video:signal', s)
      const connect = () => {
        link?.close()
        const pc = link = new RTCPeerConnection({ iceServers: ways, iceTransportPolicy: relayOnly ? 'relay' : 'all' })
        offering = ignoring = false; early = []
        for (const track of own.getTracks()) pc.addTrack(track, own)
        pc.ontrack = ({ streams: [s] }) => { if (theirs.current && theirs.current.srcObject !== s) theirs.current.srcObject = s }
        pc.onicecandidate = ({ candidate }) => tell({ candidate })
        pc.onnegotiationneeded = async () => { try { offering = true; await pc.setLocalDescription(); tell({ description: pc.localDescription }) } catch { /* closed meanwhile */ } finally { offering = false } }
        pc.onconnectionstatechange = () => {
          if (gone || pc !== link) return
          if (pc.connectionState === 'connected') { setState('on'); setError('') }
          else if (pc.connectionState === 'failed') { setError('The two networks couldn’t connect. Try another connection, or carry on by phone.'); pc.restartIce() }
          else if (pc.connectionState === 'disconnected') setState('connecting')
        }
        setState('connecting')
      }
      socket = io({ auth: (give) => { void freshToken(who).then((token) => give({ token })) }, forceNew: true })
      socket.on('connect', () => socket!.emit('video:join', ticketId, (a: Joined) => {
        if (gone) return
        if ('error' in a) { setError(a.error); return }
        ways = a.ways; relayOnly = a.relayOnly; polite = a.side === 'patient'
        if (a.other) connect(); else { link?.close(); link = undefined; setState('waiting') }
      }))
      socket.on('video:here', connect)
      socket.on('video:left', () => { link?.close(); link = undefined; if (theirs.current) theirs.current.srcObject = null; setState('waiting') })
      socket.on('video:elsewhere', () => { stop(); setState('elsewhere') })
      let order = Promise.resolve() // one signal at a time, in the order they came
      socket.on('video:signal', (s: Signal) => { order = order.then(async () => {
        const pc = link
        if (!pc) return
        try {
          if (s.description) {
            ignoring = !polite && s.description.type === 'offer' && (offering || pc.signalingState !== 'stable')
            if (ignoring) return
            await pc.setRemoteDescription(s.description)
            for (const c of early.splice(0)) await pc.addIceCandidate(c).catch(() => {}) // left over from an offer that gave way
            if (s.description.type === 'offer') { await pc.setLocalDescription(); tell({ description: pc.localDescription }) }
          } else if (s.candidate && !pc.remoteDescription) early.push(s.candidate)
          else if (s.candidate) await pc.addIceCandidate(s.candidate).catch((e) => { if (!ignoring) throw e })
        } catch (e) { console.warn('Video:', (e as Error).message) }
      }) })
    })()
    return stop
  }, [ticketId, who, round])

  const turn = useCallback((kind: 'audio' | 'video', on: boolean) => { stream.current?.getTracks().filter((t) => t.kind === kind).forEach((t) => { t.enabled = on }); (kind === 'audio' ? setSound : setPicture)(on) }, [])
  const over = state === 'left' || state === 'elsewhere' || (!!error && state === 'asking')
  return (
    <section className="call-window" aria-label={say('Video visit')}>
      <div className="call-stage">
        <video ref={theirs} autoPlay playsInline aria-label={name} hidden={state !== 'on'} />
        {state !== 'on' && <div className="call-wait"><strong>{name}</strong></div>}
        {!over && <video ref={mine} className="call-mine" autoPlay playsInline muted aria-label={say('Your camera')} />}
      </div>
      <div className="call-bar">
        <p role="status">{say(error || WORDS[state])}</p>
        {over ? <button className="primary" onClick={() => setRound((n) => n + 1)}>{say('Join again')}</button> : <>
          <button aria-pressed={!sound} onClick={() => turn('audio', !sound)}>{say(sound ? 'Mute' : 'Unmute')}</button>
          {hasCamera && <button aria-pressed={!picture} onClick={() => turn('video', !picture)}>{say(picture ? 'Turn camera off' : 'Turn camera on')}</button>}
          <button className="call-leave" onClick={() => end.current()}>{say('Leave the video')}</button></>}
      </div>
    </section>
  )
}
