// Startet sofort aus dem Cache (auch offline) und lädt im Hintergrund nach: Updates gelten ab dem nächsten Öffnen.
const CACHE = 'gmeter';
const FILES = ['./', 'app.css', 'app.js', 'core.js', 'track.js', 'share.js', 'course.js', 'manifest.webmanifest', 'icon.png'];

const refresh = async () => {
  // Alles oder nichts, damit nie alte und neue Dateien gemischt werden.
  const responses = await Promise.all(FILES.map(f => fetch(f, { cache: 'no-cache' })));
  if (!responses.every(r => r.ok)) throw new Error('Update unvollständig');
  const cache = await caches.open(CACHE);
  await Promise.all(FILES.map((f, i) => cache.put(f, responses[i])));
};

self.addEventListener('install', e => e.waitUntil(refresh().then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit ?? fetch(e.request)));
});
self.addEventListener('message', e => { if (e.data === 'refresh') e.waitUntil(refresh().catch(() => {})); });
