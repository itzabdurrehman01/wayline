// Demo only: a small second building, so visitors can see how a hospital with branches works.
import { randomBytes } from 'node:crypto'
import { pool, tx } from './db.ts'

const URDU = { 'Canal Road clinic': 'کینال روڈ کلینک', 'Civil Lines': 'سول لائنز', 'Family clinic': 'فیملی کلینک', 'Dr. Mehwish Tariq': 'ڈاکٹر مہوش طارق', 'Family medicine': 'خاندانی طب', 'Garden entrance': 'باغ والا دروازہ' }

export const addDemoBranch = () => tx(async (db) => {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('demo branch'))`)
  const { rowCount } = await db.query(`SELECT 1 FROM branches WHERE name = 'Canal Road clinic' UNION ALL SELECT 1 FROM queues WHERE prefix IN ('RA', 'RP') UNION ALL SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'admin@demo.test')`)
  if (rowCount) return
  await db.query(`UPDATE branches SET name = 'Civil Lines', address = 'Hospital Road, Civil Lines, Mehrabad', phone = '+92 61 000 0100' WHERE name = 'Main hospital'`)
  const { rows: [branch] } = await db.query(`INSERT INTO branches (name, address, phone) VALUES ('Canal Road clinic', 'Canal Road, Mehrabad', '+92 61 000 0140') RETURNING id`)
  for (const [name, color, selfJoin, kind, queue, detail, prefix, minutes, room] of [
    ['Family clinic', '#6B4FA0', true, 'clinic', 'Dr. Mehwish Tariq', 'Family medicine', 'RA', 10, 'Room 1'],
    ['Pharmacy', '#1A7A4C', false, 'pharmacy', 'Medicine collection', 'Prescriptions', 'RP', 4, 'Window 1'],
  ] as const) {
    const { rows: [d] } = await db.query('INSERT INTO departments (name, location, color, self_join, kind, branch_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [name, selfJoin ? 'Ground floor' : 'Garden entrance', color, selfJoin, kind, branch.id])
    const { rows: [q] } = await db.query('INSERT INTO queues (department_id, name, detail, prefix, daily_limit, default_minutes, qr_token) VALUES ($1, $2, $3, $4, 40, $5, $6) RETURNING id', [d.id, queue, detail, prefix, minutes, randomBytes(16).toString('hex')])
    await db.query('INSERT INTO counters (queue_id, name) VALUES ($1, $2)', [q.id, room])
    if (!selfJoin) continue
    await db.query(`UPDATE queues SET book_from = '09:00', book_to = '17:00' WHERE id = $1`, [q.id])
    await db.query(`INSERT INTO queue_hours SELECT $1, day, '00:00', '23:59' FROM generate_series(0, 6) day`, [q.id])
    await db.query(`INSERT INTO services (kind, ref, name, price) VALUES ('consultation', $1, $2, 87500) ON CONFLICT DO NOTHING`, [String(q.id), queue])
  }
  await db.query('INSERT INTO wordings SELECT * FROM unnest($1::text[], $2::text[]) ON CONFLICT DO NOTHING', [Object.keys(URDU), Object.values(URDU)])
  // One pharmacist runs both windows.
  await db.query(`INSERT INTO staff_queues SELECT u.id, q.id FROM users u, queues q WHERE u.email = 'pharmacy@demo.test' AND q.prefix = 'RP' ON CONFLICT DO NOTHING`)
})

/** The clinic's own small medicine shelf, once. */
export const stockDemoBranch = () => pool.query(
  `WITH c AS (SELECT id FROM branches WHERE name = 'Canal Road clinic' AND archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM batches b WHERE b.branch_id = branches.id)),
     n AS (INSERT INTO batches (medicine_id, branch_id, number, expires, packs) SELECT m.id, c.id, 'C' || lpad((m.id * 7919 % 100000)::text, 5, '0'), current_date + 120 + m.id * 9 % 200, m.reorder_at + 12 FROM medicines m, c WHERE m.archived_at IS NULL AND m.reorder_at > 0 RETURNING id, packs)
   INSERT INTO stock_moves (batch_id, change, kind, note, by_id) SELECT n.id, n.packs, 'counted', 'First count', (SELECT id FROM users WHERE email = 'admin@demo.test') FROM n`)
