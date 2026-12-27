/** @jsxImportSource ./say */
import { useState } from 'react'
import { api, useLive } from './api.ts'
import { useSend } from './Wards.tsx'

type Problem = { id: number; source: 'server' | 'background' | 'browser' | 'phone'; message: string; place: string; times: number; firstAt: string; lastAt: string }
type Backup = { id: number; at: string; bytes: number | null; rows: number | null; problem: string; checkedAt: string | null; seconds: number | null }
type State = { services: { name: string; state: 'on' | 'test' | 'off'; keys: string }[]; since: string; databaseMs: number; databaseBytes: number; memory: number; screens: number; clock: string | null; problems: Problem[]; backups: Backup[]; backupsOn: boolean; alertsOn: boolean }
type Connections = { address: string; sharing: number; connections: { id: number; name: string; ending: string; madeAt: string; usedAt: string | null; stoppedAt: string | null; patients: number }[] }
type Retention = { years: number | null; closed: number; files: number; erasures: { id: number; at: string; files: number }[] }

const when = (at: string) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const size = (bytes: number) => bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`
const SOURCE = { server: 'Server', background: 'Background work', browser: 'Someone’s screen', phone: 'Someone’s phone' }

/** Whether the system is healthy, and whether it could be brought back. */
export function System() {
  const { data, error, reload } = useLive<State>('/admin/system', [])
  const { problem, send } = useSend(reload)
  const [busy, setBusy] = useState(false)
  if (!data) return <p>{error || 'Loading…'}</p>
  const last = data.backups.find((b) => b.checkedAt)
  return (
    <div className="admin">
      <div className="title"><div><h1>System health</h1><p>{data.problems.length ? `${data.problems.length} ${data.problems.length === 1 ? 'problem' : 'problems'} to look at` : 'Nothing needs your attention'}</p></div><button onClick={() => void reload()}>Check again</button></div>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <dl className="stats">
        <div><dt>Database answers in</dt><dd>{data.databaseMs} ms</dd><small>It holds {size(data.databaseBytes)}</small></div>
        <div><dt>Screens connected</dt><dd>{data.screens}</dd><small>Phones, kiosks and staff</small></div>
        <div><dt>Running since</dt><dd>{new Date(data.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</dd><small>{new Date(data.since).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}, using {size(data.memory)} of memory</small></div>
        <div><dt>Last good backup</dt><dd>{last ? new Date(last.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'None'}</dd><small>{last ? `${last.rows!.toLocaleString('en-GB')} rows, restored in practice` : data.backupsOn ? 'The first is made tonight' : 'Not set up here'}</small></div>
      </dl>
      <h2>Problems</h2>
      <p>One line for each kind of failure. Names, numbers and anything typed are taken out before it’s saved. {data.alertsOn ? 'New ones are emailed to you.' : 'Set ALERT_EMAIL on the server to be emailed about new ones.'}</p>
      {!data.problems.length ? <p className="ok">None. Problems you mark as solved come back if they happen again.</p> : <div className="scroll"><table>
        <thead><tr><th>What happened</th><th>Where</th><th>Times</th><th>Last</th><th /></tr></thead>
        <tbody>{data.problems.map((p) => <tr key={p.id}><th scope="row" className="wrap">{p.message}</th><td className="wrap">{SOURCE[p.source]}<small>{p.place}</small></td><td>{p.times}</td><td>{when(p.lastAt)}</td>
          <td><button aria-label={`Mark as solved: ${p.message}`} onClick={() => send(`/admin/problems/${p.id}/solved`, {})}>Solved</button></td></tr>)}</tbody></table></div>}
      <h2>Connected services</h2>
      <p>Keys are set on the server and never shown here. docs/SERVICES.md explains how to get each one.</p>
      <div className="scroll"><table><thead><tr><th>Service</th><th>State</th><th>Set on the server</th></tr></thead>
        <tbody>{data.services.map((s) => <tr key={s.name}><th scope="row">{s.name}</th><td>{{ on: 'On', test: 'Test mode', off: 'Off' }[s.state]}</td><td className="wrap">{s.keys || 'Nothing needed'}</td></tr>)}</tbody></table></div>
      <div className="heading"><h2>Backups</h2>{data.backupsOn && <button disabled={busy} onClick={async () => { setBusy(true); await send('/admin/system/backup', {}); setBusy(false) }}>{busy ? 'Backing up…' : 'Back up now'}</button>}</div>
      <p>Every night the whole database is saved in one encrypted file. It’s then restored beside the real one, and every table is compared. A backup counts as good only when they match.</p>
      {!data.backupsOn ? <p className="notice-line">Backups aren’t set up on this server. The guide in DEPLOY.md shows how.</p> : !data.backups.length ? <p>The first one is made tonight, or when you press the button.</p> : <div className="scroll"><table>
        <thead><tr><th>Made</th><th>Rows</th><th>Size</th><th>Practice restore</th></tr></thead>
        <tbody>{data.backups.map((b) => <tr key={b.id}><th scope="row">{when(b.at)}</th><td>{b.rows?.toLocaleString('en-GB') ?? 'None'}</td><td>{b.bytes ? size(b.bytes) : 'None'}</td><td className="wrap">{b.checkedAt ? `Every table matched, ${b.seconds} s` : <strong className="bad">{b.problem}</strong>}</td></tr>)}</tbody></table></div>}
    </div>
  )
}

/** Who else may read records, and how long they're kept. */
export function DataPrivacy() {
  const { data, error, reload } = useLive<Connections>('/admin/connections', [])
  const { data: keep, reload: reloadKeep } = useLive<Retention>('/admin/retention', [])
  const { problem, send } = useSend(async () => { await Promise.all([reload(), reloadKeep()]) })
  const [key, setKey] = useState('')
  const [sure, setSure] = useState<{ years: number; due: number } | null>(null)
  const [failed, setFailed] = useState('')
  if (!data || !keep) return <p>{error || 'Loading…'}</p>
  async function setYears(years: number | null, yes = false) {
    setFailed('')
    try {
      const r = await api<{ saved: boolean; due: number }>('/admin/retention', { years, sure: yes }, 'PUT')
      setSure(r.saved ? null : { years: years!, due: r.due })
      await reloadKeep()
    } catch (e) { setFailed((e as Error).message) }
  }
  return (
    <div className="admin">
      <h1>Records and privacy</h1>
      {(problem || error || failed) && <p className="error" role="alert">{problem || error || failed}</p>}
      <h2>Other health systems</h2>
      <p>Clinics and laboratories can read records in HL7 FHIR, the format most health software understands. They see only patients who turned on sharing in their app ({data.sharing} so far), and each patient can see who read their record.</p>
      <dl className="facts"><div><dt>Address</dt><dd>{data.address}</dd></div></dl>
      {key && <div className="new-key" role="status"><p><strong>Copy this key now. It isn’t shown again.</strong></p><code>{key}</code><div className="actions"><button onClick={() => void navigator.clipboard.writeText(key)}>Copy</button><button onClick={() => setKey('')}>I’ve kept it</button></div></div>}
      {data.connections.length > 0 && <div className="scroll next"><table><thead><tr><th>System</th><th>Key ends in</th><th>Last used</th><th>Patients read</th><th /></tr></thead>
        <tbody>{data.connections.map((c) => <tr key={c.id}><th scope="row">{c.name}<small>Since {when(c.madeAt)}</small></th><td>{c.ending}</td><td>{c.usedAt ? when(c.usedAt) : 'Never'}</td><td>{c.patients}</td>
          <td>{c.stoppedAt ? 'Stopped' : <button aria-label={`Stop ${c.name}`} onClick={() => send(`/admin/connections/${c.id}`, {}, 'DELETE')}>Stop</button>}</td></tr>)}</tbody></table></div>}
      <form className="row-form next" onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget
        const made = await send('/admin/connections', { name: new FormData(form).get('name') }) as { key: string } | null
        if (made) { setKey(made.key); form.reset() }
      }}><label>Name of the system<input name="name" required minLength={2} maxLength={80} autoComplete="off" /></label><button className="primary">Make a key</button></form>
      <h2>How long records are kept</h2>
      <p>When a patient closes their account, the login, contact details and family list go at once. Their health record stays, because hospitals must keep it for some years. Look up the number your law asks for. After it, Wayline erases every name, note and result, and keeps only counts for reports. Nobody with an open account or an unpaid bill is erased.</p>
      <form className="row-form" onSubmit={(e) => { e.preventDefault(); const y = Number(new FormData(e.currentTarget).get('years')); void setYears(y || null) }}>
        <label>Years after the last visit<input key={keep.years} name="years" type="number" min={1} max={50} defaultValue={keep.years ?? ''} /><small>Leave empty to keep everything. Now: {keep.years ? `${keep.years} years` : 'nothing is erased'}.</small></label><button>Save</button></form>
      {sure && <div className="notice-line" role="alert"><p><strong>{sure.due} {sure.due === 1 ? 'record is' : 'records are'} already older than {sure.years} {sure.years === 1 ? 'year' : 'years'}.</strong> They’ll be erased tonight, and this can’t be undone.</p><div className="actions"><button onClick={() => setSure(null)}>Cancel</button><button className="primary" onClick={() => setYears(sure.years, true)}>Erase them</button></div></div>}
      <p className="muted next">{keep.files.toLocaleString('en-GB')} records kept, {keep.closed} {keep.closed === 1 ? 'account' : 'accounts'} closed by patients{keep.erasures[0] ? `, and ${keep.erasures[0].files} erased on ${when(keep.erasures[0].at)}` : ''}.</p>
    </div>
  )
}
