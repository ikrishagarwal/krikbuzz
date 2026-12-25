/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision?: string | null }> };
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
// Only navigations and build assets are cached. APIs and credentials always use the network.
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api(?:\/|$)/, /^\/ws(?:\/|$)/] }));
self.addEventListener('message', event => { if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting()); });
self.addEventListener('activate', event => { event.waitUntil(self.clients.claim()); });
self.addEventListener('push', event => {
  if (!event.data) return;
  try {
    const data = event.data.json();
    if (typeof data.tag !== 'string' || !/^demo:\d+$/.test(data.tag)) return;
    event.waitUntil(self.registration.showNotification(String(data.title ?? 'Krikbuzz Live'), {
      body: String(data.body ?? ''), tag: data.tag, icon: '/icons/icon-192.png', data: { url: '/' },
    }));
  } catch { /* Ignore malformed pushes. */ }
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = windows.find(c => new URL(c.url).origin === self.location.origin);
    if (client) { await client.navigate('/'); await client.focus(); } else await self.clients.openWindow('/');
  })());
});
