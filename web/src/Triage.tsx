/** @jsxImportSource ./say/care */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api, useLive } from './api.ts'
import { Level, LEVELS, lineStyle, overdue } from './ui.tsx'

type Who = { id: number; name: string; token: string; level: number | null }

/** The nurse or doctor chooses the level. Nothing is suggested. */
export function TriageForm({ ticket, onClose, onSaved }: { ticket: Who; onClose: () => void; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true); setError('')
    try { await api(`/care/tickets/${ticket.id}/triage`, { level: Number(f.get('level')), reason: f.get('reason') }); onSaved() } catch (err) { setError((err as Error).message); setBusy(false) }
  }
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="triage-title"><form onSubmit={submit}>
      <h2 id="triage-title">How urgent is {ticket.name}?</h2>
      <label>What’s wrong?<input name="reason" required minLength={3} maxLength={300} autoComplete="off" autoFocus /></label>
      <fieldset className="levels"><legend>Level</legend>
        {Object.entries(LEVELS).map(([n, l]) => <label key={n} className={`level-${n}`}><input type="radio" name="level" value={n} required defaultChecked={ticket.level === Number(n)} /><b>{n}</b><span><strong>{l.name}</strong>{l.hint}</span><small>{l.within ? `Within ${l.within} min` : 'At once'}</small></label>)}
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="button" onClick={() => dialog.current?.close()}>Cancel</button><button className="primary" disabled={busy}>Save level</button></div>
    </form></dialog>
  )
}

type Waiting = Who & { fileId: number; joinedAt: string; color: string; reason: string | null; ambulance: string | null; measuredAt: string | null }
export function EmergencyList({ queueIds }: { queueIds: number[] }) {
  const { data, error, reload } = useLive<{ patients: Waiting[] }>(queueIds.length ? '/care/emergency' : null, queueIds)
  const [assessing, setAssessing] = useState<Waiting | null>(null)
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t) }, [])
  if (!queueIds.length) return null
  const fresh = data?.patients.filter((p) => !p.level).length ?? 0
  return (
    <section>
      <h2>Emergency</h2>
      {error && <p className="error" role="alert">{error}</p>}
      <p>{!data ? 'Loading…' : fresh ? `${fresh} not assessed yet.` : data.patients.length ? 'Everyone has been assessed. Check on them again while they wait.' : 'Nobody is waiting.'}</p>
      <ol>{data?.patients.map((p) => {
        const late = overdue(p.level, p.joinedAt, now)
        return <li key={p.id} style={lineStyle(p.color)}><b>{p.token}</b>
          <span><strong>{p.name}</strong><Level level={p.level} /> {p.reason ?? (p.ambulance && `By ambulance: ${p.ambulance}`)}<small>{late ? <em>{p.level ? `${late} min past the time to be seen` : 'Needs assessing now'}</em> : `Here for ${Math.max(0, Math.floor((now - Date.parse(p.joinedAt)) / 60_000))} min`}</small></span>
          <span className="acts"><Link className="button" to={`/patient/${p.fileId}`}>{p.measuredAt ? 'Open file' : 'Take readings'}</Link><button className={p.level ? '' : 'primary'} aria-label={`Assess ${p.name}`} onClick={() => setAssessing(p)}>{p.level ? 'Reassess' : 'Assess'}</button></span></li>
      })}</ol>
      {assessing && <TriageForm ticket={assessing} onClose={() => setAssessing(null)} onSaved={() => { setAssessing(null); void reload() }} />}
    </section>
  )
}
