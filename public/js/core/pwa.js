/* Регистрация service worker: офлайн-режим, кеширование оболочки и уведомление об обновлении. */
(function (global) {
  'use strict';

  let deferredInstallPrompt = null;

  function canInstall() {
    return !!deferredInstallPrompt;
  }

  async function promptInstall() {
    const prompt = deferredInstallPrompt;
    if (!prompt) return false;
    deferredInstallPrompt = null;
    try {
      prompt.prompt();
      const choice = await prompt.userChoice;
      return !!(choice && choice.outcome === 'accepted');
    } catch (err) {
      return false;
    } finally {
      document.dispatchEvent(new CustomEvent('eon-install-unavailable'));
    }
  }

  global.EonPwa = { canInstall, promptInstall };

  global.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    document.dispatchEvent(new CustomEvent('eon-install-available'));
  });

  global.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    document.dispatchEvent(new CustomEvent('eon-install-unavailable'));
  });

  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
  if (!global.isSecureContext) return;

  const NOTICE_ID = 'eonUpdateNotice';
  let hadController = !!navigator.serviceWorker.controller;
  let reloading = false;

  function hideNotice() {
    const box = document.getElementById(NOTICE_ID);
    if (box) box.remove();
  }

  function showUpdateNotice() {
    if (document.getElementById(NOTICE_ID) || !document.body) return;
    const box = document.createElement('div');
    box.id = NOTICE_ID;
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    box.style.cssText = [
      'position:fixed', 'left:50%', 'bottom:24px', 'transform:translateX(-50%)',
      'z-index:200', 'display:flex', 'align-items:center', 'gap:10px',
      'max-width:min(520px, calc(100vw - 24px))', 'padding:10px 12px 10px 16px',
      'border-radius:12px', 'border:1px solid var(--line, #d8d1c4)',
      'background:var(--panel, #fff)', 'color:var(--ink, #2b2620)',
      'box-shadow:0 8px 30px rgba(0,0,0,.22)',
      'font:13px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif'
    ].join(';');

    const text = document.createElement('span');
    text.textContent = 'Доступна новая версия сайта.';
    text.style.cssText = 'flex:1;min-width:0';

    const reload = document.createElement('button');
    reload.type = 'button';
    reload.textContent = 'Обновить';
    reload.style.cssText = [
      'flex:none', 'padding:6px 12px', 'border:0', 'border-radius:8px',
      'background:var(--accent, #b8752f)', 'color:#fff', 'font:inherit',
      'font-weight:600', 'cursor:pointer'
    ].join(';');
    reload.addEventListener('click', () => {
      reloading = true;
      location.reload();
    });

    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '✕';
    close.setAttribute('aria-label', 'Скрыть уведомление');
    close.style.cssText = [
      'flex:none', 'width:28px', 'height:28px', 'padding:0', 'border:0',
      'border-radius:7px', 'background:transparent', 'color:var(--muted, #6f675c)',
      'font:inherit', 'cursor:pointer'
    ].join(';');
    close.addEventListener('click', hideNotice);

    box.append(text, reload, close);
    document.body.appendChild(box);
  }

  const register = () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then((registration) => {
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) return;
          registration.update().catch(() => {});
        });
      })
      .catch((err) => console.warn('Service worker не зарегистрирован:', err));
  };

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    if (!hadController) {
      hadController = true;
      return;
    }
    hadController = true;
    showUpdateNotice();
  });

  if (document.readyState === 'complete') register();
  else global.addEventListener('load', register, { once: true });
})(window);
