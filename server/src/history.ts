// Invented past visits for the demo, so insights have something to show. Each
// day is played out queue by queue, so waits come from real queueing: they grow
// when more people arrive than the rooms can see.
import { pool, tx } from './db.ts'

type Past = { queue: number; visit: number; back: number; number: number; status: string; joined: number; called: number; started: number | null; finished: number }

const between = (low: number, high: number) => low + Math.random() * (high - low)
// Two busy spells, around 10:00 and 14:30.
const arrival = () => Math.min(1010, Math.max(480, (Math.random() < 0.62 ? 600 : 870) + (between(-1, 1) + between(-1, 1) + between(-1, 1)) * 55))

function runQueue(arrivals: { visit: number; at: number }[], rooms: number, minutes: number, opens: number) {
  const free = Array<number>(rooms).fill(opens)
  return arrivals.sort((a, b) => a.at - b.at).map((p, i) => {
    const room = free.indexOf(Math.min(...free))
    const called = Math.max(p.at + 0.5, free[room])
    if (Math.random() < 0.05) {
      free[room] = called + 3
      return { ...p, number: i + 1, status: 'no_show', called, started: null, finished: called + 3 }
    }
    const started = called + between(0.5, 1.5)
    free[room] = started + minutes * between(0.5, 1.5)
    return { ...p, number: i + 1, status: 'done', called, started, finished: free[room] }
  })
}

export async function seedHistory(days = 180) {
  const { rowCount } = await pool.query('SELECT 1 FROM tickets WHERE day < current_date - 20 LIMIT 1')
  if (rowCount) return false
  const { rows: queues } = await pool.query(
    `SELECT q.id, q.prefix, q.default_minutes AS minutes, (SELECT count(*)::int FROM counters c WHERE c.queue_id = q.id) AS rooms FROM queues q WHERE q.archived_at IS NULL`)
  const find = (prefix: string) => queues.find((q) => q.prefix === prefix)
  const doctors = ['A', 'B', 'C'].map(find), lab = find('L'), pharmacy = find('P')
  if (doctors.some((d) => !d) || !lab || !pharmacy) return false

  const { rows: [{ today }] } = await pool.query('SELECT extract(dow FROM current_date)::int AS today')
  // Real visits may already have used the first numbers of a recent day.
  const { rows: used } = await pool.query('SELECT queue_id, current_date - day AS back, max(number) AS last FROM tickets GROUP BY queue_id, day')
  const taken = new Map(used.map((u) => [`${u.queue_id} ${u.back}`, u.last as number]))
  const visits: { back: number; at: number; rating: number | null }[] = []
  const tickets: Past[] = []
  for (let back = days; back >= 1; back--) {
    const weekday = (((today - back) % 7) + 7) % 7
    const load = [0.35, 1.2, 1.05, 1, 0.95, 0.85, 0.6][weekday] * (0.88 + 0.22 * (1 - back / days)) * between(0.88, 1.12)
    const toLab: { visit: number; at: number }[] = [], toPharmacy: { visit: number; at: number }[] = []
    const waited = new Map<number, number>()
    const add = (queue: number, done: ReturnType<typeof runQueue>, next: (p: { visit: number; at: number }) => void) => {
      for (const { at, ...t } of done) {
        tickets.push({ queue, back, joined: at, ...t, number: t.number + (taken.get(`${queue} ${back}`) ?? 0) })
        waited.set(t.visit, (waited.get(t.visit) ?? 0) + t.called - at)
        if (t.status === 'done') next({ visit: t.visit, at: t.finished })
      }
    }
    doctors.forEach((d, i) => {
      const arrivals = Array.from({ length: Math.round([34, 28, 21][i] * load) }, () => {
        const at = arrival()
        return { visit: visits.push({ back, at, rating: null }) - 1, at }
      })
      add(d.id, runQueue(arrivals, d.rooms, d.minutes, 540), (p) => { const r = Math.random(); if (r < 0.42) toLab.push(p); else if (r < 0.85) toPharmacy.push(p) })
    })
    add(lab.id, runQueue(toLab, lab.rooms, lab.minutes * 2.6, 540), (p) => { if (Math.random() < 0.7) toPharmacy.push(p) })
    add(pharmacy.id, runQueue(toPharmacy, pharmacy.rooms, pharmacy.minutes * 2.4, 540), () => {})
    for (const [visit, wait] of waited) if (Math.random() < 0.38) visits[visit].rating = Math.max(1, Math.min(5, Math.round(5.1 - wait / 45 + between(-0.9, 0.6))))
  }

  await tx(async (db) => {
    const { rows: ids } = await db.query(`SELECT nextval(pg_get_serial_sequence('visits', 'id'))::int AS id FROM generate_series(1, $1)`, [visits.length])
    const at = (day: string, minute: string) => `(current_date - ${day} + make_interval(secs => ${minute} * 60))::timestamptz`
    await db.query(
      `INSERT INTO visits (id, patient_name, day, created_at) OVERRIDING SYSTEM VALUE
       SELECT id, 'Past patient', current_date - back, ${at('back', 'minute')} FROM unnest($1::int[], $2::int[], $3::float8[]) x(id, back, minute)`,
      [ids.map((r) => r.id), visits.map((v) => v.back), visits.map((v) => v.at)])
    await db.query(
      `INSERT INTO tickets (visit_id, queue_id, day, number, status, joined_at, checked_in_at, called_at, started_at, finished_at)
       SELECT visit, queue, current_date - back, number, status, ${at('back', 'joined')}, ${at('back', 'joined')}, ${at('back', 'called')}, ${at('back', 'started')}, ${at('back', 'finished')}
       FROM unnest($1::int[], $2::int[], $3::int[], $4::int[], $5::text[], $6::float8[], $7::float8[], $8::float8[], $9::float8[])
            x(visit, queue, back, number, status, joined, called, started, finished)`,
      [tickets.map((t) => ids[t.visit].id), ...(['queue', 'back', 'number', 'status', 'joined', 'called', 'started', 'finished'] as const).map((k) => tickets.map((t) => t[k]))])
    const rated = visits.flatMap((v, i) => v.rating ? [{ id: ids[i].id, rating: v.rating }] : [])
    await db.query('INSERT INTO feedback (visit_id, rating) SELECT * FROM unnest($1::int[], $2::int[])', [rated.map((r) => r.id), rated.map((r) => r.rating)])
  })
  return true
}
