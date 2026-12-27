import { z } from 'zod'

export const id = z.coerce.number().int().positive().max(2_147_483_647)
export const name = z.string().trim().min(2, 'Enter a name.').max(80)
export const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.'))
export const password = z.string().min(8, 'Use at least 8 characters for the password.').max(200)
export const phone = z.string().trim().regex(/^\+?[\d\s-]{7,20}$/, 'Enter a valid phone number.').optional().or(z.literal('').transform(() => undefined))
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter times like 09:00.')
export const day = z.iso.date('Enter a date.')
