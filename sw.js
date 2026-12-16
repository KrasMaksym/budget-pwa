'use strict';

/* Service worker: офлайн-оболонка апки.
   API НБП (api.nbp.pl) НЕ кешуємо тут — курси кешує сама апка в localStorage. */

const CACHE = 'budget-pwa-v5';
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'sync.js',
  'firebase-config.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Курси НБП: тільки мережа, без агресивного кешування
  if (url.hostname === 'api.nbp.pl') return;
  if (event.request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;

  // Навігація: спочатку мережа (свіжа версія), офлайн — збережена оболонка
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put('index.html', copy));
          return res;
        })
        .catch(() => caches.match('index.html'))
    );
    return;
  }

  // Статика: кеш, потім мережа з оновленням кешу
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = fetch(event.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
