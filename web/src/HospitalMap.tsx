/** @jsxImportSource ./say */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLive } from './api.ts'
import { BranchPicker, lineStyle, useBranch, useWidth, waitText } from './ui.tsx'

type Line = {
  id: number; name: string; detail: string; status: string; department: string; departmentId: number; location: string; color: string
  branchId: number; entry: boolean; emergency: boolean; waiting: number; served: number; wait: { low: number; high: number }; rooms: { id: number; name: string }[]
}
type Person = { visit: number; queueId: number; token: string; status: 'waiting' | 'called' | 'serving'; roomId: number | null; checkedIn: boolean }
export type Data = { lines: Line[]; people: Person[] }
type Point = [number, number]
type Station = { line: Line; x: number; y: number; h: number; tail: number }

const SIGN = 196, HEAD = 34, ROOM = 30, DOT = 14, GAP = 33

/** A right-angled path with rounded corners, like tape on a hospital floor. */
function floorLine(points: Point[]) {
  let d = `M${points[0].join()}`
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i], next = points[i + 1]
    if (!next) { d += `L${x},${y}`; break }
    const [px, py] = points[i - 1]
    const before = Math.hypot(x - px, y - py), after = Math.hypot(next[0] - x, next[1] - y)
    const r = Math.min(18, before / 2, after / 2)
    if (r < 1) { d += `L${x},${y}`; continue }
    d += `L${x + (px - x) / before * r},${y + (py - y) / before * r}Q${x},${y} ${x + (next[0] - x) / after * r},${y + (next[1] - y) / after * r}`
  }
  return d
}

// On wide screens, one column for every department people can walk into and one for each
// department they’re sent on to. Otherwise one line per row.
function plan(lines: Line[], width: number) {
  const departments = [...new Map(lines.map((l) => [l.departmentId, l])).values()]
  const signHeight = (l: Line) => HEAD + l.rooms.length * ROOM + 8
  const stations: Station[] = [], paths: { d: string; color: string }[] = [], titles: { text: string; x: number; y: number; end?: boolean }[] = []
  const own = (d: Line) => lines.filter((l) => l.departmentId === d.departmentId)
  const entry = departments.filter((d) => d.entry)
  const columns = [...(entry.length ? [entry] : []), ...departments.filter((d) => !d.entry).map((d) => [d])]
  const wide = width >= 940 && columns.length > 1 && columns.length <= 4

  if (!wide) {
    let y = 0
    for (const d of departments) {
      titles.push({ text: `${d.department}, ${d.location.toLowerCase()}`, x: 0, y: y + 20 })
      y += 34
      const top = y
      for (const line of own(d)) {
        const h = signHeight(line)
        stations.push({ line, x: width - SIGN, y: y + h / 2, h, tail: 34 })
        paths.push({ color: d.color, d: floorLine([[6, top], [6, y + h / 2], [width - SIGN, y + h / 2]]) })
        y += h + 26
      }
      y += 10
    }
    return { stations, paths, titles, height: Math.max(y - 26, 0), wide }
  }

  const pitch = (width - 28) / columns.length
  const height = Math.max(430, ...columns.map((c) => c.flatMap(own).reduce((n, l) => n + signHeight(l) + 58, 40)))
  columns.forEach((group, column) => {
    const rows = group.flatMap(own)
    // Later departments sit at different heights, so their lines pass clear of each other.
    const from = column ? (column - 1) / (columns.length - 1) : 0, share = column ? 1 / (columns.length - 1) : 1
    const start = 28 + column * pitch
    rows.forEach((line, i) => {
      const y = 24 + (height - 24) * (from + share * (i + 0.5) / rows.length)
      stations.push({ line, x: start + pitch - SIGN, y, h: signHeight(line), tail: start + (column ? 74 : 26) })
    })
    for (const d of group) titles.push({ text: `${d.department}, ${d.location.toLowerCase()}`, x: start + pitch - (column === columns.length - 1 ? 0 : SIGN), end: column === columns.length - 1, y: Math.min(...stations.filter((s) => s.line.departmentId === d.departmentId).map((s) => s.y - s.h / 2)) - 12 })
  })
  const inColumn = (column: number) => stations.filter((s) => columns[column].some((d) => d.departmentId === s.line.departmentId))
  const first = inColumn(0)
  for (const s of first) paths.push({ color: s.line.color, d: floorLine([[8, height / 2 + 12], [8, s.y], [s.x + 20, s.y]]) })
  // Every referral line starts at each sign before it and ends at its own.
  for (let column = columns.length - 1; column > 0; column--) {
    const targets = inColumn(column)
    for (let before = 0; before < column; before++) {
      const x = 28 + (before + 1) * pitch + 12 + (column - before - 1) * 20
      for (const s of inColumn(before)) for (const t of targets) {
        const out = s.y + (column - before - 1 - (columns.length - before - 2) / 2) * 20
        paths.push({ color: t.line.color, d: floorLine([[s.x + SIGN - 20, out], [x, out], [x, t.y], [t.x + 20, t.y]]) })
      }
    }
  }
  return { stations, paths, titles, height: height + 20, wide }
}

export function HospitalMap({ highlight, onData }: { highlight?: number; onData?: (d: Data) => void }) {
  const [ids, setIds] = useState<number[]>([])
  const { data, error } = useLive<Data>('/map', ids)
  const box = useRef<HTMLDivElement>(null)
  const width = useWidth(box)
  useEffect(() => { if (data) { setIds(data.lines.map((l) => l.id)); onData?.(data) } }, [data, onData])
  const { branches, branch } = useBranch()
  // Someone following their own visit always sees the building they're in.
  const own = data?.lines.find((l) => l.id === data.people.find((p) => p.visit === highlight)?.queueId)?.branchId
  const shown = own ?? branch?.id
  const layout = useMemo(() => data && width && shown ? plan(data.lines.filter((l) => l.branchId === shown), width) : null, [data, width, shown])

  const placed = layout && data ? data.people.flatMap((p) => {
    const s = layout.stations.find((s) => s.line.id === p.queueId)
    if (!s) return []
    if (p.status !== 'waiting') {
      const room = s.line.rooms.findIndex((r) => r.id === p.roomId)
      return room < 0 ? [] : [{ ...p, x: s.x + 22, y: s.y - s.h / 2 + HEAD + ROOM * (room + 0.5), hidden: false }]
    }
    const index = data.people.filter((o) => o.queueId === p.queueId && o.status === 'waiting').indexOf(p)
    const fits = Math.max(1, Math.floor((s.x - s.tail - 12) / GAP))
    const you = p.visit === highlight
    const slot = you ? Math.min(index, fits - 1) : index
    return [{ ...p, x: s.x - 24 - slot * GAP, y: s.y, hidden: !you && index >= fits }]
  }).sort((a, b) => a.visit - b.visit) : []

  return (
    <div className="map" ref={box}>
      {!own && branches.length > 1 && <BranchPicker />}
      {error && !data && <p className="error" role="alert">{error}</p>}
      {!layout && !error && <p className="map-wait">Loading the live map…</p>}
      {layout && data && <>
        <svg width={width} height={layout.height} role="img" aria-label="Live map of the hospital. The table of queues says the same in words.">
          {layout.paths.map((p, i) => <path key={i} d={p.d} className="floor" style={lineStyle(p.color)} />)}
          {layout.titles.map((t) => <text key={t.text} x={t.x} y={t.y} textAnchor={t.end ? 'end' : 'start'} className="map-title">{t.text}</text>)}
          {layout.stations.map((s) => {
            const top = s.y - s.h / 2
            return (
              <g key={s.line.id} style={lineStyle(s.line.color)}>
                <text x={s.tail} y={s.y - 26} className="map-note">{s.line.waiting ? s.line.emergency || s.x - s.tail < 175 ? `${s.line.waiting} waiting` : `${s.line.waiting} waiting, ${waitText(s.line.wait)}` : 'No wait'}</text>
                <rect x={s.x} y={top} width={SIGN} height={s.h} rx="10" className="map-sign" />
                <text x={s.x + 14} y={top + 24} className="map-name">{s.line.name}</text>
                {s.line.rooms.map((r, i) => {
                  const inside = data.people.find((p) => p.roomId === r.id && p.status !== 'waiting')
                  const y = top + HEAD + ROOM * (i + 0.5)
                  return <g key={r.id}><circle cx={s.x + 22} cy={y} r="9" className="map-seat" />
                    <text x={s.x + 46} y={y + 5} className="map-room">{r.name}</text>
                    <text x={s.x + SIGN - 14} y={y + 5} textAnchor="end" className="map-token">{inside?.token ?? (s.line.status === 'open' ? 'Free' : s.line.status === 'paused' ? 'Paused' : 'Closed')}</text></g>
                })}
              </g>
            )
          })}
          {placed.map((p) => (
            <g key={p.visit} className={`person ${p.status}${p.checkedIn ? '' : ' away'}${p.visit === highlight ? ' you' : ''}`}
              style={{ ...lineStyle(data.lines.find((l) => l.id === p.queueId)?.color), transform: `translate(${p.x}px, ${p.y}px)`, opacity: p.hidden ? 0 : 1 }}>
              <title>{`${p.token}, ${p.status === 'waiting' ? p.checkedIn ? 'waiting' : 'not here yet' : p.status === 'called' ? 'called now' : 'being seen'}`}</title>
              <circle r={DOT} /><text y="4.5" textAnchor="middle">{Number(p.token.split('-')[1])}</text>
              {p.visit === highlight && <text {...(p.status === 'waiting' ? { y: -24 } : { x: -40, y: 5 })} textAnchor="middle" className="map-you">You</text>}
            </g>
          ))}
        </svg>
        <div className="sr"><table><caption>Queues now</caption><thead><tr><th>Queue</th><th>Department</th><th>Waiting</th><th>Seen today</th></tr></thead>
          <tbody>{data.lines.map((l) => <tr key={l.id}><th scope="row">{l.name}</th><td>{l.department}</td><td>{l.waiting}</td><td>{l.served}</td></tr>)}</tbody></table></div>
      </>}
    </div>
  )
}

export const MapKey = () => (
  <ul className="map-key">
    <li><i className="k-wait" />Waiting</li><li><i className="k-away" />Not here yet</li><li><i className="k-call" />Called now</li><li><i className="k-seen" />Being seen</li>
  </ul>
)
