// How many patients to expect in the next seven days, from the same weekdays before. It also
// tries itself on the last four weeks, using only what was known at the time, and says how far off it was.
import { pool } from './db.ts'

const WEEKS = 8, TRIED = 28, LEAST = 3, FADE = 0.8
type Hours = number[]
/** Arrivals by hour. The key is how many days ago. */
export type Past = Map<number, Hours>
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
const total = (past: Past, back: number) => sum(past.get(back) ?? [])

/** `target` is days ago: 0 is today and -1 is tomorrow. Newer weeks count for more. Days when the hospital saw nobody are left out. */
export function expect(past: Past, target: number): Hours | null {
  const hours = Array<number>(24).fill(0)
  let weights = 0, found = 0
  for (let week = 1; week <= WEEKS; week++) {
    const back = target + week * 7, day = past.get(back)
    if (back < 1 || !day) continue
    const weight = FADE ** found++
    weights += weight
    day.forEach((n, h) => { hours[h] += n * weight })
  }
  return found < LEAST ? null : hours.map((n) => n / weights)
}
/** Compares this with simply expecting the same as a week earlier. */
export function tryOut(past: Past) {
  let off = 0, simple = 0, seen = 0
  const misses: number[] = []
  for (let back = 1; back <= TRIED; back++) {
    const guess = expect(past, back), actual = total(past, back), before = total(past, back + 7)
    if (!guess || !actual || !before) continue
    const guessed = sum(guess)
    off += Math.abs(guessed - actual); simple += Math.abs(before - actual); seen += actual
    misses.push(Math.abs(guessed - actual) / guessed)
  }
  if (misses.length < 10) return null
  misses.sort((a, b) => a - b)
  return { days: misses.length, off: Math.round(100 * off / seen), simple: Math.round(100 * simple / seen), spread: misses[Math.ceil(misses.length * 0.8) - 1] }
}

export async function readForecast() {
  const { rows } = await pool.query(
    `SELECT current_date - t.day AS back, t.queue_id AS queue, extract(hour FROM t.joined_at)::int AS hour, count(*)::int AS n
     FROM tickets t WHERE t.day BETWEEN current_date - $1::int AND current_date - 1 AND t.status <> 'cancelled' GROUP BY 1, 2, 3`, [TRIED + WEEKS * 7])
  const { rows: queues } = await pool.query(
    `SELECT q.id, q.name, d.name || branch_tail(d.branch_id) AS department, d.self_join OR d.emergency AS entry, q.rota, (SELECT count(*) FROM counters c WHERE c.queue_id = q.id AND c.archived_at IS NULL)::int AS rooms,
            coalesce((SELECT avg(extract(epoch FROM finished_at - started_at) / 60) FROM tickets t WHERE t.queue_id = q.id AND t.status = 'done' AND t.day > current_date - 60 AND finished_at - started_at < interval '3 hours'), q.default_minutes)::float8 AS minutes
     FROM queues q JOIN departments d ON d.id = q.department_id WHERE q.archived_at IS NULL ORDER BY q.id`)
  const { rows: days } = await pool.query(
    `SELECT n AS ahead, current_date + n AS day, q.id AS queue, h.working,
            (SELECT json_agg(json_build_array(extract(epoch FROM s.starts_at - (current_date + n)::timestamptz) / 3600, extract(epoch FROM s.ends_at - (current_date + n)::timestamptz) / 3600))
             FROM work_shifts s WHERE s.queue_id = q.id AND s.user_id IS NOT NULL AND s.starts_at < (current_date + n + 1)::timestamptz AND s.ends_at > (current_date + n)::timestamptz) AS shifts
     FROM generate_series(0, 6) n CROSS JOIN queues q CROSS JOIN LATERAL day_hours(q.id, current_date + n) h WHERE q.archived_at IS NULL ORDER BY n, q.id`)

  // A day counts if anyone at all came, so a quiet queue has a real zero and a closed hospital doesn't.
  const open = new Set(rows.map((r) => r.back as number)), entries = new Set(queues.filter((q) => q.entry).map((q) => q.id as number))
  const blank = (): Past => new Map([...open].map((b) => [b, Array<number>(24).fill(0)]))
  const all = blank(), each = new Map<number, Past>(queues.map((q) => [q.id, blank()]))
  for (const r of rows) {
    if (entries.has(r.queue)) all.get(r.back)![r.hour] += r.n
    const own = each.get(r.queue)
    if (own) own.get(r.back)![r.hour] += r.n
  }
  const tried = tryOut(all)
  const week = Array.from({ length: 7 }, (_, ahead) => {
    const today = days.filter((d) => d.ahead === ahead), hours = Array<number>(24).fill(0)
    let known = false
    const tight: { queueId: number; queue: string; department: string; hour: number; need: number; have: number; rota: boolean }[] = [], closed: string[] = []
    for (const q of queues) {
      const plan = today.find((d) => d.queue === q.id)!, own = expect(each.get(q.id)!, -ahead)
      if (!own) continue
      if (!plan.working) { if (q.entry && sum(own) >= 1) closed.push(q.name); continue }
      if (q.entry) { known = true; own.forEach((n, h) => { hours[h] += n }) }
      // Rooms are planned to be busy five minutes in six, or one long visit makes everyone late.
      const needs = own.map((n) => Math.ceil(n * q.minutes / 50 - 0.05))
      const have = (hour: number) => q.rota ? Math.min(q.rooms, (plan.shifts ?? []).filter(([from, to]: [number, number]) => from < hour + 1 && to > hour).length) : q.rooms
      const worst = needs.map((need, hour) => ({ hour, need, have: have(hour) })).filter((x) => x.need > x.have).sort((a, b) => (b.need - b.have) - (a.need - a.have))[0]
      if (worst) tight.push({ queueId: q.id, queue: q.name, department: q.department, rota: q.rota, ...worst })
    }
    const expected = sum(hours), spread = expected * (tried?.spread ?? 0)
    return { day: today[0]?.day as string, known, expected: Math.round(expected), low: tried ? Math.round(expected - spread) : null, high: tried ? Math.round(expected + spread) : null,
      hours: hours.map((n) => Math.round(n * 10) / 10), tight: tight.sort((a, b) => (b.need - b.have) - (a.need - a.have)), closed }
  })
  return { ready: week.some((d) => d.known), tried: tried && { days: tried.days, off: tried.off, simple: tried.simple }, week }
}
