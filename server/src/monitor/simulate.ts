// Demo only. Invented patients for the bedside monitors, after VitalWatch's simulator (MIT, see engine.ts):
// everyone has their own normal, most illness creeps in slowly, and sensors often slip.
import { VITALS, type Reading, type Vital } from './engine.ts'

type Numbers = Record<Vital, number>
const each = (make: (v: Vital, i: number) => number) => Object.fromEntries(VITALS.map((v, i) => [v, make(v, i)])) as Numbers
const WANDER = [3.5, 0.7, 1.2, 5, 3.5, 0.12], SLOW = [180, 240, 240, 600, 600, 1800], NOISE = [1, 0.4, 0.8, 2.5, 2, 0.05]
const RANGE: Record<Vital, [number, number]> = { hr: [25, 220], spo2: [50, 100], rr: [4, 60], sbp: [50, 260], dbp: [25, 160], temp: [32, 42.5] }

type Effect = ['to' | 'by', number, number]
type Illness = { effects: Partial<Record<Vital, Effect>>; ramp: [number, number]; stay: [number, number]; ease: [number, number]; confused?: number }
const ILLNESS: Record<string, Illness> = {
  fast: { effects: { hr: ['to', 128, 160], rr: ['by', 2, 5] }, ramp: [60, 240], stay: [600, 1800], ease: [120, 480] },
  slow: { effects: { hr: ['to', 36, 45], sbp: ['by', -20, -8] }, ramp: [60, 180], stay: [300, 1200], ease: [60, 240] },
  oxygen: { effects: { spo2: ['to', 81, 88], rr: ['by', 5, 10], hr: ['by', 10, 20] }, ramp: [120, 480], stay: [600, 1800], ease: [300, 900] },
  pressure: { effects: { sbp: ['to', 72, 86], dbp: ['to', 38, 50], hr: ['by', 15, 30] }, ramp: [180, 600], stay: [900, 2400], ease: [300, 900] },
  breathing: { effects: { rr: ['to', 27, 36], spo2: ['by', -7, -3], hr: ['by', 12, 25] }, ramp: [180, 600], stay: [600, 1800], ease: [300, 900] },
  sepsis: { effects: { temp: ['to', 38.6, 39.8], hr: ['by', 28, 45], rr: ['to', 23, 30], sbp: ['by', -40, -22], dbp: ['by', -22, -12], spo2: ['by', -5, -2] }, ramp: [900, 1800], stay: [1800, 3600], ease: [900, 1800], confused: 0.4 },
}
// What goes wrong with a sensor, how often in an hour, and for how many seconds.
const SLIPS: [kind: 'clip' | 'moving' | 'cuff' | 'lead' | 'walk', perHour: number, seconds: [number, number]][] =
  [['clip', 1.5, [5, 40]], ['moving', 1.5, [5, 25]], ['cuff', 0.6, [0, 0]], ['lead', 0.4, [10, 90]], ['walk', 0.4, [120, 420]]]
const smooth = (x: number) => { const k = Math.min(Math.max(x, 0), 1); return k * k * (3 - 2 * k) }

export class SimulatedPatient {
  private usual: Numbers
  private wander: Numbers
  private ill?: { from: number; peak: number; easing: number; end: number; change: Numbers; confused: boolean }
  private well = 0 // when the last illness ended
  private slips: { kind: string; from: number; to: number; size: number }[] = []
  private readonly scale2: boolean; private readonly oxygen: boolean; private readonly random: () => number
  constructor(o: { scale2: boolean; oxygen: boolean; random?: () => number }) {
    this.scale2 = o.scale2; this.oxygen = o.oxygen; this.random = o.random ?? Math.random
    const sbp = this.between(108, 142)
    this.usual = { hr: this.between(62, 90), spo2: o.scale2 ? this.between(88.5, 92) : this.between(95.5, 98.5), rr: this.between(12, 18), sbp, dbp: sbp * 0.62 + this.normal() * 4, temp: this.between(36.4, 37.1) }
    this.wander = each((_, i) => this.normal() * WANDER[i])
  }
  private between = (low: number, high: number) => low + this.random() * (high - low)
  private normal = () => Math.sqrt(-2 * Math.log(1 - this.random())) * Math.cos(2 * Math.PI * this.random())

  /** Starts an illness, as if it had begun at that second. */
  fallIll(at: number, kind = Object.keys(ILLNESS)[Math.floor(this.random() * Object.keys(ILLNESS).length)]) {
    const s = ILLNESS[kind], peak = at + this.between(...s.ramp), easing = peak + this.between(...s.stay)
    const change = each((v) => {
      const e = s.effects[v]
      if (!e) return 0
      const x = this.between(e[1], e[2])
      return e[0] === 'by' ? x : x - this.usual[v] - (v === 'spo2' && this.scale2 ? 6 : 0)
    })
    this.ill = { from: at, peak, easing, end: easing + this.between(...s.ease), change, confused: this.random() < (s.confused ?? 0) }
  }
  read(at: number, every = 5): Reading {
    if (this.ill && at >= this.ill.end) { this.ill = undefined; this.well = at }
    if (!this.ill && at > this.well + 1200 && this.random() < 0.35 * every / 3600) this.fallIll(at)
    const i = this.ill
    const how = !i ? 0 : at < i.peak ? smooth((at - i.from) / (i.peak - i.from)) : at < i.easing ? 1 : 1 - smooth((at - i.easing) / (i.end - i.easing))
    const v: Record<Vital, number | null> = each((s, n) => {
      const keep = Math.exp(-every / SLOW[n])
      this.wander[s] = this.wander[s] * keep + WANDER[n] * Math.sqrt(1 - keep * keep) * this.normal()
      return this.usual[s] + this.wander[s] + (i ? i.change[s] * how : 0) + NOISE[n] * this.normal()
    })
    for (const [kind, rate, seconds] of SLIPS) if (this.random() < rate * every / 3600) this.slips.push({ kind, from: at, to: at + this.between(...seconds), size: this.random() })
    for (const s of this.slips) {
      const add = (k: Vital, x: number) => { if (v[k] !== null) v[k]! += x }
      if (s.kind === 'clip') { if (s.size < 0.5) v.spo2 = v.hr = null; else v.spo2 = this.between(50, 78) }
      if (s.kind === 'moving') { add('hr', 30 + 40 * s.size); add('spo2', -4 - 8 * s.size) }
      if (s.kind === 'cuff') { const x = (s.size < 0.5 ? -1 : 1) * this.between(35, 60); add('sbp', x); add('dbp', x / 2) }
      if (s.kind === 'lead') v.hr = v.spo2 = v.rr = v.sbp = v.dbp = null
      if (s.kind === 'walk') { const k = smooth((at - s.from) / 60) * smooth((s.to - at) / 60); add('hr', (18 + 17 * s.size) * k); add('rr', (4 + 4 * s.size) * k); add('sbp', (8 + 12 * s.size) * k) }
    }
    this.slips = this.slips.filter((s) => s.to > at)
    for (const s of VITALS) if (v[s] !== null) { const [low, high] = RANGE[s], x = Math.min(Math.max(v[s]!, low), high); v[s] = s === 'temp' ? Math.round(x * 10) / 10 : Math.round(x) }
    if (v.sbp !== null && v.dbp !== null && v.dbp > v.sbp - 15) v.dbp = v.sbp - 15
    return { ...v, at, oxygen: this.oxygen, scale2: this.scale2, confused: !!i?.confused && how > 0.6 }
  }
}
