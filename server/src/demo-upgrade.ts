// Demo only. Databases seeded before the demo hospital moved to Pakistan get its names, places and rupees, once.
import { tx } from './db.ts'

const NOW: [was: string, is: string][] = [
  ['Harbour Works staff plan (invented)', 'Mehrabad Mills staff plan (invented)'], ['Clearwater Medical (invented)', 'Chenab Medical Supplies (invented)'], ['Northwind Health (invented)', 'Khidmat Health Plan (invented)'],
  ['orders@clearwater.invalid', 'orders@chenab-medical.invalid'], ['Beacon Pharma (invented)', 'Chenar Pharma (invented)'], ['Harbour Road Hospital', 'DHQ Hospital Mehrabad'],
  ['sales@beacon.invalid', 'sales@chenar-pharma.invalid'], ['Harbour bus station', 'Lari Adda bus stand'], ['Dr. Lena Fischer', 'Dr. Amna Siddiqui'],
  ['Riverside clinic', 'Canal Road clinic'], ['Hill Road school', 'Government school, Canal Road'], ['Dr. Ines Okafor', 'Dr. Mehwish Tariq'],
  ['12 Harbour Road', 'Hospital Road, Civil Lines, Mehrabad'], ['Dr. Omar Reyes', 'Dr. Omar Farooq'], ['Dr. Tariq Bell', 'Dr. Tariq Mehmood'],
  ['Marco Bianchi', 'Mansoor Gilani'], ['Lucia Prieto', 'Lubna Shaheen'], ['Felix Moreau', 'Fahad Abbasi'],
  ['Amira Haddad', 'Amina Durrani'], ['Leila Rahimi', 'Laiba Rahim'], ['Viktor Balan', 'Waseem Tareen'],
  ['Samir Haddou', 'Sameer Hunzai'], ['Chloe Martin', 'Sunita Kumari'], ['Theo Laurent', 'Tahir Janjua'],
  ['Emil Novotny', 'Ehsan Panhwar'], ['Harbour Road', 'Civil Lines'], ['Mateo Silva', 'Mudassar Butt'],
  ['Anya Petrov', 'Anum Zahra'], ['Jonas Weber', 'Junaid Mirza'], ['Pavel Horak', 'Parvez Masih'],
  ['Daan Visser', 'Danish Rajput'], ['Kofi Mensah', 'Kamran Bugti'], ['Elena Rossi', 'Iqra Chaudhry'],
  ['Aisha Bello', 'Ayesha Nawaz'], ['Rosa Medina', 'Rukhsar Awan'], ['3 Mill Lane', 'Canal Road, Mehrabad'],
  ['Tomas Berg', 'Muhammad Aslam'], ['Ines Costa', 'Rabia Khatoon'], ['Mara Quist', 'Mariam Yousaf'],
  ['Noel Abara', 'Naveed Akram'], ['Priya Nair', 'Parveen Bibi'], ['Clara Voss', 'Kiran Fatima'],
  ['Idris Kone', 'Idrees Khattak'], ['Adaeze Obi', 'Asma Kakar'], ['Oscar Lund', 'Asif Lashari'],
  ['Ruben Dias', 'Rizwan Dar'], ['Greta Holm', 'Ghazala Memon'], ['Lola Marin', 'Laraib Mengal'],
  ['Kai Moreno', 'Imran Ali'], ['Joel Amari', 'Faisal Rehman'], ['Milo Grant', 'Usman Ghani'],
  ['Hugo Lind', 'Ghulam Mustafa'], ['Yuki Sato', 'Zarmina Wazir'], ['Owen Hart', 'Owais Qadri'],
  ['Mina Park', 'Mehreen Gul'], ['Nina Falk', 'Naila Soomro'], ['Sven Dahl', 'Shahid Bangash'],
  ['Ada Admin', 'Rukhsana Qureshi'], ['Remy Desk', 'Adeel Hussain'], ['Nour Aziz', 'Shazia Parveen'],
  ['Cato Lind', 'Waqas Ahmed'], ['Pia Novak', 'Hamza Sheikh'], ['Bea Olsen', 'Nasreen Akhtar'],
  ['Tess Aldo', 'Hira Nawaz'], ['Hana Kim', 'Hina Baloch'], ['Lou Tran', 'Bushra Iqbal'],
  ['Ivy Chen', 'Sadia Batool'], ['555 0100', '+92 61 000 0100'], ['555 0140', '+92 61 000 0140'],
  ['555 0171', '+92 61 000 0171'], ['555 0199', '1122'], ['555 0191', '+92 300 000 0191'],
  ['Mill Lane, by the bakery', 'Canal Road, by the bakery'], ['8 Orchard Street', 'Street 4, Satellite Town'],
]
const URDU: Record<string, string> = {
  'DHQ Hospital Mehrabad': 'ڈی ایچ کیو ہسپتال مہرآباد', 'Civil Lines': 'سول لائنز', 'Canal Road clinic': 'کینال روڈ کلینک',
  'Dr. Omar Farooq': 'ڈاکٹر عمر فاروق', 'Dr. Amna Siddiqui': 'ڈاکٹر آمنہ صدیقی', 'Dr. Mehwish Tariq': 'ڈاکٹر مہوش طارق',
}
/** Prices were dollars and cents. This keeps every bill adding up while making them believable rupees. */
export const RUPEES = 25

export const upgradeDemo = () => tx(async (db) => {
  const { rowCount } = await db.query(`UPDATE hospital SET name = 'DHQ Hospital Mehrabad', address = 'Hospital Road, Civil Lines, Mehrabad', phone = '+92 61 000 0100', emergency = '1122' WHERE name = 'Harbour Road Hospital'`)
  if (!rowCount) return false
  const was = NOW.map(([a]) => a), is = NOW.map(([, b]) => b)
  await db.query('DELETE FROM wordings WHERE english = ANY($1)', [was])
  await db.query('INSERT INTO wordings SELECT * FROM unnest($1::text[], $2::text[]) ON CONFLICT DO NOTHING', [Object.keys(URDU), Object.values(URDU)])
  for (const [table, column] of [
    ['users', 'name'], ['queues', 'name'], ['patient_files', 'name'], ['visits', 'patient_name'], ['appointments', 'patient_name'], ['services', 'name'], ['payers', 'name'],
    ['suppliers', 'name'], ['suppliers', 'phone'], ['suppliers', 'email'], ['branches', 'name'], ['branches', 'address'], ['branches', 'phone'], ['ambulance_calls', 'place'], ['ambulance_calls', 'patient'],
  ]) await db.query(`UPDATE ${table} t SET ${column} = m.new FROM unnest($1::text[], $2::text[]) m(was, new) WHERE t.${column} = m.was`, [was, is])
  for (const [a, b] of NOW.filter(([a]) => a.startsWith('Dr. '))) await db.query(`UPDATE charges SET name = replace(name, $1, $2) WHERE name LIKE '%' || $1 || '%'`, [a, b])
  await db.query(`UPDATE ambulance_calls SET phone = '+92 300 000 0' || right(phone, 3) WHERE phone LIKE '555 %'`)
  await db.query(`UPDATE appointments SET phone = '+92 300 000 0' || right(phone, 3) WHERE phone LIKE '555 %'`)
  await db.query(`UPDATE hospital SET currency = 'PKR' WHERE currency = 'USD'`)
  for (const [table, columns] of [['services', ['price']], ['charges', ['unit_price']], ['discounts', ['amount']], ['payments', ['amount']], ['shifts', ['start_cash', 'expected', 'counted']]] as const)
    await db.query(`UPDATE ${table} SET ${columns.map((c) => `${c} = ${c} * ${RUPEES}`).join(', ')}`)
  return true
})
