/**
 * Service Worker for Smart Food Expiry Prediction & Waste Minimization System (FreshGuard AI)
 * Caches core application shell assets for offline launch while keeping live external
 * API calls (Open Food Facts) network-only.
 */
'use strict';

const CACHE_NAME = 'freshguard-ai-shell-v4';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './js/config.js',
  './js/data.js',
  './js/services/i18nService.js',
  './js/components/illustrations.js',
  './js/services/inventoryService.js',
  './js/services/mlPredictionService.js',
  './js/services/productLookupService.js',
  './js/services/ocrService.js',
  './js/services/scannerService.js',
  './js/app.js',
  './locales/en.json',
  './locales/kn.json',
  './locales/hi.json',
  './locales/te.json',
  './locales/ta.json',
  './locales/ml.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept cross-origin requests or live server API endpoints
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }

  // Network-first with cache fallback for same-origin app shell & navigations
  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.ok) {
          const clone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return networkResponse;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return Response.error();
      })
  );
});
