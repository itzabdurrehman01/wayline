// Fills an empty database with a sample hospital. Every name is invented,
// and nobody can log in as them: see first-admin.ts.
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { hashPassword } from './auth.ts'
import { migrate, pool, tx, type Db } from './db.ts'
import { seedScans } from './demo-scans.ts'
import { seedHouse } from './demo-house.ts'
import { seedWards } from './demo-wards.ts'
import { closeSampleAccounts } from './first-admin.ts'
import { seedHistory } from './history.ts'
import { SCANS, TESTS } from './tests.ts'

const DEPARTMENTS = [
  { name: 'Outpatients', location: 'Ground floor', color: '#1D5FC4', selfJoin: true, kind: 'clinic', queues: [
    { name: 'Dr. Sana Malik', detail: 'General medicine', prefix: 'A', limit: 40, minutes: 10, rooms: ['Room 1'] },
    { name: 'Dr. Omar Farooq', detail: 'Children', prefix: 'B', limit: 40, minutes: 12, rooms: ['Room 2'] },
    { name: 'Dr. Amna Siddiqui', detail: 'Heart', prefix: 'C', limit: 25, minutes: 15, rooms: ['Room 3'] },
  ] },
  { name: 'Laboratory', location: 'First floor', color: '#B3246B', selfJoin: false, kind: 'lab', queues: [
    { name: 'Blood and samples', detail: 'Blood tests and sample drop-off', prefix: 'L', limit: 200, minutes: 5, rooms: ['Booth 1', 'Booth 2'] },
  ] },
  { name: 'Pharmacy', location: 'Main entrance', color: '#1A7A4C', selfJoin: false, kind: 'pharmacy', queues: [
    { name: 'Medicine collection', detail: 'Prescriptions', prefix: 'P', limit: 300, minutes: 4, rooms: ['Window 1', 'Window 2'] },
  ] },
]
const PEOPLE = [
  { name: 'Rukhsana Qureshi', email: 'admin@demo.test', role: 'admin', prefixes: [] },
  { name: 'Adeel Hussain', email: 'reception@demo.test', role: 'reception', prefixes: [] },
  { name: 'Shazia Parveen', email: 'nurse@demo.test', role: 'nurse', prefixes: [] },
  { name: 'Waqas Ahmed', email: 'cashier@demo.test', role: 'cashier', prefixes: [] },
  { name: 'Dr. Sana Malik', email: 'doctor@demo.test', role: 'staff', prefixes: ['A'] },
  { name: 'Dr. Omar Farooq', email: 'doctor2@demo.test', role: 'staff', prefixes: ['B'] },
  { name: 'Bushra Iqbal', email: 'lab@demo.test', role: 'staff', prefixes: ['L'] },
  { name: 'Hamza Sheikh', email: 'pharmacy@demo.test', role: 'staff', prefixes: ['P'] },
  { name: 'Pat Sample', email: 'patient@demo.test', role: 'patient', prefixes: [] },
]

const PRICES: Record<string, Record<string, number>> = {
  test: { 'blood-count': 30000, sugar: 15000, hba1c: 45000, kidney: 37500, liver: 37500, cholesterol: 35000, thyroid: 55000, urine: 12500, dengue: 47500, 'xray-chest': 60000, 'xray-hand': 50000, 'xray-leg': 60000, 'xray-spine': 80000, 'us-abdomen': 150000, 'us-pregnancy': 150000, 'us-heart': 350000, 'ct-head': 600000, 'ct-chest': 900000, 'mri-head': 1500000, 'mri-spine': 1500000 },
  medicine: { 'Paracetamol 500 mg': 6250, 'Saline nasal spray': 12000, 'Ferrous sulfate 200 mg': 15500, 'Metformin 500 mg': 22250, 'Amlodipine 5 mg': 18500, 'Ibuprofen 400 mg': 9750 },
  other: { 'Wound dressing': 37500, 'Medical certificate': 25000, 'Wheelchair for the day': 20000, 'ECG': 87500 },
}
/** Invented prices, added once and only to the demo hospital. */
async function seedPrices(db: Db) {
  if ((await db.query(`SELECT 1 FROM services UNION ALL SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'admin@demo.test') LIMIT 1`)).rowCount) return
  await db.query(`INSERT INTO services (kind, ref, name, price) SELECT 'consultation', q.id::text, q.name, CASE q.prefix WHEN 'C' THEN 150000 ELSE 100000 END FROM queues q JOIN departments d ON d.id = q.department_id WHERE d.kind = 'clinic' AND q.archived_at IS NULL`)
  for (const [kind, list] of Object.entries(PRICES)) for (const [name, price] of Object.entries(list)) await db.query(
    'INSERT INTO services (kind, ref, name, price) VALUES ($1, $2, $3, $4)', [kind, kind === 'test' ? name : name.toLowerCase(), kind === 'test' ? (TESTS[name] ?? SCANS[name]).name : name, price])
  await db.query(`INSERT INTO payers (name, percent) VALUES ('Khidmat Health Plan (invented)', 80), ('Mehrabad Mills staff plan (invented)', 100) ON CONFLICT DO NOTHING`)
}

const URDU: Record<string, string> = {
  'DHQ Hospital Mehrabad': 'ڈی ایچ کیو ہسپتال مہرآباد', 'Outpatients': 'او پی ڈی', 'Laboratory': 'لیبارٹری', 'Pharmacy': 'فارمیسی',
  'Ground floor': 'گراؤنڈ فلور', 'First floor': 'پہلی منزل', 'Main entrance': 'مرکزی دروازہ',
  'Dr. Sana Malik': 'ڈاکٹر ثنا ملک', 'Dr. Omar Farooq': 'ڈاکٹر عمر فاروق', 'Dr. Amna Siddiqui': 'ڈاکٹر آمنہ صدیقی',
  'General medicine': 'عام امراض', 'Children': 'بچوں کے امراض', 'Heart': 'دل کے امراض',
  'Blood and samples': 'خون اور نمونے', 'Blood tests and sample drop-off': 'خون کے ٹیسٹ اور نمونے جمع کرانا', 'Medicine collection': 'ادویات کی وصولی', 'Prescriptions': 'نسخے',
  'Room 1': 'کمرہ 1', 'Room 2': 'کمرہ 2', 'Room 3': 'کمرہ 3', 'Booth 1': 'بوتھ 1', 'Booth 2': 'بوتھ 2', 'Window 1': 'کھڑکی 1', 'Window 2': 'کھڑکی 2',
  'Flu vaccines are given every morning at Outpatients. No appointment needed.': 'فلو کی ویکسین ہر صبح او پی ڈی میں لگائی جاتی ہے۔ اپائنٹمنٹ کی ضرورت نہیں۔',
}
/** Draft Urdu for the demo hospital's names, added once. */
async function seedUrdu(db: Db) {
  if ((await db.query(`SELECT 1 FROM wordings UNION ALL SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'admin@demo.test') LIMIT 1`)).rowCount) return
  await db.query('INSERT INTO wordings SELECT * FROM unnest($1::text[], $2::text[])', [Object.keys(URDU), Object.values(URDU)])
  await db.query('UPDATE hospital SET urdu = true')
}

/** `password` is only for tests, which log in as the invented staff. */
export async function seed(password?: string) {
  await migrate()
  await pool.query(
    `UPDATE hospital SET name = 'DHQ Hospital Mehrabad', address = 'Hospital Road, Civil Lines, Mehrabad', phone = '+92 61 000 0100', emergency = '1122', currency = 'PKR',
       notice = 'Flu vaccines are given every morning at Outpatients. No appointment needed.' WHERE name = ''`)
  const hash = password ? await hashPassword(password) : 'none'
  return tx(async (db) => {
    if ((await db.query('SELECT 1 FROM departments LIMIT 1')).rowCount) {
      // Demo hospitals made before these roles existed get them too.
      for (const p of PEOPLE.filter((p) => p.role === 'nurse' || p.role === 'cashier')) await db.query(
        `INSERT INTO users (name, email, password_hash, role) SELECT $1, $2, $3, $4 WHERE EXISTS (SELECT 1 FROM users WHERE email = 'admin@demo.test') ON CONFLICT DO NOTHING`, [p.name, p.email, hash, p.role])
      await seedPrices(db)
      await seedUrdu(db)
      await seedWards(db, hash)
      await seedHouse(db, hash)
      await seedScans(db, hash)
      return false
    }
    for (const d of DEPARTMENTS) {
      const { rows: [dep] } = await db.query('INSERT INTO departments (name, location, color, self_join, kind) VALUES ($1, $2, $3, $4, $5) RETURNING id', [d.name, d.location, d.color, d.selfJoin, d.kind])
      for (const q of d.queues) {
        const { rows: [queue] } = await db.query(
          `INSERT INTO queues (department_id, name, detail, prefix, daily_limit, default_minutes, qr_token) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [dep.id, q.name, q.detail, q.prefix, q.limit, q.minutes, randomBytes(16).toString('hex')])
        if (d.selfJoin) await db.query(`UPDATE queues SET book_from = '09:00', book_to = '17:00', video = true WHERE id = $1`, [queue.id])
        await db.query('INSERT INTO counters (queue_id, name) SELECT $1, unnest($2::text[])', [queue.id, q.rooms])
        // Doctors see patients every day in the demo, so it works at any hour.
        if (d.selfJoin) await db.query(`INSERT INTO queue_hours SELECT $1, day, '00:00', '23:59' FROM generate_series(0, 6) day`, [queue.id])
      }
    }
    for (const p of PEOPLE) {
      const { rows: [u] } = await db.query('INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id', [p.name, p.email, hash, p.role])
      await db.query('INSERT INTO staff_queues SELECT $1, id FROM queues WHERE prefix = ANY($2)', [u.id, p.prefixes])
    }
    await seedPrices(db)
    await seedUrdu(db)
    await seedWards(db, hash)
    await seedHouse(db, hash)
    await seedScans(db, hash)
    return true
  })
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await seed() ? 'Demo hospital added.' : 'The database already has data, so nothing was changed.')
  if (await seedHistory()) console.log('Invented past visits added for insights.')
  await closeSampleAccounts()
  await pool.end()
}
