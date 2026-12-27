// Every account opens exactly one portal. The database decides which, never the page they came from.
export const PORTALS = {
  patient: 'Patient', reception: 'Reception', nurse: 'Nursing', doctor: 'Doctors', emergency: 'Emergency', lab: 'Laboratory',
  imaging: 'X-ray and scans', pharmacy: 'Pharmacy', cashier: 'Billing', support: 'Support services', admin: 'Administration',
} as const
export type Portal = keyof typeof PORTALS
export const PORTAL_KEYS = Object.keys(PORTALS) as [Portal, ...Portal[]]

/** Hospital staff who see patients all have one role. Where they work decides their portal. */
export const PORTAL = `CASE WHEN u.role <> 'staff' THEN u.role ELSE coalesce((
  SELECT CASE WHEN bool_or(d.kind = 'clinic' AND NOT d.emergency) THEN 'doctor' WHEN bool_or(d.emergency) THEN 'emergency' WHEN bool_or(d.kind = 'lab') THEN 'lab' WHEN bool_or(d.kind = 'imaging') THEN 'imaging' WHEN bool_or(d.kind = 'pharmacy') THEN 'pharmacy' END
  FROM staff_queues s JOIN queues q ON q.id = s.queue_id AND q.archived_at IS NULL JOIN departments d ON d.id = q.department_id WHERE s.user_id = u.id), 'doctor') END`
