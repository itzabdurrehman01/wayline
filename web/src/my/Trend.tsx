import { useRef, useState } from 'react'
import { dayName, t } from '../../../mobile/src/lib/language.ts'
import { useWidth } from '../ui.tsx'
import { year } from './parts.tsx'

/** One reading over time. With `low`, each day is a bar between two numbers, as blood pressure is written. */
export type Point = { day: string; value: number; low?: number }
export function Trend({ name, unit, points, usual, scale }: { name: string; unit: string; points: Point[]; usual?: [number, number]; scale?: [number, number] }) {
  const box = useRef<HTMLDivElement>(null), width = useWidth(box)
  const [at, setAt] = useState<number | null>(null)
  const all = points.flatMap((p) => [p.value, p.low ?? p.value]).concat(usual ?? [], scale ?? []) // a fixed scale stops small, normal changes from looking large
  const min = Math.min(...all), max = Math.max(...all), pad = (max - min || Math.abs(max) || 1) * 0.18
  const H = 170, L = 44, R = 18, T = 14, B = 28
  const first = Date.parse(points[0].day), span = Date.parse(points.at(-1)!.day) - first || 1
  const x = (p: Point) => L + (points.length === 1 ? 0.5 : (Date.parse(p.day) - first) / span) * (width - L - R)
  const y = (v: number) => T + (1 - (v - (min - pad)) / (max - min + pad * 2)) * (H - T - B)
  const show = (p: Point) => `${p.value}${p.low === undefined ? '' : `/${p.low}`} ${unit}`
  const p = at === null ? null : points[at]
  const nearest = (clientX: number, left: number) => setAt(points.reduce((best, q, i) => Math.abs(x(q) - (clientX - left)) < Math.abs(x(points[best]) - (clientX - left)) ? i : best, 0))
  return (
    <figure className="my-trend" dir="ltr">
      <div ref={box} onPointerMove={(e) => nearest(e.clientX, e.currentTarget.getBoundingClientRect().left)} onPointerLeave={() => setAt(null)}>
        {width > 0 && <svg width={width} height={H} role="img" aria-label={`${t(name)}: ${points.map((q) => `${dayName(q.day)} ${show(q)}`).join('; ')}`}>
          {usual && <><rect x={L} width={width - L - R} y={y(usual[1])} height={y(usual[0]) - y(usual[1])} className="band" /></>}
          {[min, max].map((v) => <g key={v}><line x1={L} x2={width - R} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 8} y={y(v) + 4} textAnchor="end">{Math.round(v * 10) / 10}</text></g>)}
          {p && <line x1={x(p)} x2={x(p)} y1={T} y2={H - B} className="cross" />}
          {points[0].low === undefined ? <><polyline points={points.map((q) => `${x(q)},${y(q.value)}`).join(' ')} className="trace" />{points.map((q, i) => <circle key={i} cx={x(q)} cy={y(q.value)} r={at === i ? 6.5 : 5} />)}</>
            : points.map((q, i) => <line key={i} x1={x(q)} x2={x(q)} y1={y(q.value)} y2={y(q.low!)} className="bar" />)}
          <text x={points.length === 1 ? x(points[0]) : L} y={H - 6} textAnchor={points.length === 1 ? 'middle' : 'start'}>{dayName(points[0].day, false)}</text>{points.length > 1 && <text x={width - R} y={H - 6} textAnchor="end">{dayName(points.at(-1)!.day, false)}</text>}
        </svg>}
        {p && <p className="tip" style={{ left: Math.min(Math.max(x(p), 70), width - 70) }}><b>{show(p)}</b>{year(p.day)}</p>}
      </div>
      <details><summary>{t('Show as a table')}</summary><table><tbody>{[...points].reverse().map((q, i) => <tr key={i}><th>{year(q.day)}</th><td>{show(q)}</td></tr>)}</tbody></table></details>
    </figure>
  )
}
