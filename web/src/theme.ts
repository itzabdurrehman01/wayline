import { useEffect, useState } from 'react'

const KEY = 'wayline.theme'
const system = matchMedia('(prefers-color-scheme: dark)')
const current = () => localStorage.getItem(KEY) ?? (system.matches ? 'dark' : 'light')
const apply = () => { document.documentElement.dataset.theme = current() }
apply() // before the first paint
system.addEventListener('change', apply)

export function useTheme() {
  const [theme, setTheme] = useState(current)
  useEffect(() => {
    const follow = () => setTheme(current())
    system.addEventListener('change', follow)
    return () => system.removeEventListener('change', follow)
  }, [])
  return { theme, toggle: () => { localStorage.setItem(KEY, theme === 'dark' ? 'light' : 'dark'); apply(); setTheme(current()) } }
}
