// Numbers for administrators. Periods end yesterday, so a half-finished day
// never looks like a drop.
import { pool } from './db.ts'

const WAIT = `extract(epoch FROM t.called_at - t.joined_at) / 60`
// The wait patients feel most is the first one, before any referral. Counting
// quick pharmacy stops too would hide it.
const FIRST_WAIT = `round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ${WAIT}) FILTER (WHERE t.status = 'done' AND d.self_join))::int`
const PATIENTS = `count(DISTINCT t.visit_id) FILTER (WHERE t.status = 'done')::int`

async function totals(from: number, to: number) {
  const { rows: [r] } = await pool.query(
    `SELECT ${PATIENTS} AS seen, ${FIRST_WAIT} AS wait,
            round(100.0 * count(*) FILTER (WHERE t.status = 'no_show') / nullif(count(*) FILTER (WHERE t.status IN ('done', 'no_show')), 0), 1) AS "noShowRate"
     FROM tickets t JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id WHERE t.day BETWEEN current_date - $1::int AND current_date - $2::int`, [from, to])
  const { rows: [f] } = await pool.query(
    `SELECT round(avg(f.rating), 1) AS rating, count(*)::int AS ratings FROM feedback f JOIN visits v ON v.id = f.visit_id
     WHERE v.day BETWEEN current_date - $1::int AND current_date - $2::int`, [from, to])
  return { ...r, ...f }
}

export async function readInsights(days: number) {
  const [current, previous, daily, busy, queues, ratings] = await Promise.all([
    totals(days, 1), totals(days * 2, days + 1),
    pool.query(
      `SELECT to_char(days.day, 'YYYY-MM-DD') AS day, ${PATIENTS} AS seen, count(t.id) FILTER (WHERE t.status = 'no_show')::int AS "noShows", ${FIRST_WAIT} AS wait
       FROM generate_series(current_date - $1::int, current_date - 1, interval '1 day') days(day)
            LEFT JOIN tickets t ON t.day = days.day::date LEFT JOIN queues q ON q.id = t.queue_id LEFT JOIN departments d ON d.id = q.department_id
       GROUP BY days.day ORDER BY days.day`, [days]),
    pool.query(
      `WITH arrivals AS (
         SELECT extract(dow FROM created_at)::int AS weekday, extract(hour FROM created_at)::int AS hour, count(*) AS total
         FROM visits WHERE day BETWEEN current_date - $1::int AND current_date - 1 GROUP BY 1, 2),
       days AS (
         SELECT extract(dow FROM d)::int AS weekday, count(*) AS total
         FROM generate_series(current_date - $1::int, current_date - 1, interval '1 day') d GROUP BY 1)
       SELECT a.weekday, a.hour, round(a.total::numeric / days.total, 1) AS arrivals FROM arrivals a JOIN days ON days.weekday = a.weekday`, [days]),
    pool.query(
      `SELECT q.id, q.name, d.name || branch_tail(d.branch_id) AS department, d.color, count(t.id) FILTER (WHERE t.status = 'done')::int AS seen,
              round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ${WAIT}) FILTER (WHERE t.status = 'done'))::int AS wait,
              round(percentile_cont(0.9) WITHIN GROUP (ORDER BY ${WAIT}) FILTER (WHERE t.status = 'done'))::int AS "longWait",
              round(avg(extract(epoch FROM t.finished_at - t.started_at) / 60) FILTER (WHERE t.status = 'done'))::int AS visit,
              round(100.0 * count(t.id) FILTER (WHERE t.status = 'no_show') / nullif(count(t.id) FILTER (WHERE t.status IN ('done', 'no_show')), 0), 1) AS "noShowRate"
       FROM queues q JOIN departments d ON d.id = q.department_id
            LEFT JOIN tickets t ON t.queue_id = q.id AND t.day BETWEEN current_date - $1::int AND current_date - 1
       WHERE q.archived_at IS NULL GROUP BY q.id, d.id ORDER BY d.id, q.id`, [days]),
    pool.query(
      `SELECT n AS rating, count(v.id)::int AS count FROM generate_series(1, 5) n
       LEFT JOIN feedback f ON f.rating = n LEFT JOIN visits v ON v.id = f.visit_id AND v.day BETWEEN current_date - $1::int AND current_date - 1
       GROUP BY n ORDER BY n`, [days]),
  ])
  return { days, current, previous, daily: daily.rows, busy: busy.rows, queues: queues.rows, ratings: ratings.rows }
}

export async function recentActivity() {
  const { rows } = await pool.query(
    `SELECT a.id, a.at, a.action, a.detail, u.name AS actor, u.role = 'patient' AS "byPatient", q.name AS queue, d.color,
            CASE WHEN t.id IS NOT NULL THEN q.prefix || '-' || lpad(t.number::text, greatest(3, length(t.number::text)), '0') END AS token
     FROM audit_log a JOIN queues q ON q.id = a.queue_id JOIN departments d ON d.id = q.department_id
     LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN tickets t ON t.id = a.ticket_id
     WHERE a.at >= current_date ORDER BY a.id DESC LIMIT 25`)
  return rows
}
