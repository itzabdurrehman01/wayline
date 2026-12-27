// Urdu for the staff pages. Page code stays in plain English: files that start with `@jsxImportSource ./say`
// have their words looked up here as they're drawn, and anything missing stays in English.
// It's a draft: a fluent speaker must check it before staff rely on it.
import { CARE, LABELS, OFFICE } from './care-words.ts'
import { own } from './own.ts'
import { STAFF as WORK } from './staff-words.ts'

const STAFF: Record<string, string> = { ...CARE, ...OFFICE, ...WORK }

export type StaffLanguage = 'en' | 'ur'
const KEY = 'wayline.staff.language'
export const staffLanguage = (): StaffLanguage => localStorage.getItem(KEY) === 'ur' ? 'ur' : 'en'
export const keepLanguage = (l: StaffLanguage) => localStorage.setItem(KEY, l)
/** On only while the staff pages are open, so shared pieces stay as they are on the public site. */
export const speaking = { on: false, care: false }
/** Pages about someone's care. They stay in English until the hospital says a medical translator has checked the words. */
export const CLINICAL = /^\/(patient|wards|stay|maternity|vaccines|monitors|theatres|round|board|results|repeats|worklist|blood|nurse)\b/
/** Paper that leaves the building. Another hospital must be able to read it, so it's always in English. */
export const PAPERS = /^\/(letter\/|stay\/\d+\/letter|patient\/\d+\/print)/
/** A mistake in these could hurt someone, so the English stays beside the Urdu. */
const RISKY = /allerg|pregnan|\bdose|overdue|\bdanger|expired|blood group|severe|critical|\bstop\b|refuse|not given|warning|never /i

/** What a gap may hold. {n} and {n2} are a number or a time, and any name not listed here may be any words. */
const KINDS: Record<string, string> = {
  token: '([A-Z]{1,3}-\\d+)', money: '([−-]?Rs\\. ?[\\d,.]+)', when: '([^.]*?\\d[^.]*?|today|yesterday|tomorrow)', day: '([^.]*?\\d[^.]*?|[A-Z][a-z]+day|today|yesterday|tomorrow)',
}
/**
 * On a page that runs right to left, "O−" would be shown as "−O", and a phone number back to front.
 * These marks keep such words in their own order. They can't be seen.
 */
const whole = (s: string): string => s.startsWith(', ') ? `، ${whole(s.slice(2).trim())}` : /^[^A-Za-z0-9\s]|[^A-Za-z0-9\s]$|\d[\s/−-]+\d|[A-Za-z0-9][.,:] /.test(s) && /[A-Za-z0-9]/.test(s) && !/[\u0600-\u06ff]/.test(s) ? `\u2066${s}\u2069` : s
const patternsOf = (words: Record<string, string>) => Object.entries(words).filter(([k]) => k.includes('{')).map(([english, urdu]) => {
  const names: string[] = []
  const source = english.split(/(\{\w+\})/).map((part) => {
    if (!/^\{\w+\}$/.test(part)) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const name = part.slice(1, -1); names.push(name)
    return /^n\d?$/.test(name) ? '([\\d,.:]+)' : KINDS[name] ?? '(.+?)'
  }).join('')
  return { fits: new RegExp(`^${source}$`), names, urdu }
}).sort((a, b) => b.fits.source.length - a.fits.source.length)
const patterns = patternsOf(STAFF), labels = patternsOf({ ...STAFF, ...LABELS })
const known = new Map<string, string>(), knownLabels = new Map<string, string>()

/** English words nobody has written in Urdu yet. Read it in the browser's console as `waylineMissing`. */
const missing = new Set<string>()
Object.assign(globalThis, { waylineMissing: missing })

/** `label`: only a screen reader or a hover says it, so it may name a person or a thing inside a sentence. */
export function say(english: string, label = false): string {
  if (!speaking.on) return english
  const words = english.trim()
  if (!words) return english
  if (!/[A-Za-z]{2}/.test(words) || own.has(words)) return english.replace(words, whole)
  const seen = label ? knownLabels : known
  let urdu = seen.get(words) ?? STAFF[words] ?? (label ? LABELS[words] : undefined)
  if (urdu === undefined) {
    for (const p of label ? labels : patterns) {
      const found = p.fits.exec(words)
      if (!found) continue
      urdu = p.urdu.replace(/\{(\w+)\}/g, (_, name) => { const value = found[p.names.indexOf(name) + 1]; return (own.has(value) ? undefined : STAFF[value]) ?? (/[A-Za-z]/.test(value) ? `\u2066${value}\u2069` : whole(value)) })
      break
    }
    if (urdu === undefined) { missing.add(words); return english.replace(words, whole) }
    if (seen.size > 5000) seen.clear() // names and times go through here too
    if (RISKY.test(words) && (words in CARE || CLINICAL.test(location.pathname))) urdu = `${urdu} (\u2066${words}\u2069)`
    seen.set(words, urdu)
  }
  return english.replace(words, () => urdu)
}
