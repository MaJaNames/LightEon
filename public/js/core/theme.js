/* Общая тема справочника и чек-листа: ключ eon:theme, синхронизация вкладок. */
(function (global) {
  'use strict';

  const KEY = 'eon:theme';
  const EVENT = 'eon:themechange';

  function getTheme() {
    try { return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light'; } catch (err) { return 'light'; }
  }

  function applyTheme(theme = getTheme()) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
    try {
      const meta = document.querySelector('meta[name="theme-color"]');
      const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
      if (meta && bg) meta.setAttribute('content', bg);
    } catch (err) { /* ignore */ }
    document.dispatchEvent(new CustomEvent(EVENT, { detail: { theme: next } }));
    return next;
  }

  function setTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    try { localStorage.setItem(KEY, next); } catch (err) { /* ignore */ }
    applyTheme(next);
  }

  // Кнопка темы: подпись в справочнике и иконка в чек-листе.
  function bindToggle(button, options = {}) {
    if (!button) return;
    const label = !!options.label;
    const update = () => {
      const dark = document.documentElement.dataset.theme === 'dark';
      if (label) button.textContent = dark ? 'Светлая тема' : 'Тёмная тема';
      else button.textContent = dark ? '☀' : '☾';
      button.title = dark ? 'Светлая тема' : 'Тёмная тема';
      button.setAttribute('aria-label', dark ? 'Включить светлую тему' : 'Включить тёмную тему');
    };
    button.addEventListener('click', () => {
      setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    });
    document.addEventListener(EVENT, update);
    update();
  }

  global.addEventListener('storage', (event) => {
    if (event.key === KEY) applyTheme();
  });

  global.EonTheme = { key: KEY, getTheme, applyTheme, setTheme, bindToggle };
  applyTheme();
})(window);
