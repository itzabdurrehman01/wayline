// Urdu for the staff pages. Page code stays in plain English: files that start with `@jsxImportSource ./say`
// have their words looked up here as they're drawn, and anything missing stays in English.
// It's a draft: a fluent speaker must check it before staff rely on it.
import { STAFF } from './staff-words.ts'

export type StaffLanguage = 'en' | 'ur'
const KEY = 'wayline.staff.language'
export const staffLanguage = (): StaffLanguage => localStorage.getItem(KEY) === 'ur' ? 'ur' : 'en'
export const keepLanguage = (l: StaffLanguage) => localStorage.setItem(KEY, l)
/** On only while the staff pages are open, so shared pieces stay as they are on the public site. */
export const speaking = { on: false }
/** Pages about someone's care stay in English until a medical translator has checked every word. Administration does too. */
export const CLINICAL = /^\/(patient|wards|stay|letter|maternity|vaccines|monitors|theatres|round|board|results|repeats|worklist|blood|nurse|admin)\b/

const patterns = Object.entries(STAFF).filter(([k]) => k.includes('{')).map(([english, urdu]) => {
  const names: string[] = []
  const source = english.split(/(\{\w+\})/).map((part) => {
    if (!/^\{\w+\}$/.test(part)) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const name = part.slice(1, -1); names.push(name)
    return /^n\d?$/.test(name) ? '([\\d,.:]+)' : '(.+?)' // {n}, {n2}: a number or a time. Anything else: any words.
  }).join('')
  return { fits: new RegExp(`^${source}$`), names, urdu }
}).sort((a, b) => b.fits.source.length - a.fits.source.length)
const known = new Map<string, string>()

/** English words nobody has written in Urdu yet. Read it in the browser's console as `waylineMissing`. */
const missing = new Set<string>()
Object.assign(globalThis, { waylineMissing: missing })

export function say(english: string): string {
  if (!speaking.on) return english
  const words = english.trim()
  if (!/[A-Za-z]{2}/.test(words)) return english
  let urdu = known.get(words) ?? STAFF[words]
  if (urdu === undefined) {
    for (const p of patterns) {
      const found = p.fits.exec(words)
      if (!found) continue
      urdu = p.urdu.replace(/\{(\w+)\}/g, (_, name) => { const value = found[p.names.indexOf(name) + 1]; return STAFF[value] ?? value })
      break
    }
    // The mark keeps a full stop at the end of an English sentence on a right-to-left page.
    if (urdu === undefined) { missing.add(words); return /[.?!)]$/.test(english) ? `${english}\u200e` : english }
    if (known.size > 5000) known.clear() // names and times go through here too
    known.set(words, urdu)
  }
  return english.replace(words, () => urdu)
}
