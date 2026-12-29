/* Единая шапка сайта: навигация по разделам и общие действия. */
(function (global) {
  'use strict';

  const LINKS = [
    { id: 'index', href: 'index.html', label: 'Справочник' },
    { id: 'checklist', href: 'checklist.html', label: 'Чек-лист' },
    { id: 'incubation', href: 'incubation.html', label: 'Инкубация' },
    { id: 'items', href: 'items.html', label: 'Предметы' },
    { id: 'showoff', href: 'showoff.html', label: 'Showoff' },
    { id: 'editor', href: 'editor.html', label: 'Редактор' }
  ];

  function menuButton(id, label) {
    if (!id) return '';
    const aria = label || 'Открыть меню';
    return `<button class="icon-btn site-menu" id="${id}" type="button" aria-label="${aria}">☰</button>`;
  }

  function actions(themeId, printId, searchId, searchLabel) {
    const search = searchId
      ? `<button class="icon-btn" id="${searchId}" type="button" title="${searchLabel || 'Поиск (Ctrl+K)'}" aria-label="${searchLabel || 'Поиск'}">` +
        `<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"></circle><path d="M16.5 16.5 21 21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"></path></svg>` +
        `</button>`
      : '';
    const print = printId
      ? `<button class="icon-btn" id="${printId}" type="button" title="Печать" aria-label="Печать">⎙</button>`
      : '';
    return `<div class="site-actions">
      ${search}
      ${print}
      <button class="icon-btn" id="${themeId}" type="button" title="Тёмная тема" aria-label="Переключить тему">☾</button>
    </div>`;
  }

  const EDITOR_TOKEN_KEY = 'eon-recipe-editor-gh-token-v1';

  function hasEditorToken() {
    try {
      return !!(global.localStorage && global.localStorage.getItem(EDITOR_TOKEN_KEY));
    } catch (err) {
      return false;
    }
  }

  function visibleLinks(active) {
    const showEditor = active === 'editor' || hasEditorToken();
    return LINKS.filter((link) => link.id !== 'editor' || showEditor);
  }

  function navHtml(active) {
    return visibleLinks(active).map((link) => {
      const current = link.id === active;
      return `<a class="site-nav-link${current ? ' is-active' : ''}" href="${link.href}"` +
        `${current ? ' aria-current="page"' : ''}>${link.label}</a>`;
    }).join('');
  }

  class EonHeader extends HTMLElement {
    connectedCallback() {
      if (this.dataset.ready === '1') return;
      this.dataset.ready = '1';

      const active = this.getAttribute('active') || '';
      const menuId = this.getAttribute('menu-id') || '';
      const menuLabel = this.getAttribute('menu-label') || '';
      const themeId = this.getAttribute('theme-id') || 'themeBtn';
      const printId = this.getAttribute('print-id') || '';
      const searchId = this.getAttribute('search-id') || '';
      const searchLabel = this.getAttribute('search-label') || '';
      const brand = this.hasAttribute('brand');

      const brandHtml = brand
        ? `<a class="site-brand" href="index.html" aria-label="Эон Света — на главную">` +
          `<span class="site-brand-mark" aria-hidden="true">✦</span>` +
          `<span class="site-brand-text">Эон Света</span></a>`
        : '';

      this.innerHTML = `<header class="topbar site-topbar">
        ${menuButton(menuId, menuLabel)}
        ${brandHtml}
        <nav class="site-nav" aria-label="Разделы сайта">${navHtml(active)}</nav>
        ${actions(themeId, printId, searchId, searchLabel)}
      </header>`;
    }

    refreshNav() {
      const navEl = this.querySelector('.site-nav');
      if (!navEl) return;
      navEl.innerHTML = navHtml(this.getAttribute('active') || '');
    }
  }

  if (!global.customElements.get('eon-header')) {
    global.customElements.define('eon-header', EonHeader);
  }

  // Ссылка «Редактор» появляется, если в браузере сохранён токен владельца.
  function refreshAllHeaders() {
    document.querySelectorAll('eon-header').forEach((el) => {
      if (typeof el.refreshNav === 'function') el.refreshNav();
    });
  }

  document.addEventListener('eon-editor-token-change', refreshAllHeaders);
  global.addEventListener('storage', (event) => {
    if (!event || event.key === EDITOR_TOKEN_KEY) refreshAllHeaders();
  });
})(window);
