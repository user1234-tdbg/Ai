/* TDBG AI — Web Push handler imported by the PWA service worker.
 * Displays real OS notification-bar alerts even when the browser or app is closed.
 */

const TDBG_PUSH_ICON = '/pwa-192x192.png';

function sanitizeNotificationUrl(raw) {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed) return '/';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    // Fallback to root
  }
  return '/';
}

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      try {
        payload = { body: event.data.text() };
      } catch {
        payload = {};
      }
    }
  }

  const title =
    typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim().slice(0, 100)
      : 'TDBG AI';
  const body =
    typeof payload.body === 'string' && payload.body.trim()
      ? payload.body.trim().slice(0, 400)
      : 'Vous avez une nouvelle notification sur TDBG AI.';
  const tag =
    typeof payload.tag === 'string' && payload.tag.trim()
      ? payload.tag.trim().slice(0, 80)
      : 'tdbg-ai-push';
  const url = sanitizeNotificationUrl(payload.url);

  const options = {
    body,
    icon: TDBG_PUSH_ICON,
    badge: TDBG_PUSH_ICON,
    tag,
    renotify: true,
    silent: false,
    requireInteraction: false,
    vibrate: [200, 100, 200],
    timestamp: Date.now(),
    data: { url },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = sanitizeNotificationUrl(event.notification?.data?.url);

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (client.url && 'focus' in client) {
            try {
              const clientOrigin = new URL(client.url).origin;
              if (targetUrl.startsWith('/') && clientOrigin === self.location.origin) {
                if ('navigate' in client && targetUrl !== '/') {
                  void client.navigate(targetUrl).catch(() => {});
                }
                return client.focus();
              }
            } catch {
              // Continue scanning
            }
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
      })
  );
});
