// PMS service worker: makes the web app installable, shows push notifications
// (even when every tab is closed) and shows a friendly page when the device is offline.
const VERSION = 'vxb-sw-3';
const OFFLINE = 'offline.html';
const PRECACHE = [OFFLINE, 'assets/img/pms-mark.svg', 'assets/icons/icon-192.png', 'assets/icons/badge-96.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Live data always comes from the server; only page loads fall back to the offline page.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.mode !== 'navigate' || req.method !== 'GET') return;
  event.respondWith(fetch(req).catch(() => caches.match(OFFLINE, { ignoreSearch: true })));
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    windows.forEach((w) => w.postMessage({ type: 'vx-push', data }));
    // Someone is looking at the app right now: it plays the chime and updates the bell itself.
    if (windows.some((w) => w.focused && w.visibilityState === 'visible')) return;
    await self.registration.showNotification(data.title || 'PMS', {
      body: data.body || '',
      icon: 'assets/icons/icon-192.png',
      badge: 'assets/icons/badge-96.png',
      tag: data.tag || undefined,
      renotify: Boolean(data.tag),
      data: { url: data.url || '' },
      timestamp: Date.now(),
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const hash = String(event.notification.data?.url || '').replace(/^[^#]*/, '');
  const target = new URL('./' + hash, self.registration.scope).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((w) => w.url.startsWith(self.registration.scope));
    if (open) {
      await open.focus();
      open.postMessage({ type: 'vx-open', url: hash });
      return;
    }
    await self.clients.openWindow(target);
  })());
});

// The browser rotated the push subscription: tell the open app so it can register the new one.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((ws) => ws.forEach((w) => w.postMessage({ type: 'vx-resubscribe' }))));
});
