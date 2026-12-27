// Shows an alert after the page is closed. It keeps no pages and reads nothing else.
self.addEventListener('push', (event) => {
  const { title = 'Wayline', body = '', about = '' } = event.data ? event.data.json() : {}
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((pages) => {
    // Someone looking at the page already sees it there. Safari needs one shown every time.
    if (pages.some((p) => p.visibilityState === 'visible' && new URL(p.url).pathname.startsWith('/my')) && !/^((?!chrome|android).)*safari/i.test(navigator.userAgent)) return
    return self.registration.showNotification(title, { body, tag: about || undefined, data: about, icon: '/app-icon.png' })
  }))
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((pages) => {
    const page = pages.find((p) => new URL(p.url).pathname.startsWith('/my'))
    return page ? page.focus() : self.clients.openWindow('/my')
  }))
})
