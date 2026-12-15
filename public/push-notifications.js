/* Phone reminders only. No background sync, offline writes, or automatic clock-in. */
self.addEventListener('push', event => {
  let message = {}
  try { message = event.data?.json() || {} } catch { /* Always display a visible notification. */ }
  if (!message || typeof message !== 'object') message = {}
  const url = ['/attendance', '/notifications'].includes(message.url) ? message.url : '/'
  event.waitUntil(self.registration.showNotification(
    typeof message.title === 'string' ? message.title : '工程管家提醒',
    {
      body: typeof message.body === 'string' ? message.body : '師傅辛苦了，記得照顧自己。',
      tag: typeof message.tag === 'string' ? message.tag : 'work-reminder',
      data: { url },
    },
  ))
})
self.addEventListener('notificationclick', event => {
  event.notification.close()
  const path = ['/attendance', '/notifications'].includes(event.notification.data?.url) ? event.notification.data.url : '/'
  const url = new URL(path, self.location.origin).href
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin)
    if (existing) {
      await existing.navigate(url)
      return existing.focus()
    }
    return self.clients.openWindow(url)
  })())
})
