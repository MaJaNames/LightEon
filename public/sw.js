/* Service worker: кеширует оболочку сайта, данные и ресурсы для офлайн-режима. */
'use strict';

const CACHE_NAME = 'eon-sveta-v11';
const CACHE_PREFIX = 'eon-sveta-';

const PRECACHE = [
  './',
  './index.html',
  './checklist.html',
  './incubation.html',
  './items.html',
  './showoff.html',
  './editor.html',
  './manifest.json',
  './css/theme.css',
  './css/ui.css',
  './css/header.css',
  './css/site.css',
  './css/checklist.css',
  './css/items.css',
  './css/editor.css',
  './css/incubation.css',
  './js/core/theme.js',
  './js/core/util.js',
  './js/core/ui.js',
  './js/core/header.js',
  './js/core/pwa.js',
  './js/site/app.js',
  './js/site/search.js',
  './js/checklist/config.js',
  './js/checklist/utils.js',
  './js/checklist/atlas.js',
  './js/checklist/map.js',
  './js/checklist/parser.js',
  './js/checklist/store.js',
  './js/checklist/chest.js',
  './js/checklist/catalog.js',
  './js/checklist/app.js',
  './js/editor.js',
  './js/incubation.js',
  './js/items.js',
  './data/site-data.js',
  './data/recipes/Wood.json',
  './data/recipes/Bronze.json',
  './data/recipes/Silver.json',
  './data/recipes/Gold.json',
  './data/recipes/Sky.json',
  './data/items/Wood.json',
  './data/items/Bronze.json',
  './data/items/Silver.json',
  './data/items/Gold.json',
  './data/items/Sky.json',
  './icons/icon.svg',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

function scopeUrl(path) {
  return new URL(path, self.registration.scope).href;
}

function isCacheable(response) {
  return !!response && response.status === 200;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE.map(scopeUrl)))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

// Навигация: сначала сеть (чтобы страница была свежей), при отсутствии сети — кеш.
async function navigationFallback(cache, request) {
  const exact = await cache.match(request);
  if (exact) return exact;
  const loose = await cache.match(request, { ignoreSearch: true });
  if (loose) return loose;
  return cache.match(scopeUrl('./index.html'));
}

async function handleNavigation(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const copy = response.clone();
      cache.put(request, copy).catch(() => {});
      return response;
    }
    // Прокси-сервер или хостинг может вернуть 5xx вместо сетевой ошибки —
    // в этом случае тоже показываем сохранённую страницу.
    if (response && response.status < 500) return response;
    const fallback = await navigationFallback(cache, request);
    if (fallback) return fallback;
    return response;
  } catch (err) {
    const fallback = await navigationFallback(cache, request);
    if (fallback) return fallback;
    return new Response('Страница недоступна без соединения.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

// Статика и данные: stale-while-revalidate — сразу отдаём кеш и обновляем его в фоне.
async function handleAsset(event) {
  const request = event.request;
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  const network = fetch(request).then((response) => {
    if (isCacheable(response)) {
      const copy = response.clone();
      cache.put(request, copy).catch(() => {});
    }
    return response;
  });
  if (cached) {
    event.waitUntil(network.catch(() => null));
    return cached;
  }
  try {
    return await network;
  } catch (err) {
    const loose = await cache.match(request, { ignoreSearch: true });
    if (loose) return loose;
    return new Response('Ресурс недоступен без соединения.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }
  event.respondWith(handleAsset(event));
});
