// React's own way of drawing, with one step before it: plain words on a page are said in the staff member's language.
import { Fragment, jsx as draw, jsxs as drawMany } from 'react/jsx-runtime'
import { Link, NavLink } from 'react-router'
import { say } from './say.ts'

type Props = Record<string, unknown> & { children?: unknown }
const SPOKEN = ['aria-label', 'placeholder', 'title', 'alt'] as const
const plain = (x: unknown): x is string | number => typeof x === 'string' || typeof x === 'number'

/** "3" and " waiting" arrive as two pieces but are one phrase, so pieces side by side are said together. */
function sayAll(children: unknown[]) {
  const out = [...children]
  for (let i = 0; i < out.length; i++) {
    if (!plain(out[i])) continue
    let end = i
    while (end + 1 < out.length && (plain(out[end + 1]) || out[end + 1] === false || out[end + 1] == null)) end++
    out[i] = say(out.slice(i, end + 1).filter(plain).join(''))
    for (let k = i + 1; k <= end; k++) out[k] = null
    i = end
  }
  return out
}
function spoken(active: () => boolean, type: unknown, props: Props): Props {
  if (!active() || props.translate === 'no' || (typeof type !== 'string' && type !== Fragment && type !== Link && type !== NavLink)) return props
  const next: Props = { ...props }
  for (const name of SPOKEN) if (typeof next[name] === 'string') next[name] = say(next[name] as string, true)
  // An option without a value sends its words, so those must not change.
  if (type === 'option' && props.value === undefined) return next
  if (typeof next.children === 'string') next.children = say(next.children)
  return next
}
export function drawing(active: () => boolean) {
  const jsx = (type: never, props: Props, key?: string) => draw(type, spoken(active, type, props), key)
  const jsxs = (type: never, props: Props, key?: string) => {
    const next = spoken(active, type, props)
    return drawMany(type, next !== props && Array.isArray(next.children) ? { ...next, children: sayAll(next.children) } : next, key)
  }
  return { jsx, jsxs, jsxDEV: (type: never, props: Props, key: string | undefined, many: boolean) => (many ? jsxs : jsx)(type, props, key) }
}
