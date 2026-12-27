/** @jsxImportSource ./say/page */
import { useEffect, useState, type FormEvent } from 'react'
import { api, useLive } from './api.ts'

type Texts = { ready: boolean; demo: boolean; today: { sent: number; failed: number }; items: { id: number; ending: string; kind: string; body: string; status: 'sending' | 'sent' | 'failed' | 'demo' | 'unknown'; problem: string; at: string }[] }
type Names = { urdu: boolean; care: boolean; items: { english: string; urdu: string | null }[] }

const STATE = { sending: 'Sending', sent: 'Accepted by the provider', failed: 'Not sent', demo: 'Demo, not sent', unknown: 'No answer from the provider' }

/** What was texted to patients, and the hospital's own names in Urdu. */
export function Reach({ watch }: { watch: number[] }) {
  const { data: texts, error } = useLive<Texts>('/admin/texts', watch)
  const { data: names, setData: setNames, error: namesError } = useLive<Names>('/admin/names', [])
  const [problem, setProblem] = useState('')
  const [all, setAll] = useState(false)
  if (!texts || !names) return <p>{error || namesError || 'Loading…'}</p>
  const save = async (body: object) => {
    try { setNames(await api<Names>('/admin/names', body, 'PUT')); setProblem(''); return true } catch (e) { setProblem((e as Error).message); return false }
  }
  const missing = names.items.filter((n) => !n.urdu).length, shown = all ? texts.items : texts.items.slice(0, 10)
  return (
    <div className="admin reach"><h1>Messages and languages</h1>
      <section><div className="heading"><h2>Text messages</h2></div>
        <p>{texts.demo ? 'This public demo writes each text but never sends one, because visitors can type any phone number.'
          : texts.ready ? 'Patients get a text when they join, when they’re nearly up and when they’re called, but only if they asked for them. Each text costs money.'
          : 'Texts are off. To offer them, add a Twilio account to the server’s settings. The deployment guide explains how.'}</p>
        <p>{texts.today.sent} {texts.demo ? 'written' : 'accepted'} today{texts.today.failed ? `, ${texts.today.failed} not sent` : ''}.</p>
        {texts.items.length > 0 && <div className="scroll"><table><thead><tr><th>When</th><th>Number</th><th>Message</th><th>Result</th></tr></thead><tbody>{shown.map((t) => <tr key={t.id}>
          <td>{new Date(t.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td><td>ends {t.ending}</td>
          <td className="wrap" dir="auto" lang={/[\u0600-\u06ff]/.test(t.body) ? 'ur' : 'en'}>{t.body}</td><td className="wrap">{t.status === 'failed' ? <span className="error">{STATE.failed}</span> : STATE[t.status]}{t.problem && <><br />{t.problem}</>}</td></tr>)}</tbody></table></div>}
        {texts.items.length > 10 && !all && <button onClick={() => setAll(true)}>Show the last {texts.items.length}</button>}
      </section>
      <section><div className="heading"><h2>Urdu</h2></div>
        <label className="check"><input type="checkbox" checked={names.urdu} onChange={(e) => void save({ show: e.target.checked })} />Offer Urdu at the kiosk and in the app, and show it on waiting-room screens</label>
        <label className="check"><input type="checkbox" checked={names.care} onChange={(e) => void save({ care: e.target.checked })} />Offer staff the ward, record and treatment pages in Urdu</label>
        <p>Turn this on only after a medical translator has checked those pages. Medicines, doses, test names and what people write always stay as they are, and so do letters.</p>
        <p>Wayline’s own Urdu is a draft. Ask a fluent speaker to check it before patients rely on it.</p>
        <h3>Your hospital’s names</h3>
        <p>{missing ? `${missing} ${missing === 1 ? 'name has' : 'names have'} no Urdu yet and ${missing === 1 ? 'shows' : 'show'} in English.` : 'Every name has Urdu.'}</p>
        {problem && <p className="error" role="alert">{problem}</p>}
        <div className="scroll"><table><tbody>{names.items.map((n) => <Name key={n.english} item={n} save={save} />)}</tbody></table></div>
      </section>
    </div>
  )
}

function Name({ item, save }: { item: Names['items'][number]; save: (body: object) => Promise<boolean> }) {
  const [text, setText] = useState(item.urdu ?? '')
  useEffect(() => setText(item.urdu ?? ''), [item.urdu])
  const changed = text.trim() !== (item.urdu ?? '')
  const submit = (e: FormEvent) => { e.preventDefault(); void save({ english: item.english, urdu: text }) }
  return <tr><th scope="row" className="wrap">{item.english}</th><td><form className="row" onSubmit={submit}><input lang="ur" dir="rtl" aria-label={`Urdu for ${item.english}`} maxLength={400} value={text} onChange={(e) => setText(e.target.value)} />{changed && <button className="primary">Save</button>}</form></td></tr>
}
