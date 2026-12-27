/** @jsxImportSource ./say */
// The first page of every portal, the bell, the list of queues, and the person's own page.
import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { api, HOUSE, MONITORS, useLive, WARDS, type Department, type QueueRef, type User } from './api.ts'
import { useMoney } from './Billing.tsx'
import { Security } from './Security.tsx'
import { closedReason, Icon, lineStyle, portalOf, useAway, waitText, type Notice } from './ui.tsx'

type Tile = { label: string; value: number | null; unit?: 'money' | 'minutes'; of?: number; hint: string; to: string; tone?: 'watch' | 'act' }
type Item = { id: string; level: Notice['level']; title: string; text: string; at: string | null; to?: string }
type Day = { tiles: Tile[]; items: Item[]; notices: Notice[]; activity: { id: string; at: string; text: string }[]; shift: { from: string; to: string; place: string | null; now: boolean } | null; demo: boolean }

const TIME = { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', hour12: false } as const
const clock = (at: string) => new Date(at).toLocaleTimeString('en-GB', TIME)
export const ago = (at: string) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60_000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago` }
const greeting = () => { const h = Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Karachi', hour: 'numeric', hour12: false })); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening' }

const Items = ({ items }: { items: Item[] }) => <ul className="needs">{items.map((i) => {
  const inside = <><i aria-hidden="true" /><span><strong>{i.level !== 'info' && <em>{i.level === 'urgent' ? 'Urgent' : 'Important'}</em>}{i.title}</strong>{i.text}</span>{i.at && <time dateTime={i.at}>{ago(i.at)}</time>}</>
  return <li key={i.id} className={i.level}>{i.to ? <Link to={i.to}>{inside}</Link> : <div>{inside}</div>}</li>
})}</ul>

export function Home({ user, watch, places }: { user: User; watch: number[]; places: { to: string; name: string; group: string }[] }) {
  const { data, error, reload } = useLive<Day>('/my/day', [...watch, WARDS, HOUSE, MONITORS])
  const money = useMoney(), portal = portalOf(user.portal)!
  // Some of these numbers change without a live message.
  useEffect(() => { const t = setInterval(() => void reload(), 60_000); return () => clearInterval(t) }, [reload])
  if (!data) return error ? <p className="error" role="alert">{error}</p> : <div className="home" aria-busy="true"><p className="sr">Loading…</p><div className="skeleton hello" /><div className="tiles">{[1, 2, 3, 4].map((n) => <div key={n} className="skeleton" />)}</div></div>
  const { shift } = data
  return (
    <div className="home">
      <header className="hello" style={lineStyle(portal.color)}>
        <div><p>{new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi', weekday: 'long', day: 'numeric', month: 'long' })}</p><h1>{greeting()}, {user.name.replace(/^(Dr\. \S+).*/, '$1').split(' ').slice(0, user.name.startsWith('Dr.') ? 2 : 1).join(' ')}</h1>
          <p>{shift ? `${shift.now ? 'You’re on duty' : 'Your next shift is'}${shift.place ? ` at ${shift.place},` : ''} ${shift.now ? `until ${clock(shift.to)}` : `on ${new Date(shift.from).toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi', weekday: 'long' })} at ${clock(shift.from)}`}.` : portal.hello}</p></div>
        <Icon name={portal.icon} size={150} />
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="tiles">{data.tiles.map((t) => (
        <li key={t.label} className={t.tone}><Link to={t.to}>
          <span>{t.label}</span>
          <strong className={t.unit === 'money' ? 'long' : ''}>{t.value === null ? 'None yet' : t.unit === 'money' ? money(t.value) : t.value.toLocaleString('en-PK')}{t.unit === 'minutes' && t.value !== null && <small>min</small>}{t.of !== undefined && <small>of {t.of}</small>}</strong>
          {t.of ? <i className="meter"><b style={{ width: `${Math.min(100, (t.value ?? 0) / t.of * 100)}%` }} /></i> : null}
          <em>{t.hint}</em></Link></li>))}</ul>
      <div className="home-parts">
        <section><h2>Needs someone</h2>{data.items.length ? <Items items={data.items} /> : <div className="calm-state"><Icon name="check" size={28} /><p><strong>Nothing is waiting for you.</strong>New alerts and requests appear here by themselves.</p></div>}
          <h2>Go to</h2><ul className="go-to">{places.filter((p) => p.to !== '/home').slice(0, 8).map((p) => <li key={p.to}><Link to={p.to}>{p.name}<small>{p.group}</small></Link></li>)}</ul></section>
        <aside>
          <h2>Notices</h2>{data.notices.length ? <ul className="board-notes">{data.notices.map((n) => <li key={n.id} className={n.level}>{n.text}</li>)}</ul> : <p>No notices today.</p>}
          <h2>What you did</h2>{data.activity.length ? <ol className="did">{data.activity.map((a) => <li key={a.id}><time>{clock(a.at)}</time>{a.text}</li>)}</ol> : <p>Nothing yet. What you do in this portal is listed here.</p>}
        </aside>
      </div>
      {data.demo && <p className="muted">Demo hospital. Every person and number here is invented.</p>}
    </div>
  )
}

export function Bell({ watch }: { watch: number[] }) {
  const [open, setOpen] = useState(false)
  const { data, reload } = useLive<{ items: Item[]; notices: Notice[] }>('/my/items', [...watch, WARDS, HOUSE, MONITORS])
  const box = useAway(open, () => setOpen(false)), { pathname } = useLocation()
  useEffect(() => { setOpen(false) }, [pathname])
  useEffect(() => { const t = setInterval(() => void reload(), 60_000); return () => clearInterval(t) }, [reload])
  const pressing = data?.items.filter((i) => i.level !== 'info').length ?? 0
  return (
    <div className="menu" ref={box}>
      <button className={`icon${pressing ? ' ringing' : ''}`} aria-expanded={open} aria-label={`Notifications${pressing ? `, ${pressing} need someone` : ''}`} onClick={() => setOpen(!open)}><Icon name="bell" />{pressing > 0 && <b>{pressing}</b>}</button>
      {open && <div className="menu-panel wide"><h2>Notifications</h2>{data?.items.length ? <Items items={data.items} /> : <p>Nothing is waiting for you.</p>}
        {!!data?.notices.length && <><h3>Notices</h3><ul className="board-notes">{data.notices.slice(0, 4).map((n) => <li key={n.id} className={n.level}>{n.text}</li>)}</ul></>}</div>}
    </div>
  )
}

export function QueueList({ queues, live }: { queues: QueueRef[]; live: Department[] | null }) {
  const found = live?.flatMap((d) => d.queues.filter((q) => queues.some((x) => x.id === q.id)).map((q) => ({ ...q, d }))) ?? []
  return (
    <div className="queue-list"><h1>{queues.length > 1 ? 'Queues' : 'Your queue'}</h1>
      {!queues.length && <p>No queues are assigned to you yet. Ask an administrator to add you to one.</p>}
      <ul>{found.map((q) => { const closed = closedReason(q, q.d.emergency); return (
        <li key={q.id}><Link to={`/queue/${q.id}`} style={lineStyle(q.d.color)}><span><strong>{q.name}</strong>{[q.detail, q.d.name].filter(Boolean).join(', ')}</span><b>{q.waiting}<small>waiting</small></b><em>{closed ?? (q.d.emergency ? 'The sickest first' : `Wait ${waitText(q.wait)}`)}</em></Link></li>) })}</ul>
    </div>
  )
}

const MAY: Record<string, string> = { refund: 'Give refunds', discount: 'Give discounts', stock: 'Change the medicine stock', rota: 'Plan the rota', insights: 'See the insights', money: 'See the money report' }
export function Profile({ user, queues }: { user: User; queues: QueueRef[] }) {
  const portal = portalOf(user.portal)!
  const [login, setLogin] = useState<{ on: boolean } | null>(null)
  useEffect(() => { api<{ on: boolean }>('/my/security').then(setLogin).catch(() => {}) }, [])
  return (
    <div className="profile">
      <header style={lineStyle(portal.color)}><i>{user.name.replace(/^Dr\. /, '').split(' ').map((w) => w[0]).slice(0, 2).join('')}</i><div><h1>{user.name}</h1><p>{portal.name} portal</p></div></header>
      <dl className="facts"><div><dt>Email</dt><dd>{user.email}</dd></div><div><dt>Phone</dt><dd>{user.phone || 'Not given'}</dd></div>
        <div><dt>Works in</dt><dd>{queues.length > 6 ? `All ${queues.length} queues` : queues.map((q) => q.name).join(', ') || portal.name}</dd></div>
        <div><dt>May also</dt><dd>{user.can.length ? user.can.map((c) => MAY[c] ?? c).join(', ') : 'Nothing beyond this portal’s work'}</dd></div>
        <div><dt>Two-step login</dt><dd>{login ? login.on ? 'On' : 'Off' : 'Loading…'}</dd></div></dl>
      <p className="muted">An administrator changes names, contact details and what each person may do.</p>
      <Security />
    </div>
  )
}
