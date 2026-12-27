/** @jsxImportSource ./say/page */
import { useState } from 'react'
import { api, dayName, useLive } from './api.ts'
import { Tape } from './Site.tsx'
import { useNames, type Notice } from './ui.tsx'

type Row = Notice & { audience: 'everyone' | 'staff'; until: string | null; by: string | null; over: boolean }
/** Administrators write what runs along the top of the site. */
export function NoticeDesk() {
  const { data, setData, error } = useLive<Row[]>('/admin/notices', []), names = useNames()
  const [text, setText] = useState('')
  const [level, setLevel] = useState<Notice['level']>('info')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  if (!data) return <p>{error || 'Loading…'}</p>
  const work = async (path: string, body: unknown, method: string) => { setBusy(true); setProblem(''); try { setData(await api<Row[]>(path, body, method)); return true } catch (e) { setProblem((e as Error).message); return false } finally { setBusy(false) } }
  const shown = [...(text.trim() ? [{ id: 0, text: text.trim(), level }] : []), ...data.filter((n) => !n.over && n.audience === 'everyone')]
  return (
    <div className="admin notices">
      <h1>Notices</h1><p>These run along the top of the public site. Staff also see them on their first page.</p>
      <Tape notices={shown} names={names} />
      <form className="notice-form" onSubmit={async (e) => { e.preventDefault(); const form = e.currentTarget, f = Object.fromEntries(new FormData(form)); if (await work('/admin/notices', { ...f, until: f.until || null }, 'POST')) { form.reset(); setText(''); setLevel('info') } }}>
        <label className="wide">New notice<textarea name="text" rows={2} required minLength={3} maxLength={200} value={text} onChange={(e) => setText(e.target.value)} placeholder="The OPD is closed on Friday for Eid." /><small>{200 - text.length} characters left</small></label>
        <label>How important<select name="level" value={level} onChange={(e) => setLevel(e.target.value as Notice['level'])}><option value="info">Good to know</option><option value="important">Important</option><option value="urgent">Urgent</option></select></label>
        <label>Who sees it<select name="audience"><option value="everyone">Everyone</option><option value="staff">Staff only</option></select></label>
        <label>Last day (optional)<input type="date" name="until" /></label>
        <button className="primary" disabled={busy}>Publish notice</button>
      </form>
      {problem && <p className="error" role="alert">{problem}</p>}
      <h2>Published</h2>
      {data.length ? <ul className="rows">{data.map((n) => <li key={n.id}><span><strong>{n.text}</strong><small>{{ info: 'Good to know', important: 'Important', urgent: 'Urgent' }[n.level]}, {n.audience === 'everyone' ? 'for everyone' : 'for staff'}{n.until && `, ${n.over ? 'ended' : 'until'} ${dayName(n.until)}`}{n.by && `, by ${n.by}`}</small></span><button disabled={busy} onClick={() => void work(`/admin/notices/${n.id}`, undefined, 'DELETE')} aria-label={`Remove “${n.text}”`}>Remove</button></li>)}</ul> : <p>No notices. Write one above and it appears on the site at once.</p>}
      <p className="muted">Add the Urdu wording under Messages and languages.</p>
    </div>
  )
}
