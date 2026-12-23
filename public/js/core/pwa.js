/* Регистрация service worker: офлайн-режим и кеширование оболочки сайта. */
(function (global) {
  'use strict';
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
  if (!global.isSecureContext) return;

  const register = () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .catch((err) => console.warn('Service worker не зарегистрирован:', err));
  };

  if (document.readyState === 'complete') register();
  else global.addEventListener('load', register, { once: true });
})(window);
