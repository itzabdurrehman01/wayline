// The free childhood schedule in Pakistan (EPI): six visits, from birth to 15 months.
// A hospital must check it against the national programme before relying on it.
export const VISITS = [
  { key: 'birth', name: 'At birth', days: 0 }, { key: 'w6', name: '6 weeks', days: 42 }, { key: 'w10', name: '10 weeks', days: 70 },
  { key: 'w14', name: '14 weeks', days: 98 }, { key: 'm9', name: '9 months', days: 274 }, { key: 'm15', name: '15 months', days: 456 },
] as const
/** `after` is the dose that must come first, at least four weeks before. `until` is the last age in days it still helps. */
type Dose = { name: string; against: string; visit: (typeof VISITS)[number]['key']; after?: string; until?: number }
export const DOSES: Record<string, Dose> = {
  bcg: { name: 'BCG', against: 'Tuberculosis', visit: 'birth', until: 365 },
  opv0: { name: 'Polio drops, birth dose', against: 'Polio', visit: 'birth', until: 42 },
  hepb: { name: 'Hepatitis B, birth dose', against: 'Hepatitis B', visit: 'birth', until: 42 },
  opv1: { name: 'Polio drops 1', against: 'Polio', visit: 'w6' },
  rota1: { name: 'Rotavirus 1', against: 'Severe diarrhoea', visit: 'w6', until: 730 },
  pcv1: { name: 'Pneumococcal 1', against: 'Pneumonia and meningitis', visit: 'w6' },
  penta1: { name: 'Pentavalent 1', against: 'Five diseases', visit: 'w6' },
  opv2: { name: 'Polio drops 2', against: 'Polio', visit: 'w10', after: 'opv1' },
  rota2: { name: 'Rotavirus 2', against: 'Severe diarrhoea', visit: 'w10', after: 'rota1', until: 730 },
  pcv2: { name: 'Pneumococcal 2', against: 'Pneumonia and meningitis', visit: 'w10', after: 'pcv1' },
  penta2: { name: 'Pentavalent 2', against: 'Five diseases', visit: 'w10', after: 'penta1' },
  opv3: { name: 'Polio drops 3', against: 'Polio', visit: 'w14', after: 'opv2' },
  ipv1: { name: 'Polio injection 1', against: 'Polio', visit: 'w14' },
  pcv3: { name: 'Pneumococcal 3', against: 'Pneumonia and meningitis', visit: 'w14', after: 'pcv2' },
  penta3: { name: 'Pentavalent 3', against: 'Five diseases', visit: 'w14', after: 'penta2' },
  mr1: { name: 'Measles and rubella 1', against: 'Measles and rubella', visit: 'm9' },
  tcv: { name: 'Typhoid', against: 'Typhoid', visit: 'm9' },
  ipv2: { name: 'Polio injection 2', against: 'Polio', visit: 'm9', after: 'ipv1' },
  mr2: { name: 'Measles and rubella 2', against: 'Measles and rubella', visit: 'm15', after: 'mr1' },
}
export const CHILD_DAYS = 5 * 365
const GAP = 28, LATE = 28, SOON = 14

const DAY = 86_400_000
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00Z`) + n * DAY).toISOString().slice(0, 10)
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00Z`) - Date.parse(`${from}T00:00Z`)) / DAY)

export type State = 'given' | 'overdue' | 'due' | 'soon' | 'later' | 'missed'
export type Slot = { dose: string; name: string; against: string; visit: string; dueOn: string; state: State }
/** Where a child stands today. A late dose moves the next one in its series, so nothing is given too close. */
export function schedule(born: string, given: Record<string, string>, today: string): Slot[] {
  const dueOn: Record<string, string> = {}
  return Object.entries(DOSES).map(([dose, d]) => {
    let due = plus(born, VISITS.find((v) => v.key === d.visit)!.days)
    if (d.after) {
      const spaced = plus(given[d.after] ?? (dueOn[d.after] < today ? today : dueOn[d.after]), GAP)
      if (spaced > due) due = spaced
    }
    dueOn[dose] = due
    const wait = daysBetween(today, due)
    const state: State = given[dose] ? 'given' : d.until && daysBetween(born, today) > d.until ? 'missed' : wait < -LATE ? 'overdue' : wait <= 0 ? 'due' : wait <= SOON ? 'soon' : 'later'
    return { dose, name: d.name, against: d.against, visit: d.visit, dueOn: due, state }
  })
}
