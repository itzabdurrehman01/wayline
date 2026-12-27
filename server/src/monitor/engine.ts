// Finds patients getting worse in a stream of bedside readings, without an alarm for every loose sensor.
// This is VitalWatch's detection (github.com/muhmmadalikhan94/vitalwatch, MIT, copyright 2026 Muhammad Ali Khan)
// rewritten for this server. test/monitor.test.ts checks it against the original, reading by reading.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'

export const VITALS = ['hr', 'spo2', 'rr', 'sbp', 'dbp', 'temp'] as const
export type Vital = (typeof VITALS)[number]
type Signal = Vital | 'si' // si is the shock index: heart rate divided by upper blood pressure
const SIGNALS: Signal[] = [...VITALS, 'si']
export type Reading = Record<Vital, number | null> & { at: number; oxygen: boolean; scale2: boolean; confused: boolean } // `at` is in seconds
type Values = Record<Signal, number | null>

const SHORT = 60, LONG = 300
const JUMP: Record<Signal, number> = { hr: 25, spo2: 6, rr: 8, sbp: 30, dbp: 25, temp: 0.6, si: 0.35 } // more than a body can change in one reading
const FLOOR: Record<Signal, number> = { hr: 3, spo2: 1, rr: 1.5, sbp: 5, dbp: 4, temp: 0.15, si: 0.05 }

/**
 * The readings of the last so many seconds, by the monitor's own clock. It keeps running sums as VitalWatch does, because
 * the model was trained on them and can tell their rounding (such as -0.00000000000000002 instead of 0) from a fresh sum.
 */
class Recent {
  items: [at: number, value: number][] = []
  private jumps: [at: number, size: number][] = []
  private before: number | null = null
  private middle: number | null = null
  private from: [at: number, value: number] | null = null // what the sums are measured from
  private v = 0; private vv = 0; private t = 0; private tt = 0; private tv = 0
  private changes = 0
  readonly span: number
  constructor(span: number) { this.span = span }
  private count([at, value]: [number, number], sign: 1 | -1) {
    const t = at - this.from![0], v = value - this.from![1]
    this.v += sign * v; this.vv += sign * v * v; this.t += sign * t; this.tt += sign * t * t; this.tv += sign * t * v
  }
  private clear() { this.v = this.vv = this.t = this.tt = this.tv = 0; this.from = null; this.changes = 0 }
  add(at: number, value: number) {
    this.from ??= [at, value]
    this.items.push([at, value])
    this.count([at, value], 1)
    if (this.before !== null) this.jumps.push([at, Math.abs(value - this.before)])
    this.before = value
    this.changes++
    this.forget(at)
    if (this.changes < 4096) return
    // Start the sums again now and then, so rounding never builds up.
    this.clear()
    if (!this.items.length) return
    this.from = [...this.items.at(-1)!]
    for (const item of this.items) this.count(item, 1)
  }
  forget(now: number) {
    const from = now - this.span
    while (this.items.length && this.items[0][0] <= from) { this.count(this.items.shift()!, -1); this.changes++ }
    while (this.jumps.length && this.jumps[0][0] <= from) this.jumps.shift()
    if (!this.items.length) { this.clear(); this.before = null }
    this.middle = null
  }
  get n() { return this.items.length }
  get mean() { return this.n ? this.from![1] + this.v / this.n : NaN }
  get sd() { return this.n < 2 ? this.n ? 0 : NaN : Math.sqrt(Math.max(0, (this.vv - this.v * this.v / this.n) / this.n)) }
  get min() { return this.n ? Math.min(...this.items.map(([, v]) => v)) : NaN }
  get max() { return this.n ? Math.max(...this.items.map(([, v]) => v)) : NaN }
  get jump() { return this.jumps.reduce((m, [, d]) => Math.max(m, d), 0) }
  get median() {
    if (this.middle !== null) return this.middle
    if (!this.n) return NaN
    const v = this.items.map(([, x]) => x).sort((a, b) => a - b), half = v.length >> 1
    return this.middle = v.length % 2 ? v[half] : 0.5 * (v[half - 1] + v[half])
  }
  /** Change per minute, from the best straight line. */
  get slope() {
    if (this.n < 3) return 0
    const spread = this.n * this.tt - this.t * this.t
    return spread <= 1e-9 ? 0 : 60 * (this.n * this.tv - this.t * this.v) / spread
  }
}

/** What's normal for this one patient. Unusual values count for little, so getting worse never becomes the new normal. */
class Usual {
  mean = NaN
  n = 0
  private variance: number
  private last = 0
  private readonly floor: number
  constructor(floor: number) { this.floor = floor; this.variance = floor * floor }
  get ready() { return this.n >= 24 }
  get sd() { return Math.max(Math.sqrt(this.variance), this.floor) }
  learn(at: number, value: number) {
    if (this.n === 0) this.mean = value
    else if (this.n < 24) {
      const d = value - this.mean
      this.mean += d / (this.n + 1)
      this.variance += (d * (value - this.mean) - this.variance) / (this.n + 1)
    } else {
      const gap = Math.max(at - this.last, 0)
      let share = gap > 0 ? 1 - Math.exp(-gap / 7200) : 0
      if (Math.abs(value - this.mean) > 3 * this.sd) share /= 20
      const d = value - this.mean
      this.mean += share * d
      this.variance = (1 - share) * (this.variance + share * d * d)
    }
    this.n++
    this.last = at
  }
}

// ---- NEWS2, the early warning score of the Royal College of Physicians (2017) ----
/** Halves go to the even number, as in the original, so both versions agree on every score. */
const whole = (x: number) => { const down = Math.floor(x), rest = x - down; return rest === 0.5 ? down + (down % 2 ? 1 : 0) : Math.round(x) }
const tenth = (x: number) => Number.isInteger(x * 4) && (x * 4) % 2 ? whole(x * 10) / 10 : Number(x.toFixed(1))
/** The first limit the value is at or under decides the points. */
const points = (x: number, steps: [upTo: number, points: number][], over: number) => steps.find(([upTo]) => x <= upTo)?.[1] ?? over
export type Score = { total: number; parts: Record<string, number> }
export function news2(v: Record<'hr' | 'spo2' | 'rr' | 'sbp' | 'temp', number | null>, r: { oxygen: boolean; scale2: boolean; confused: boolean }): Score {
  const of = (x: number | null, score: (x: number) => number) => x === null || Number.isNaN(x) ? 0 : score(x)
  const parts = {
    breathing: of(v.rr, (x) => points(whole(x), [[8, 3], [11, 1], [20, 0], [24, 2]], 3)),
    // Some lung patients live at 88 to 92%. For them, too much oxygen is the danger.
    oxygen: of(v.spo2, (x) => {
      const s = whole(x)
      if (!r.scale2) return points(s, [[91, 3], [93, 2], [95, 1]], 0)
      return s <= 87 ? points(s, [[83, 3], [85, 2]], 1) : s <= 92 || !r.oxygen ? 0 : points(s, [[94, 1], [96, 2]], 3)
    }),
    'extra oxygen': r.oxygen ? 2 : 0,
    pressure: of(v.sbp, (x) => points(whole(x), [[90, 3], [100, 2], [110, 1], [219, 0]], 3)),
    pulse: of(v.hr, (x) => points(whole(x), [[40, 3], [50, 1], [90, 0], [110, 1], [130, 2]], 3)),
    confusion: r.confused ? 3 : 0,
    temperature: of(v.temp, (x) => points(tenth(x), [[35, 3], [36, 1], [38, 0], [39, 1]], 2)),
  }
  return { total: Object.values(parts).reduce((a, b) => a + b, 0), parts }
}

// ---- The trained model ----
type Tree = ([-1, number] | [feature: number, limit: number, left: number, right: number, missingLeft: number])[]
type Model = { base: number; trees: Tree[] }
export function loadModel(file = path.resolve(import.meta.dirname, '../../models/vitals-model.json.gz')): Model | null {
  // Without it, the rules still work. They're only less good at ignoring loose sensors.
  if (!existsSync(file)) { console.error('The bedside risk model is missing, so monitors use rules only.'); return null }
  return JSON.parse(gunzipSync(readFileSync(file)).toString()) as Model
}
function risk(model: Model, features: number[]) {
  let sum = model.base
  for (const tree of model.trees) {
    let node = tree[0]
    while (node[0] !== -1) {
      const [feature, limit, left, right, missingLeft] = node as [number, number, number, number, number], x = features[feature]
      node = tree[(Number.isNaN(x) ? missingLeft : x <= limit) ? left : right]
    }
    sum += node[1]!
  }
  return 1 / (1 + Math.exp(-sum))
}

// ---- What counts as wrong ----
type Finding = { category: string; severity: number; score: number; reasons: string[] }
const LIMITS: [category: string, signal: Vital, over: boolean, limit: number, severe: number][] = [
  ['Fast heartbeat', 'hr', true, 130, 150], ['Slow heartbeat', 'hr', false, 45, 38], ['Low oxygen', 'spo2', false, 90, 85],
  ['Fast breathing', 'rr', true, 25, 30], ['Slow breathing', 'rr', false, 8, 6], ['Low blood pressure', 'sbp', false, 90, 80],
  ['High blood pressure', 'sbp', true, 185, 200], ['Fever', 'temp', true, 38.4, 39.2], ['Low temperature', 'temp', false, 35, 34],
]
const WORSE = 'Getting worse'
const NAMES: Record<Signal, [name: string, unit: string, places: number]> = {
  hr: ['Pulse', '', 0], spo2: ['Oxygen', '%', 0], rr: ['Breaths a minute', '', 0], sbp: ['Upper blood pressure', '', 0], dbp: ['Lower blood pressure', '', 0], temp: ['Temperature', ' °C', 1], si: ['Pulse for each unit of pressure', '', 2],
}
const say = (s: Signal, x: number) => `${NAMES[s][0]} ${x.toFixed(NAMES[s][2])}${NAMES[s][1]}`
const VETO = 0.6, SURE = 0.95 // chosen on VitalWatch's validation ward

class Patient {
  short = Object.fromEntries(SIGNALS.map((s) => [s, new Recent(SHORT)])) as Record<Signal, Recent>
  long = Object.fromEntries(SIGNALS.map((s) => [s, new Recent(LONG)])) as Record<Signal, Recent>
  usual = Object.fromEntries(SIGNALS.map((s) => [s, new Usual(FLOOR[s])])) as Record<Signal, Usual>
  missing = new Recent(SHORT)
  last = -Infinity

  observe(at: number, values: Values) {
    for (const s of SIGNALS) for (const w of [this.short[s], this.long[s]]) if (values[s] === null) w.forget(at); else w.add(at, values[s])
    this.missing.add(at, VITALS.filter((s) => values[s] === null).length / VITALS.length)
    this.last = at
  }
  trusted = (s: Signal, long = false) => (long ? this.long : this.short)[s].jump <= JUMP[s]
  /** The middle of the window, or null if a jump says the sensor slipped. */
  steady(s: Signal, long = false) {
    const w = (long ? this.long : this.short)[s]
    return w.n && this.trusted(s, long) ? w.median : null
  }
  features(r: Reading, values: Values, score: number) {
    const x: number[] = []
    for (const s of SIGNALS) {
      const a = this.short[s], b = this.long[s], u = this.usual[s]
      x.push(values[s] ?? NaN, a.mean, a.sd, a.min, a.max, b.mean, b.sd, b.n ? b.slope : NaN,
        u.ready ? (a.mean - u.mean) / u.sd : NaN, u.ready ? (b.mean - u.mean) / u.sd : NaN, a.jump, a.median)
    }
    return [...x, score, this.missing.n ? this.missing.mean : 0, Number(r.oxygen), Number(r.scale2), Number(r.confused)]
  }
  /** The signals furthest from this patient's own normal, in words. */
  changes(least = 2) {
    return SIGNALS.filter((s) => s !== 'dbp' && this.usual[s].ready && this.short[s].n && this.trusted(s))
      .map((s) => ({ s, now: this.short[s].median, far: Math.abs(this.short[s].median - this.usual[s].mean) / this.usual[s].sd }))
      .filter((c) => c.far >= least).sort((a, b) => b.far - a.far).slice(0, 3)
      .map((c) => `${say(c.s, c.now)}, usually ${this.usual[c.s].mean.toFixed(NAMES[c.s][2])}`)
  }
  rules(r: Reading, score: Score): Finding[] {
    const found: Finding[] = []
    for (const [category, s, over, usualLimit, usualSevere] of LIMITS) {
      const long = s === 'temp', w = (long ? this.long : this.short)[s]
      if (w.n < 6 || !this.trusted(s, long)) continue
      const [limit, severe] = s === 'spo2' && r.scale2 ? [85, 80] : [usualLimit, usualSevere]
      const beyond = (x: number, l: number) => over ? x > l : x < l
      if (!beyond(w.median, limit)) continue
      const share = w.items.filter(([, x]) => beyond(x, limit)).length / w.n
      if (share < 0.7) continue
      found.push({ category, severity: beyond(w.median, severe) ? 3 : 2, score: share, reasons: [`${say(s, w.median)} for ${long ? 'five minutes' : 'a minute'}. The limit is ${limit}.`] })
    }
    if (score.total >= 5) found.push({ category: WORSE, severity: score.total >= 7 ? 3 : 2, score: score.total / 10,
      reasons: [`Early warning score ${score.total}: ${Object.entries(score.parts).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ')}`] })
    return found
  }
}

export type Change = { episode: number; category: string; status: 'raised' | 'escalated' | 'resolved'; severity: number; reasons: string[]; onset: number; at: number; score: number; risk: number | null }
type Episode = { hits: number; misses: number; active: boolean; severity: number; onset: number; quietUntil: number; id: number }
/** Decides when something wrong becomes an alert, and when it's over, so alerts don't flicker. */
class Alerts {
  episodes = new Map<string, Episode>()
  private next = 1
  readonly after: number; readonly clear: number; readonly quiet: number
  constructor(after: number, clear: number, quiet: number) { this.after = after; this.clear = clear; this.quiet = quiet }
  update(at: number, findings: Finding[], score: number, p: number | null): Change[] {
    const out: Change[] = [], seen = new Map<string, Finding>()
    for (const f of findings) { const s = seen.get(f.category); if (!s || f.severity > s.severity || (f.severity === s.severity && f.score > s.score)) seen.set(f.category, f) }
    const tell = (category: string, e: Episode, status: Change['status'], reasons: string[]) => out.push({ episode: e.id, category, status, severity: e.severity, reasons, onset: e.onset, at, score, risk: p })
    for (const [category, f] of seen) {
      let e = this.episodes.get(category)
      if (!e) this.episodes.set(category, e = { hits: 0, misses: 0, active: false, severity: 0, onset: 0, quietUntil: -Infinity, id: 0 })
      e.misses = 0
      e.hits++
      if (e.hits === 1 && !e.active) e.onset = at
      if (!e.active) {
        // An emergency is told even in the quiet time after the last alert.
        if (e.hits >= this.after && (at >= e.quietUntil || f.severity >= 3)) { e.active = true; e.severity = f.severity; e.id = this.next++; tell(category, e, 'raised', f.reasons) }
      } else if (f.severity > e.severity) { e.severity = f.severity; tell(category, e, 'escalated', f.reasons) }
    }
    for (const [category, e] of this.episodes) {
      if (seen.has(category)) continue
      e.hits = 0
      if (!e.active) { if (e.quietUntil <= at) this.episodes.delete(category); continue }
      if (++e.misses < this.clear) continue
      tell(category, e, 'resolved', ['Back to normal'])
      Object.assign(e, { active: false, misses: 0, quietUntil: at + this.quiet })
    }
    return out
  }
}

export type Judged = { score: Score; risk: number | null; changes: Change[]; plainAlarms: number; usual: Partial<Record<Vital, number>>; loose: Vital[] }
/** Follows one patient. Give it readings in order; late or repeated ones are ignored. */
export class Watcher {
  private patient = new Patient()
  private alerts = new Alerts(2, 24, 600)
  private plain = new Alerts(1, 1, 0) // what an ordinary bedside monitor would do: ring for any one reading past a limit
  private readonly model: Model | null
  constructor(model: Model | null) { this.model = model }
  read(r: Reading): Judged | null {
    const p = this.patient
    if (r.at <= p.last) return null
    const values: Values = { hr: r.hr, spo2: r.spo2, rr: r.rr, sbp: r.sbp, dbp: r.dbp, temp: r.temp, si: r.hr !== null && r.sbp ? r.hr / r.sbp : null }
    p.observe(r.at, values)
    const score = news2({ hr: p.steady('hr'), spo2: p.steady('spo2'), rr: p.steady('rr'), sbp: p.steady('sbp'), temp: p.steady('temp', true) }, r)
    const chance = this.model ? risk(this.model, p.features(r, values, score.total)) : null
    for (const s of SIGNALS) if (values[s] !== null) p.usual[s].learn(r.at, values[s])
    // The model may silence a rule it doesn't believe, but never an emergency score.
    let findings = p.rules(r, score).filter((f) => chance === null || chance >= VETO || (f.category === WORSE && score.total >= 7))
    if (chance !== null && chance >= SURE && !findings.length) findings = [{ category: WORSE, severity: chance >= 0.99 ? 3 : 2, score: chance, reasons: ['Early sign, before any limit is passed', ...p.changes()] }]
    const single = LIMITS.flatMap(([category, s, over, limit]): Finding[] => {
      const x = values[s as Vital], l = s === 'spo2' && r.scale2 ? 85 : limit
      return x !== null && (over ? x > l : x < l) ? [{ category, severity: 2, score: 1, reasons: [] }] : []
    })
    return {
      score, risk: chance, changes: this.alerts.update(r.at, findings, score.total, chance),
      plainAlarms: this.plain.update(r.at, single, score.total, null).filter((c) => c.status === 'raised').length,
      usual: Object.fromEntries(VITALS.filter((s) => p.usual[s].ready).map((s) => [s, p.usual[s].mean])),
      loose: VITALS.filter((s) => r[s] === null || !p.trusted(s)),
    }
  }
}
