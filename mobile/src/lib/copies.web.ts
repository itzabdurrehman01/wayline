const PREFIX = 'wayline.app.copy.'
export const loadCopy = async (name: string) => localStorage.getItem(PREFIX + name)
export const saveCopy = async (name: string, value: string) => { localStorage.setItem(PREFIX + name, value) }
export async function clearCopies() { for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k) }

/** Keeps the app's own files in the browser, and lets people install it from the browser's menu. */
export function openWithoutConnection() {
  if (__DEV__ || !('serviceWorker' in navigator) || !location.pathname.startsWith('/app')) return
  const link = document.createElement('link')
  link.rel = 'manifest'; link.href = '/app/manifest.json'
  document.head.append(link)
  navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch((e) => console.warn('The app won’t open without a connection:', e.message))
}
