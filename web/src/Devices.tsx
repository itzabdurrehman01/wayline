/** @jsxImportSource ./say/page */
import { useEffect, useState } from 'react'
import { t } from '../../mobile/src/lib/language.ts'
import { send, type Who } from './login.ts'

type Device = { id: number; device: string; startedAt: string; usedAt: string; here: boolean }
/** Where this account is logged in, so a lost phone or a forgotten computer can be logged out from anywhere. */
export function Devices({ who, say = t }: { who: Who; say?: typeof t }) {
  const [list, setList] = useState<Device[] | null>(null), [error, setError] = useState('')
  const ask = async (path: string, method = 'GET') => {
    const res = await send(who, path, { method }).catch(() => null), data = await res?.json().catch(() => null)
    if (res?.ok) { setList(data); setError('') } else setError(say(data?.error ?? 'Can’t reach the hospital. Check your connection.'))
  }
  useEffect(() => { void ask('/auth/sessions') }, [])
  const when = (at: string) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  return <>{error && <p className="error" role="alert">{error}</p>}{list?.length === 0 && <p>{say('This list starts with your next login.')}</p>}
    <ul className="devices">{list?.map((d) => <li key={d.id}><span><strong>{d.device}</strong><small>{d.here ? say('This device') : say('Last used {when}', { when: when(d.usedAt) })}</small></span>{!d.here && <button onClick={() => void ask(`/auth/sessions/${d.id}`, 'DELETE')} aria-label={`${say('Log out')}: ${d.device}`}>{say('Log out')}</button>}</li>)}</ul></>
}
