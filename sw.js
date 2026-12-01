// Service Worker: App offline verfügbar machen. Wetter-Anfragen gehen immer ins Netz.
const VERSION = 'v131';
const SHELL = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/store.js',
  'js/util.js',
  'js/engine.js',
  'js/weather.js',
  'js/special.js',
  'js/icons.js',
  'js/places.js',
  'js/gcal.js',
  'js/remote.js',
  'js/gplaces.js',
  'js/holidays.js',
  'js/catalog.js',
  'js/formats.js',
  'js/config.js',
  'js/photos.js',
  'js/generate.js',
  'js/events.js',
  'js/images.js',
  'js/area.js',
  'js/taste.js',
  'js/legal.js',
  'js/vendor/supabase.js',
  'js/vendor/leaflet/leaflet.js',
  'js/vendor/leaflet/leaflet.css',
  'css/fonts.css',
  'fonts/CormorantGaramond-italic-400-latin-ext.woff2',
  'fonts/CormorantGaramond-italic-400-latin.woff2',
  'fonts/CormorantGaramond-normal-500-latin-ext.woff2',
  'fonts/CormorantGaramond-normal-500-latin.woff2',
  'fonts/DMSans-normal-400-latin-ext.woff2',
  'fonts/DMSans-normal-400-latin.woff2',
  'fonts/Italiana-normal-400-latin.woff2',
  'data/ideas.json',
  'data/recipes.json',
  'data/gespraechskarten.json',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Ortsdaten-Kacheln nicht in den App-Speicher legen: sie sind groß und werden über den normalen
  // Browser-Cache geladen. Sonst wächst der Speicher mit jeder Gegend – iOS beendet die App dann eher.
  if (url.pathname.includes('/katalog/')) return;
  // Netz zuerst (damit Updates sofort ankommen), Cache als Fallback offline.
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }) // beim Server nachfragen, ob es eine neue Version gibt
      .then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))),
  );
});

// Mitteilungen (Web Push) anzeigen
self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { body: e.data?.text() };
  }
  e.waitUntil(self.registration.showNotification(d.title || 'Datewell', {
    body: d.body || '',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: d.tag || undefined,
    data: { url: d.url || './' },
  }));
});

// Antippen öffnet Datewell an der richtigen Stelle
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || './';
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if ('focus' in w) {
        w.postMessage({ type: 'open', url });
        return w.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});
