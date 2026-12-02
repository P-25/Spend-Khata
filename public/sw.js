// Spend Khata service worker: makes the app shell open instantly and offline.
// Only same-origin files are cached. Your data (Supabase) is never cached here.
const CACHE = 'spend-khata-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  ),
);

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const put = (res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
    }
    return res;
  };
  if (e.request.mode === 'navigate') {
    // Page: network first (gets updates), cached copy when offline.
    e.respondWith(fetch(e.request).then(put).catch(() => caches.match(e.request).then((r) => r || caches.match('./'))));
    return;
  }
  // Hashed JS/CSS/icons never change: cache first.
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then(put)));
});
