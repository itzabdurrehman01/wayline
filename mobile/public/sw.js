// Lets the patient app open in a browser with no connection. It keeps only the
// app's own files. Patients' information never passes through here: /api is left alone.
const KEEP = 'wayline-app-1', MOST = 90
const SCREENS = [] // filled in by scripts/offline.mjs when the app is built, so every screen opens offline

self.addEventListener('install', (e) => { e.waitUntil(caches.open(KEEP).then((c) => c.add('/app/').then(() => Promise.allSettled(SCREENS.map(async (s) => { if (!await c.match(s)) await c.add(s) })))).then(() => self.skipWaiting())) })
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith('wayline-app-') && k !== KEEP).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})

async function page(request) {
  const kept = await caches.open(KEEP)
  try {
    const fresh = await fetch(request, { signal: AbortSignal.timeout(5000) })
    if (fresh.ok) await kept.put('/app/', fresh.clone())
    return fresh
  } catch (e) {
    const old = await kept.match('/app/')
    if (old) return old
    throw e
  }
}

// These files have a hash in their name, so a kept copy is never out of date.
async function file(request) {
  const kept = await caches.open(KEEP)
  const old = await kept.match(request)
  if (old) return old
  const fresh = await fetch(request)
  if (fresh.ok) {
    await kept.put(request, fresh.clone())
    const all = (await kept.keys()).filter((r) => new URL(r.url).pathname !== '/app/')
    await Promise.all(all.slice(0, Math.max(0, all.length - MOST)).map((r) => kept.delete(r)))
  }
  return fresh
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith('/app')) return
  if (e.request.mode === 'navigate') e.respondWith(page(e.request))
  else if (/^\/app\/(_expo\/static|assets)\//.test(url.pathname)) e.respondWith(file(e.request))
})
