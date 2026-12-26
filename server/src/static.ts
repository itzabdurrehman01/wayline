import { existsSync } from 'node:fs'
import path from 'node:path'
import express, { type Express } from 'express'

/** In the container, one server also hosts the staff website (/) and patient app (/app). */
export function serveSites(app: Express, root = path.resolve(import.meta.dirname, '../public')) {
  for (const [url, folder] of [['/app', 'app'], ['/', 'web']] as const) {
    const dir = path.join(root, folder)
    if (!existsSync(dir)) continue
    app.use(url, express.static(dir, {
      // Built files have a hash in their name, so they never change. Pages do.
      setHeaders: (res, file) => { res.setHeader('cache-control', /[\\/](assets|static)[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache') },
    }))
    // Addresses like /queue/3 are handled in the browser, so send the page.
    app.use(url, (req, res, next) => {
      if (req.method !== 'GET' || path.extname(req.path)) return next()
      res.setHeader('cache-control', 'no-cache')
      res.sendFile('index.html', { root: dir })
    })
  }
}
