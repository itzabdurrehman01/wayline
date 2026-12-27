// The tests a doctor can order. Ranges are typical for adults: a real hospital
// would replace them with its own laboratory's.
type Line = { name: string; unit: string; low: number; high: number } | { name: string; options: string[]; usual: string }
export const TESTS: Record<string, { name: string; lines: Line[] }> = {
  'blood-count': { name: 'Full blood count', lines: [
    { name: 'Haemoglobin', unit: 'g/dL', low: 12, high: 17 }, { name: 'White cells', unit: '10⁹/L', low: 4, high: 11 }, { name: 'Platelets', unit: '10⁹/L', low: 150, high: 400 }] },
  sugar: { name: 'Fasting blood sugar', lines: [{ name: 'Glucose', unit: 'mg/dL', low: 70, high: 100 }] },
  hba1c: { name: 'Long-term blood sugar (HbA1c)', lines: [{ name: 'HbA1c', unit: '%', low: 4, high: 5.6 }] },
  kidney: { name: 'Kidney function', lines: [{ name: 'Creatinine', unit: 'mg/dL', low: 0.6, high: 1.3 }, { name: 'Urea', unit: 'mg/dL', low: 15, high: 45 }] },
  liver: { name: 'Liver function', lines: [{ name: 'ALT', unit: 'U/L', low: 7, high: 56 }, { name: 'Bilirubin', unit: 'mg/dL', low: 0.2, high: 1.2 }] },
  cholesterol: { name: 'Cholesterol', lines: [{ name: 'Total cholesterol', unit: 'mg/dL', low: 100, high: 200 }, { name: 'LDL', unit: 'mg/dL', low: 0, high: 130 }] },
  thyroid: { name: 'Thyroid (TSH)', lines: [{ name: 'TSH', unit: 'mIU/L', low: 0.4, high: 4 }] },
  urine: { name: 'Urine check', lines: ['Protein', 'Glucose', 'Blood'].map((name) => ({ name, options: ['Negative', 'Trace', 'Positive'], usual: 'Negative' })) },
  dengue: { name: 'Dengue rapid test', lines: [{ name: 'Dengue NS1', options: ['Negative', 'Positive'], usual: 'Negative' }] },
}

// Scans the imaging department can do. `rays` are the ones to avoid in pregnancy; `sample` is the demo's drawing.
export const SCANS: Record<string, { name: string; rays: boolean; sample: 'chest' | 'bone' | 'spine' | 'ultrasound' | 'head' }> = {
  'xray-chest': { name: 'Chest X-ray', rays: true, sample: 'chest' }, 'xray-hand': { name: 'Hand or wrist X-ray', rays: true, sample: 'bone' }, 'xray-leg': { name: 'Leg or knee X-ray', rays: true, sample: 'bone' }, 'xray-spine': { name: 'Back X-ray', rays: true, sample: 'spine' },
  'us-abdomen': { name: 'Abdomen ultrasound', rays: false, sample: 'ultrasound' }, 'us-pregnancy': { name: 'Pregnancy ultrasound', rays: false, sample: 'ultrasound' }, 'us-heart': { name: 'Heart ultrasound (echo)', rays: false, sample: 'ultrasound' },
  'ct-head': { name: 'Head CT', rays: true, sample: 'head' }, 'ct-chest': { name: 'Chest CT', rays: true, sample: 'chest' }, 'mri-head': { name: 'Head MRI', rays: false, sample: 'head' }, 'mri-spine': { name: 'Back MRI', rays: false, sample: 'spine' },
}

export type Result = { name: string; value: string; unit: string; usual: string; outside: boolean }

/** Checks each line and marks the values outside the usual range. Returns null if a line is missing or isn't valid. */
export function readResults(test: string, values: Record<string, string>): Result[] | null {
  const lines = TESTS[test]?.lines ?? []
  const results = lines.map((l): Result | null => {
    const value = (values[l.name] ?? '').trim()
    if ('options' in l) return l.options.includes(value) ? { name: l.name, value, unit: '', usual: l.usual, outside: value !== l.usual } : null
    const n = Number(value)
    if (!value || !Number.isFinite(n) || n < 0 || n > 100_000) return null
    return { name: l.name, value: String(n), unit: l.unit, usual: `${l.low} to ${l.high}`, outside: n < l.low || n > l.high }
  })
  return results.length && results.every((r) => r !== null) ? results : null
}

// Medicines that share a well-known allergy. This catches common mistakes; it
// is not a full interaction checker and never replaces the doctor's judgement.
const FAMILIES = [
  ['penicillin', 'amoxicillin', 'ampicillin', 'co-amoxiclav', 'augmentin', 'flucloxacillin', 'piperacillin'],
  ['sulfa', 'sulfamethoxazole', 'co-trimoxazole', 'sulfasalazine'],
  ['nsaid', 'aspirin', 'ibuprofen', 'diclofenac', 'naproxen'],
]
export function allergyClash(medicine: string, allergies: string[]): string | undefined {
  const wanted = medicine.toLowerCase()
  const family = FAMILIES.find((f) => f.some((m) => wanted.includes(m)))
  return allergies.find((a) => {
    const name = a.toLowerCase().trim()
    return wanted.includes(name) || name.includes(wanted) || !!family?.some((m) => name.includes(m))
  })
}
