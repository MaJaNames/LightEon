/* Общие UI-помощники сайта: уведомления, копирование, кнопка «наверх». */
(function (global) {
  'use strict';

  function isEditable(target) {
    return !!(target && (
      target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' || target.isContentEditable
    ));
  }

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    }
    fallbackCopy(text);
    return Promise.resolve();
  }

  function fallbackCopy(text) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try { document.execCommand('copy'); } catch (err) { /* ignore */ }
    area.remove();
  }

  function toast(message, options) {
    const opts = options || {};
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.className = 'toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.innerHTML = '';
    const text = document.createElement('span');
    text.textContent = message;
    el.appendChild(text);
    if (opts.actionLabel && typeof opts.onAction === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = opts.actionLabel;
      btn.addEventListener('click', () => {
        el.classList.remove('show');
        opts.onAction();
      });
      el.appendChild(btn);
    }
    el.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = global.setTimeout(() => el.classList.remove('show'), opts.duration || 2600);
  }

  function bindBackToTop(options) {
    const opts = options || {};
    const threshold = opts.threshold || 600;
    if (document.getElementById('toTopBtn')) return document.getElementById('toTopBtn');
    const btn = document.createElement('button');
    btn.id = 'toTopBtn';
    btn.type = 'button';
    btn.className = 'to-top';
    btn.innerHTML = '↑';
    btn.setAttribute('aria-label', opts.label || 'Наверх');
    btn.title = opts.label || 'Наверх';
    btn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: opts.instant ? 'auto' : 'smooth' });
    });
    document.body.appendChild(btn);
    let ticking = false;
    const update = () => {
      btn.classList.toggle('show', (window.scrollY || window.pageYOffset || 0) > threshold);
      ticking = false;
    };
    window.addEventListener('scroll', () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(update);
    }, { passive: true });
    update();
    return btn;
  }

  global.EonUI = { isEditable, copyText, toast, bindBackToTop };
})(window);
