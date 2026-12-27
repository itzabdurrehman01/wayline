// The first page of each portal: today's numbers, what needs someone, and what this person did.
import type { User } from './auth.ts'
import { pool } from './db.ts'
import { config } from './config.ts'
import { staffNotices } from './notices.ts'

type Tile = { label: string; value: number | null; unit?: 'money' | 'minutes'; of?: number; hint: string; to: string; tone?: 'watch' | 'act' }
type Item = { id: string; level: 'info' | 'important' | 'urgent'; title: string; text: string; at: string | null; to?: string }

const row = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0]
const rows = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const act = (n: number): Tile['tone'] => n > 0 ? 'act' : undefined

const MY_QUEUES = `SELECT queue_id FROM staff_queues WHERE user_id = $1`
const queueDay = (mine: boolean, user: User) => row(
  `SELECT count(*) FILTER (WHERE t.status = 'waiting')::int AS waiting, count(*) FILTER (WHERE t.status = 'waiting' AND t.checked_in_at IS NULL)::int AS away,
          count(*) FILTER (WHERE t.status = 'done')::int AS seen, count(*) FILTER (WHERE t.status = 'no_show')::int AS missed,
          round(extract(epoch FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY t.called_at - t.joined_at) FILTER (WHERE t.status = 'done')) / 60)::int AS wait
   FROM tickets t WHERE t.day = current_date AND ($1::int IS NULL OR t.queue_id IN (${MY_QUEUES}))`, [mine ? user.id : null])

const monitorAlerts = async (): Promise<Item[]> => (await rows(
  `SELECT a.id, a.category, a.severity, a.reasons[1] AS reason, coalesce(a.worse_at, a.raised_at) AS at, f.name, b.name AS bed, m.id AS monitor FROM monitor_alerts a JOIN monitors m ON m.id = a.monitor_id AND m.stopped_at IS NULL
   JOIN stays s ON s.id = m.stay_id AND s.status = 'in' JOIN patient_files f ON f.id = s.file_id JOIN bed_uses u ON u.stay_id = s.id AND u.to_at IS NULL JOIN beds b ON b.id = u.bed_id
   WHERE a.ended_at IS NULL AND a.seen_at IS NULL ORDER BY a.severity DESC, a.raised_at LIMIT 8`))
  .map((a) => ({ id: `monitor-${a.id}`, level: a.severity >= 3 ? 'urgent' : 'important', title: `${a.category}: ${a.name}, ${a.bed}`, text: a.reason, at: a.at, to: `/monitors/${a.monitor}` }))
const ambulances = async (): Promise<Item[]> => (await rows(
  `SELECT id, problem, urgent, at FROM ambulance_calls WHERE status = 'coming' ORDER BY urgent DESC, at LIMIT 4`))
  .map((c) => ({ id: `ambulance-${c.id}`, level: c.urgent ? 'urgent' : 'important', title: 'An ambulance is on its way', text: c.problem, at: c.at, to: '/ambulances' }))
/** Asked for on the website, and nobody has sent an ambulance yet. */
const askedOnline = async (): Promise<Item[]> => (await rows(`SELECT id, problem, place, at FROM ambulance_calls WHERE status = 'asked' AND by_id IS NULL ORDER BY urgent DESC, at LIMIT 4`))
  .map((c) => ({ id: `asked-${c.id}`, level: 'urgent', title: 'Someone asked for an ambulance online', text: `${c.problem}, ${c.place}`, at: c.at, to: '/ambulances' }))
const questions = async (late = false): Promise<Item[]> => (await rows(`SELECT count(*)::int AS n, min(at) AS at, bool_or(topic = 'complaint') AS complaint FROM questions WHERE answered_at IS NULL AND ($1::boolean IS FALSE OR at < now() - interval '1 day') HAVING count(*) > 0`, [late]))
  .map((q) => ({ id: 'questions', level: q.complaint || late ? 'important' : 'info', title: `${count(q.n, 'patient question')} ${q.n === 1 ? 'needs' : 'need'} an answer`, text: late ? 'Waiting for more than a day.' : q.complaint ? 'One is a complaint.' : 'Patients see your answer in their portal.', at: q.at, to: '/questions' }))
const wards = () => row(
  `SELECT (SELECT count(*) FROM beds b JOIN wards w ON w.id = b.ward_id AND w.archived_at IS NULL WHERE b.archived_at IS NULL)::int AS beds, (SELECT count(*) FROM stays WHERE status = 'in')::int AS taken, (SELECT count(*) FROM stays WHERE status = 'waiting')::int AS waiting,
          (SELECT count(*) FROM ward_tasks k JOIN stays s ON s.id = k.stay_id AND s.status = 'in' WHERE k.done_at IS NULL AND k.removed_at IS NULL AND k.due_at < now())::int AS late,
          (SELECT count(*) FROM tickets t JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id WHERE d.emergency AND t.day = current_date AND t.status = 'waiting' AND t.level IS NULL)::int AS unassessed,
          (SELECT count(*) FROM beds WHERE state = 'cleaning' AND archived_at IS NULL)::int AS cleaning`)

type Page = { tiles: Tile[]; items: Item[] }
const PAGES: Record<Exclude<User['portal'], 'patient'>, (user: User) => Promise<Page>> = {
  async reception(user) {
    const [asked, d, b, coming, closed] = await Promise.all([questions(), queueDay(false, user),
      row(`SELECT count(*) FILTER (WHERE status = 'booked' AND at > localtime)::int AS later, (SELECT count(*) FROM visitor_passes WHERE back_at IS NULL AND until > now())::int AS visitors FROM appointments WHERE day = current_date`), Promise.all([askedOnline(), ambulances()]).then((x) => x.flat()),
      rows(`SELECT id, name, status, late_minutes, late_on = current_date AS late FROM queues WHERE archived_at IS NULL AND (status <> 'open' OR late_on = current_date) ORDER BY id LIMIT 6`)])
    return { tiles: [
      { label: 'Waiting now', value: d.waiting, hint: d.away ? `${d.away} haven’t arrived yet` : 'Everyone has checked in', to: '/queues' }, { label: 'Seen today', value: d.seen, hint: `${d.missed} missed their turn`, to: '/queues' },
      { label: 'Usual wait', value: d.wait, unit: 'minutes', hint: 'Half waited less than this', to: '/queues', tone: d.wait > 60 ? 'watch' : undefined }, { label: 'Still booked today', value: b.later, hint: `${count(b.visitors, 'visitor')} inside`, to: '/visitors' },
    ], items: [...coming, ...asked, ...closed.map((q) => ({ id: `queue-${q.id}`, level: 'info' as const, title: q.name, text: q.status === 'paused' ? 'The queue is paused.' : q.status === 'closed' ? 'Closed to new patients.' : `Running ${q.late_minutes} minutes late.`, at: null, to: `/queue/${q.id}` }))] }
  },
  async nurse() {
    const [w, alerts, coming] = await Promise.all([wards(), monitorAlerts(), Promise.all([askedOnline(), ambulances()]).then((x) => x.flat())])
    return { tiles: [
      { label: 'Beds taken', value: w.taken, of: w.beds, hint: w.waiting ? `${count(w.waiting, 'patient')} waiting for a bed` : 'Nobody is waiting for a bed', to: '/wards', tone: act(w.waiting) }, { label: 'Monitor alerts', value: alerts.length, hint: alerts.length ? 'Not looked at yet' : 'All looked at', to: '/monitors', tone: act(alerts.length) },
      { label: 'To assess', value: w.unassessed, hint: 'In Emergency without a level', to: '/board', tone: act(w.unassessed) }, { label: 'Late tasks', value: w.late, hint: 'On both wards', to: '/round', tone: w.late ? 'watch' : undefined },
    ], items: [...alerts, ...coming] }
  },
  async doctor(user) {
    const [repeats, d, mine, results, alerts] = await Promise.all([rows(`SELECT count(*)::int AS n, min(r.at) AS at FROM repeat_requests r JOIN staff_queues s ON s.queue_id = r.queue_id AND s.user_id = $1 WHERE r.status = 'asked' HAVING count(*) > 0`, [user.id]), queueDay(true, user),
      row(`SELECT count(*)::int AS patients, (SELECT count(*) FROM operations WHERE surgeon_id = $1 AND status = 'booked' AND starts_at::date = current_date)::int AS operations FROM stays WHERE doctor_id = $1 AND status = 'in'`, [user.id]),
      rows(`SELECT o.id, o.test, o.done_at AS at, v.patient_name AS name FROM lab_orders o JOIN visits v ON v.id = o.visit_id WHERE o.by_id = $1 AND o.status = 'done' AND o.read_at IS NULL AND o.done_at > now() - interval '3 days' ORDER BY o.done_at DESC LIMIT 5`, [user.id]), monitorAlerts()])
    return { tiles: [
      { label: 'Waiting for you', value: d.waiting, hint: d.away ? `${d.away} haven’t arrived yet` : 'Everyone has checked in', to: '/queues' }, { label: 'Seen today', value: d.seen, hint: `${d.missed} missed their turn`, to: '/queues' },
      { label: 'Your ward patients', value: mine.patients, hint: mine.operations ? `${count(mine.operations, 'operation')} today` : 'No operations today', to: '/wards' }, { label: 'Monitor alerts', value: alerts.length, hint: alerts.length ? 'Not looked at yet' : 'All looked at', to: '/monitors', tone: act(alerts.length) },
    ], items: [...alerts, ...repeats.map((r): Item => ({ id: 'repeats', level: 'info', title: r.n === 1 ? 'A patient asks for a medicine again' : `${r.n} patients ask for a medicine again`, text: 'Approve it, or ask them to come in.', at: r.at, to: '/repeats' })),
      ...results.map((r) => ({ id: `result-${r.id}`, level: 'info' as const, title: `Results are back for ${r.name}`, text: 'Read it and mark it as read.', at: r.at, to: '/results' }))] }
  },
  async emergency(user) {
    const [page, w, coming] = await Promise.all([PAGES.doctor(user), wards(), ambulances()])
    return { tiles: [page.tiles[0], { label: 'Not assessed', value: w.unassessed, hint: 'Waiting for a nurse', to: '/board', tone: act(w.unassessed) }, { label: 'Free beds', value: w.beds - w.taken - w.cleaning, of: w.beds, hint: `${w.cleaning} being cleaned`, to: '/wards' }, page.tiles[3]], items: [...coming, ...page.items] }
  },
  async lab(user) {
    const [d, l, asked, broken] = await Promise.all([queueDay(true, user), row(`SELECT count(*) FILTER (WHERE status = 'ordered')::int AS open, count(*) FILTER (WHERE status = 'done' AND done_at >= current_date)::int AS done FROM lab_orders WHERE at > now() - interval '2 days'`),
      rows(`SELECT id, bags, urgent, reason, at FROM blood_requests WHERE status = 'asked' ORDER BY urgent DESC, at LIMIT 6`), rows(`SELECT id, name, problem FROM equipment WHERE NOT working AND archived_at IS NULL AND place = 'Laboratory'`)])
    return { tiles: [
      { label: 'Waiting now', value: d.waiting, hint: `${d.seen} seen today`, to: '/queues' }, { label: 'Tests to do', value: l.open, hint: 'Ordered in the last two days', to: '/worklist' }, { label: 'Results sent today', value: l.done, hint: 'Doctors see them at once', to: '/worklist' }, { label: 'Blood requests', value: asked.length, hint: asked.length ? 'Waiting to be matched' : 'None waiting', to: '/blood', tone: act(asked.length) },
    ], items: [...asked.map((b): Item => ({ id: `blood-${b.id}`, level: b.urgent ? 'urgent' : 'important', title: `${count(b.bags, 'bag')} of blood needed`, text: b.reason, at: b.at, to: '/blood' })), ...broken.map((e): Item => ({ id: `machine-${e.id}`, level: 'important', title: `${e.name} is out of order`, text: e.problem, at: null, to: '/jobs' }))] }
  },
  async imaging(user) {
    const [d, s, urgent, broken] = await Promise.all([queueDay(true, user), row(`SELECT count(*) FILTER (WHERE status = 'ordered')::int AS open, count(*) FILTER (WHERE status = 'ordered' AND urgent)::int AS urgent, count(*) FILTER (WHERE status = 'done' AND done_at >= current_date)::int AS done FROM scan_orders WHERE at > now() - interval '2 days'`),
      rows(`SELECT o.id, o.question, o.at, v.patient_name AS name FROM scan_orders o JOIN visits v ON v.id = o.visit_id WHERE o.status = 'ordered' AND o.urgent AND o.at > now() - interval '2 days' ORDER BY o.at LIMIT 6`), rows(`SELECT id, name, problem FROM equipment WHERE NOT working AND archived_at IS NULL AND place ILIKE '%x-ray%'`)])
    return { tiles: [
      { label: 'Waiting now', value: d.waiting, hint: `${d.seen} seen today`, to: '/queues' }, { label: 'Scans to do', value: s.open, hint: 'Ordered in the last two days', to: '/worklist' }, { label: 'Urgent scans', value: s.urgent, hint: s.urgent ? 'Do these first' : 'None waiting', to: '/worklist', tone: act(s.urgent) }, { label: 'Reports sent today', value: s.done, hint: 'Doctors see them at once', to: '/worklist' },
    ], items: [...urgent.map((o): Item => ({ id: `scan-${o.id}`, level: 'urgent', title: `Urgent scan for ${o.name}`, text: o.question, at: o.at, to: '/worklist' })), ...broken.map((e): Item => ({ id: `machine-${e.id}`, level: 'important', title: `${e.name} is out of order`, text: e.problem, at: null, to: '/jobs' }))] }
  },
  async pharmacy(user) {
    const [d, p, low, old] = await Promise.all([queueDay(true, user), row(`SELECT count(*) FILTER (WHERE status = 'ordered')::int AS open, count(*) FILTER (WHERE status = 'given')::int AS given FROM prescriptions WHERE at >= current_date`),
      // At every branch whose pharmacy they work in.
      rows(`SELECT * FROM (SELECT m.id || '-' || r.id AS id, m.name || branch_tail(r.id) AS name, m.reorder_at, r.id AS branch, (SELECT coalesce(sum(packs), 0) FROM batches b WHERE b.medicine_id = m.id AND b.branch_id = r.id AND b.expires >= current_date)::int AS packs
              FROM medicines m CROSS JOIN (SELECT DISTINCT d.branch_id AS id FROM staff_queues s JOIN queues q ON q.id = s.queue_id JOIN departments d ON d.id = q.department_id WHERE s.user_id = $1 AND d.kind = 'pharmacy') r
              WHERE m.archived_at IS NULL AND (r.id = first_branch() OR EXISTS (SELECT 1 FROM batches b WHERE b.medicine_id = m.id AND b.branch_id = r.id))) x WHERE packs <= reorder_at ORDER BY packs LIMIT 6`, [user.id]),
      row(`SELECT count(*)::int AS n FROM batches WHERE packs > 0 AND expires <= current_date + 60`)])
    return { tiles: [
      { label: 'Waiting now', value: d.waiting, hint: `${d.seen} served today`, to: '/queues' }, { label: 'Medicines to prepare', value: p.open, hint: `${p.given} given today`, to: '/queues' }, { label: 'Running low', value: low.length, hint: 'At or under the reorder level', to: '/stock', tone: act(low.length) }, { label: 'Batches expiring', value: old.n, hint: 'Within 60 days', to: '/stock', tone: old.n ? 'watch' : undefined },
    ], items: low.map((m) => ({ id: `stock-${m.id}`, level: m.packs ? 'info' : 'urgent', title: `${m.name} is ${m.packs ? 'running low' : 'out of stock'}`, text: `${count(m.packs, 'pack')} left. Reorder at ${m.reorder_at}.`, at: null, to: `/stock?branch=${m.branch}` })) }
  },
  async cashier(user) {
    const [b, t, unpriced] = await Promise.all([row(`SELECT count(*) FILTER (WHERE due > 0)::int AS n, coalesce(sum(due) FILTER (WHERE due > 0), 0)::float AS due, count(*) FILTER (WHERE unpriced > 0)::int AS unpriced FROM bill_totals`),
      row(`SELECT coalesce(sum(CASE WHEN kind = 'refund' THEN -amount ELSE amount END), 0)::float AS taken, count(*)::int AS n, (SELECT count(*) FROM shifts WHERE user_id = $1 AND closed_at IS NULL)::int AS open FROM payments WHERE at >= current_date AND by_id = $1`, [user.id]),
      rows(`SELECT m.bill_id AS id, v.patient_name AS name FROM bill_totals m JOIN visits v ON v.id = m.visit_id WHERE m.unpriced > 0 ORDER BY m.bill_id DESC LIMIT 4`)])
    return { tiles: [
      { label: 'Bills to pay', value: b.n, hint: 'Patients still owe something', to: '/cashier' }, { label: 'Owed in total', value: b.due, unit: 'money', hint: 'Without what payers owe', to: '/cashier' }, { label: 'You took today', value: t.taken, unit: 'money', hint: count(t.n, 'payment'), to: '/cashier' }, { label: 'Need a price', value: b.unpriced, hint: 'Can’t be paid until then', to: '/cashier', tone: act(b.unpriced) },
    ], items: [...(t.open ? [] : [{ id: 'drawer', level: 'important' as const, title: 'Your cash drawer is closed', text: 'Count the cash and open it before taking cash.', at: null, to: '/cashier' }]), ...unpriced.map((x) => ({ id: `bill-${x.id}`, level: 'info' as const, title: `${x.name}’s bill needs a price`, text: 'Something on it has none yet.', at: null, to: `/cashier/${x.id}` }))] }
  },
  async support(user) {
    const [j, urgent, w, out] = await Promise.all([row(`SELECT count(*) FILTER (WHERE status = 'open')::int AS open, count(*) FILTER (WHERE status = 'taken' AND taken_by = $1)::int AS mine, count(*) FILTER (WHERE status = 'done' AND done_at >= current_date)::int AS done, (SELECT count(*) FROM equipment WHERE archived_at IS NULL AND service_due < current_date)::int AS due FROM jobs`, [user.id]),
      rows(`SELECT id, what, place, at FROM jobs WHERE status = 'open' AND urgent ORDER BY at LIMIT 6`), wards(), Promise.all([askedOnline(), ambulances()]).then((x) => x.flat())])
    return { tiles: [
      { label: 'Open jobs', value: j.open, hint: `${j.mine} taken by you`, to: '/jobs', tone: j.open > 8 ? 'watch' : undefined }, { label: 'Done today', value: j.done, hint: 'By the whole team', to: '/jobs' }, { label: 'Beds to clean', value: w.cleaning, hint: w.waiting ? `${count(w.waiting, 'patient')} waiting for a bed` : 'Nobody is waiting', to: '/jobs', tone: act(w.cleaning) }, { label: 'Services overdue', value: j.due, hint: 'Machines past their date', to: '/jobs', tone: j.due ? 'watch' : undefined },
    ], items: [...urgent.map((x): Item => ({ id: `job-${x.id}`, level: 'urgent', title: x.what, text: x.place, at: x.at, to: '/jobs' })), ...out].sort((a, b) => Number(b.id.startsWith('asked-')) - Number(a.id.startsWith('asked-'))) }
  },
  async admin(user) {
    const [asked, d, w, m, p, leave] = await Promise.all([questions(true), queueDay(false, user), wards(), row(`SELECT coalesce(sum(CASE WHEN kind = 'refund' THEN -amount ELSE amount END), 0)::float AS taken, count(*)::int AS n FROM payments WHERE at >= current_date`),
      rows(`SELECT id, message, last_at AS at, times FROM problems WHERE solved_at IS NULL ORDER BY last_at DESC LIMIT 4`), rows(`SELECT l.id, u.name, l.asked_at AS at FROM leave_requests l JOIN users u ON u.id = l.user_id WHERE l.status = 'asked' ORDER BY l.asked_at LIMIT 5`)])
    return { tiles: [
      { label: 'Waiting now', value: d.waiting, hint: `${d.seen} seen today`, to: '/admin' }, { label: 'Usual wait', value: d.wait, unit: 'minutes', hint: 'Half waited less than this', to: '/admin/insights', tone: d.wait > 60 ? 'watch' : undefined }, { label: 'Beds taken', value: w.taken, of: w.beds, hint: w.waiting ? `${count(w.waiting, 'patient')} waiting for a bed` : 'Nobody is waiting for a bed', to: '/wards' }, { label: 'Taken today', value: m.taken, unit: 'money', hint: count(m.n, 'payment'), to: '/admin/money' },
    ], items: [...asked, ...p.map((x): Item => ({ id: `problem-${x.id}`, level: 'important', title: 'Something failed on the site', text: x.message, at: x.at, to: '/admin/system' })), ...leave.map((l): Item => ({ id: `leave-${l.id}`, level: 'info', title: `${l.name} asked for leave`, text: 'Approve or refuse it on the rota.', at: l.at, to: '/rota' }))] }
  },
}

const DID: Record<string, string> = {
  called: 'Called', recall: 'Called again', start: 'Started seeing', complete: 'Finished with', skip: 'Skipped', 'no-show': 'Marked as missed', walk_in: 'Added', kiosk: 'Added', joined: 'Joined', referred: 'Sent on', triage: 'Assessed', 'check-in': 'Checked in', leave: 'Took out of the line:', moved: 'Moved',
  booked: 'Booked a time with', booking_arrived: 'Checked in a booking with', booking_late: 'Noted a late booking with', booking_moved: 'Moved a booking with', booking_cancelled: 'Cancelled a booking with', day_changed: 'Changed a day for', status: 'Opened or paused',
}
/** This person's own latest actions, whatever part of the hospital they work in. */
async function activity(user: User) {
  const found = await rows(
    `SELECT * FROM (
       (SELECT 'a' || a.id AS id, a.at, a.action, coalesce(q.prefix || '-' || lpad(t.number::text, greatest(3, length(t.number::text)), '0'), q.name) AS about FROM audit_log a JOIN queues q ON q.id = a.queue_id LEFT JOIN tickets t ON t.id = a.ticket_id WHERE a.actor_id = $1 ORDER BY a.id DESC LIMIT 8)
       UNION ALL (SELECT 'p' || p.id, p.at, CASE p.kind WHEN 'refund' THEN 'Gave a refund to' ELSE 'Took a payment from' END, v.patient_name FROM payments p JOIN bills b ON b.id = p.bill_id JOIN visits v ON v.id = b.visit_id WHERE p.by_id = $1 ORDER BY p.id DESC LIMIT 8)
       UNION ALL (SELECT 'j' || id, done_at, 'Finished a job:', what FROM jobs WHERE done_by = $1 AND done_at IS NOT NULL ORDER BY done_at DESC LIMIT 8)
       UNION ALL (SELECT 'd' || o.id, o.at, CASE WHEN o.given THEN 'Gave' ELSE 'Did not give' END, m.medicine FROM ward_doses o JOIN ward_medicines m ON m.id = o.medicine_id WHERE o.by_id = $1 ORDER BY o.id DESC LIMIT 8)
       UNION ALL (SELECT 'm' || a.id, a.seen_at, 'Looked at an alert:', a.category FROM monitor_alerts a WHERE a.seen_by = $1 ORDER BY a.seen_at DESC LIMIT 8)
     ) x WHERE at > now() - interval '2 days' ORDER BY at DESC LIMIT 8`, [user.id])
  return found.map((f) => ({ id: f.id, at: f.at, text: `${DID[f.action] ?? f.action.replace(/_/g, ' ').replace(/^./, (c: string) => c.toUpperCase())} ${f.about}` }))
}
export async function myDay(user: User) {
  const [page, notices, did, shift] = await Promise.all([PAGES[user.portal as keyof typeof PAGES](user), staffNotices(), activity(user),
    row(`SELECT s.starts_at AS from, s.ends_at AS to, coalesce(q.name, w.name) AS place, s.starts_at <= now() AS now FROM work_shifts s LEFT JOIN queues q ON q.id = s.queue_id LEFT JOIN wards w ON w.id = s.ward_id WHERE s.user_id = $1 AND s.ends_at > now() ORDER BY s.starts_at LIMIT 1`, [user.id])])
  return { ...page, notices, activity: did, shift: shift ?? null, demo: config.demo }
}
/** For the bell in the header, which every page asks for. */
export const myItems = async (user: User) => {
  const [{ items }, notices] = await Promise.all([PAGES[user.portal as keyof typeof PAGES](user), staffNotices()])
  return { items, notices }
}
