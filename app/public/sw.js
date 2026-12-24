// MailCollect service worker (post-v1 "Full Web Push"): shows background
// server-pushed notifications and focuses/opens the message on click.
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'New mail', body: event.data ? event.data.text() : '' }
  }
  const title = data.title || 'New mail'
  const options = {
    body: data.body || '',
    icon: '/icon-512.png',
    badge: '/icon-512.png',
    data: { id: data.id || null },
  }
  if (data.id) options.tag = data.id
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const id = event.notification.data && event.notification.data.id
  const url = id ? `/messages/${encodeURIComponent(id)}` : '/inbox'
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of clients) {
      if ('focus' in client) {
        if (typeof client.navigate === 'function') {
          try { await client.navigate(url) } catch { /* cross-origin or unsupported */ }
        }
        return client.focus()
      }
    }
    return self.clients.openWindow(url)
  })())
})
