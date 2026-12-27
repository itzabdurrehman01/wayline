import '@fontsource/atkinson-hyperlegible/400.css'
import '@fontsource/atkinson-hyperlegible/700.css'
import '@fontsource/overpass/700.css'
import '@fontsource/overpass/900.css'
import '@fontsource/noto-nastaliq-urdu/arabic-400.css'
import '@fontsource/noto-nastaliq-urdu/arabic-700.css'
import './styles.css'
import './theme.ts'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './App.tsx'

// The first few failures on a screen are reported, so someone finds out before staff have to call.
const told = new Set<string>()
const tell = (what: unknown) => {
  const message = String((what as Error)?.message ?? what)
  if (!message || message === 'undefined' || told.has(message) || told.size >= 5 || /ResizeObserver/.test(message)) return
  told.add(message)
  void fetch('/api/problems', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: message.slice(0, 1000), page: location.pathname.replace(/[0-9a-f]{20,}/g, '…') }) }).catch(() => {})
}
window.addEventListener('error', (e) => tell(e.error ?? e.message))
window.addEventListener('unhandledrejection', (e) => tell(e.reason))

createRoot(document.getElementById('root')!).render(<StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>)
