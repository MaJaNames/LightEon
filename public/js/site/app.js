/* Интерфейс HTML-справочника: навигация, рендер главы, поиск, тема. */
(() => {
'use strict';

const DATA = window.EON_DATA;
const { $, $$, esc, escRe } = window.EonUtil;
const { search, snippet } = window.EonSiteSearch;

const SCROLL_KEY = 'eon:scroll-positions';

const state = {
  current: null,
  resultIndex: -1,
  results: [],
  query: '',
  searchChapter: '',
  scrollMap: {},
};

let tocCleanup = null;
let lastSearchFocus = null;

function loadScrollMap() {
  try {
    const raw = sessionStorage.getItem(SCROLL_KEY);
    const data = raw ? JSON.parse(raw) : {};
    return data && typeof data === 'object' ? data : {};
  } catch (err) { return {}; }
}

function saveScrollPosition(ch) {
  if (!ch) return;
  state.scrollMap[ch.id] = Math.max(0, window.scrollY || 0);
  try { sessionStorage.setItem(SCROLL_KEY, JSON.stringify(state.scrollMap)); } catch (err) { /* ignore */ }
}

function inlineRuns(runs) {
  return runs.map(r => {
    if (r.style === 'mono') return `<code>${esc(r.text.trim())}</code>`;
    if (r.style === 'bold') return `<strong>${esc(r.text)}</strong>`;
    return esc(r.text);
  }).join('').replace(/  +/g, ' ');
}

function renderBlock(b) {
  if (b.kind === 'p') return `<p>${inlineRuns(b.runs)}</p>`;
  if (b.kind === 'formula') {
    const t = inlineRuns(b.runs);
    return `<div class="formula"><span class="label">Формула.</span> ${t}</div>`;
  }
  if (b.kind === 'code') return `<pre><code>${esc(b.runs.map(r => r.text).join(''))}</code></pre>`;
  if (b.kind === 'ul') return `<ul>${b.items.map(i => `<li>${inlineRuns(i)}</li>`).join('')}</ul>`;
  if (b.kind === 'ol') return `<ol>${b.items.map(i => `<li>${inlineRuns(i)}</li>`).join('')}</ol>`;
  if (b.kind === 'table') {
    const head = b.header.map(c => `<th>${cellHtml(c)}</th>`).join('');
    const rows = b.rows.map(r => `<tr>${r.map(c => `<td>${cellHtml(c)}</td>`).join('')}</tr>`).join('');
    return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  return '';
}

function cellHtml(c) {
  if (!c) return '';
  if (/^\/[^\s]+$/.test(c)) return `<code>${esc(c)}</code>`;
  return esc(c).replace(/&lt;br&gt;/g, '<br>');
}

function chapterId(ch) { return ch.id; }

function docUrl(ch) {
  return '#' + chapterId(ch);
}

function sectionUrl(ch, anchor) {
  return '#' + chapterId(ch) + (anchor ? '/' + anchor : '');
}

function findChapter(id) {
  return DATA.chapters.find(c => c.id === id) || null;
}

function renderChapter(ch, opts = {}) {
  if (state.current && state.current !== ch) saveScrollPosition(state.current);
  if (tocCleanup) { tocCleanup(); tocCleanup = null; }
  state.current = ch;
  const el = $('#content');
  const crumbPart = DATA.parts.find(p => p.id === ch.part);
  const tocSections = ch.sections.filter(s => s.title && s.id);
  const tocHtml = tocSections.length > 1
    ? `<nav class="chapter-toc" aria-label="Содержание главы">
        <span class="chapter-toc-label">В главе</span>
        <div class="chapter-toc-links">${tocSections.map(s => `<a href="${sectionUrl(ch, s.id)}">${esc(s.title)}</a>`).join('')}</div>
      </nav>`
    : '';
  let html = `<div class="doc-head">
    <div class="doc-kicker">${esc(crumbPart ? crumbPart.title : '')}</div>
    <h1>${esc(ch.num ? ch.num + '. ' : '')}${esc(ch.title)}</h1>
    <div class="doc-meta">Страницы PDF: ${ch.page}${ch.pageEnd && ch.pageEnd !== ch.page ? '–' + ch.pageEnd : ''} · Редакция от 22 декабря 2026 <button class="link-copy-btn" type="button" data-copy-chapter="${esc(ch.id)}" title="Скопировать ссылку на эту главу">🔗 Ссылка на главу</button></div>
  </div>${tocHtml}`;

  for (const section of ch.sections) {
    if (section.title) {
      const anchorBtn = section.id
        ? `<button class="section-link" type="button" data-copy-chapter="${esc(ch.id)}" data-copy-anchor="${esc(section.id)}" title="Скопировать ссылку на раздел" aria-label="Скопировать ссылку на раздел «${esc(section.title)}»">#</button>`
        : '';
      html += `<h2 id="${section.id}">${esc(section.title)}${anchorBtn}</h2>`;
    }
    for (const b of section.blocks) html += renderBlock(b);
  }
  el.innerHTML = html;

  const i = DATA.chapters.indexOf(ch);
  const prev = DATA.chapters[i - 1];
  const next = DATA.chapters[i + 1];
  $('#prev').innerHTML = prev ? `<small>← Назад</small>${esc(prev.num ? prev.num + '. ' : '')}${esc(prev.title)}` : '';
  $('#next').innerHTML = next ? `<small>Вперёд →</small>${esc(next.num ? next.num + '. ' : '')}${esc(next.title)}` : '';
  $('#crumbs').innerHTML = `<b>${esc(crumbPart ? crumbPart.title : '')}</b> &nbsp;→&nbsp; ${esc(ch.num ? ch.num + '. ' : '')}${esc(ch.title)}`;

  localStorage.setItem('eon:last', ch.id);
  document.title = `${ch.num ? ch.num + '. ' : ''}${ch.title} — Эон Света`;
  if (!opts.keepScroll) {
    const restore = opts.restoreScroll ? Number(state.scrollMap[ch.id] || 0) : 0;
    window.scrollTo({ top: restore, behavior: 'auto' });
    if (!restore) $('#content').focus({ preventScroll: true });
  }
  markNav(ch.id);
  setupTocSpy();
  closeMenu();

  if (opts.highlight) {
    requestAnimationFrame(() => highlightText(el, opts.highlight, !opts.anchor));
  }
  if (opts.anchor) {
    requestAnimationFrame(() => {
      const target = document.getElementById(opts.anchor);
      if (target) target.scrollIntoView({ block: 'start', behavior: 'auto' });
    });
  }
}

function setupTocSpy() {
  const toc = $('.chapter-toc');
  if (!toc) return;
  const links = $$('.chapter-toc-links a', toc);
  const sections = links.map((link) => {
    const href = link.getAttribute('href') || '';
    const id = href.split('/').pop();
    return { link, el: id ? document.getElementById(id) : null };
  }).filter((item) => item.el);
  if (!sections.length) return;

  let ticking = false;
  const update = () => {
    ticking = false;
    const offset = 150;
    let active = sections[0];
    for (const item of sections) {
      if (item.el.getBoundingClientRect().top <= offset) active = item;
      else break;
    }
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
      active = sections[sections.length - 1];
    }
    sections.forEach((item) => item.link.classList.toggle('is-active', item === active));
  };
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(update);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  update();
  tocCleanup = () => window.removeEventListener('scroll', onScroll);
}

function highlightText(root, query, scroll = true) {
  const q = query.trim();
  if (!q) return;
  const rx = new RegExp(escRe(q), 'gi');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let n;
  while ((n = walker.nextNode())) {
    if (n.parentElement.closest('script,style')) continue;
    if (rx.test(n.nodeValue)) {
      rx.lastIndex = 0;
      nodes.push(n);
    }
    rx.lastIndex = 0;
  }
  for (const node of nodes.slice(0, 200)) {
    const frag = document.createDocumentFragment();
    let last = 0;
    const text = node.nodeValue;
    text.replace(rx, (m, off) => {
      frag.append(text.slice(last, off));
      const mark = document.createElement('mark');
      mark.textContent = m;
      frag.append(mark);
      last = off + m.length;
      return m;
    });
    frag.append(text.slice(last));
    node.replaceWith(frag);
  }
  const first = root.querySelector('mark');
  if (scroll && first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function markNav(id) {
  $$('.nav-link').forEach(a => a.classList.toggle('active', a.dataset.id === id));
  const active = $('.nav-link.active');
  if (active) active.scrollIntoView({ block: 'nearest' });
}

function buildNav() {
  const nav = $('#nav');
  let html = '';
  for (const part of DATA.parts) {
    html += `<div class="nav-part">${esc(part.title)}</div>`;
    for (const ch of DATA.chapters.filter(c => c.part === part.id)) {
      html += `<a class="nav-link" href="${docUrl(ch)}" data-id="${ch.id}">
        <span class="n">${esc(ch.num || '·')}</span><span>${esc(ch.title)}</span>
      </a>`;
    }
  }
  nav.innerHTML = html;
}

function parseHash() {
  const m = location.hash.match(/^#([a-z0-9]+)(?:\/([a-z0-9-]+))?/);
  return m ? { id: m[1], anchor: m[2] || '' } : null;
}

function navigate(id, opts = {}) {
  const ch = findChapter(id);
  if (!ch) return;
  if (state.current !== ch) {
    history.pushState({ id }, '', docUrl(ch));
  }
  renderChapter(ch, opts);
}

function routeFromHash() {
  const h = parseHash();
  if (h) {
    const ch = findChapter(h.id);
    if (ch) {
      state.current = ch;
      renderChapter(ch, { anchor: h.anchor });
      return;
    }
  }
  const last = localStorage.getItem('eon:last');
  const ch = findChapter(last) || DATA.chapters[0];
  state.current = ch;
  renderChapter(ch, { restoreScroll: true });
}

function closeMenu() {
  const sidebar = $('#sidebar');
  if (sidebar) sidebar.classList.remove('open');
  const scrim = $('#scrim');
  if (scrim) scrim.classList.remove('show');
}

function openMenu() {
  const sidebar = $('#sidebar');
  if (sidebar) sidebar.classList.add('open');
  const scrim = $('#scrim');
  if (scrim) scrim.classList.add('show');
}

function filteredSearch(query) {
  const list = search(query);
  if (!state.searchChapter) return list;
  return list.filter(e => e.ch.id === state.searchChapter);
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  }
  fallbackCopy(text);
  return Promise.resolve();
}

function fallbackCopy(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  try { document.execCommand('copy'); } catch (err) { /* ignore */ }
  area.remove();
}

function flashCopied(btn, label) {
  const original = btn.dataset.copyLabel || btn.textContent;
  btn.dataset.copyLabel = original;
  btn.textContent = label || 'Скопировано';
  btn.classList.add('copied');
  clearTimeout(btn._copyTimer);
  btn._copyTimer = setTimeout(() => {
    btn.textContent = original;
    btn.classList.remove('copied');
  }, 1600);
}

function setSearchCount(text) {
  const el = $('#searchCount');
  if (el) el.textContent = text || '';
}

function showSearchPrompt() {
  $('#results').innerHTML = `<div class="result-empty">Введите слово, название предмета, эффекта или команду.</div>`;
  setSearchCount('');
}

function renderResults(list) {
  const box = $('#results');
  state.results = list;
  state.resultIndex = list.length ? 0 : -1;
  if (!list.length) {
    setSearchCount('Ничего не найдено');
    box.innerHTML = state.searchChapter
      ? `<div class="result-empty">В выбранной главе ничего не найдено. Выберите «Все главы» или измените запрос.</div>`
      : `<div class="result-empty">Ничего не найдено. Попробуйте другое слово или команду.</div>`;
    return;
  }
  setSearchCount(`Показано: ${list.length}`);
  box.innerHTML = list.map((e, i) => `
    <button class="result ${i === 0 ? 'sel' : ''}" type="button" data-i="${i}">
      <div class="r-title">${esc(e.ch.num ? e.ch.num + '. ' : '')}${esc(e.ch.title)}${e.secTitle ? ' · ' + esc(e.secTitle) : ''}</div>
      <div class="r-path">${esc(DATA.parts.find(p => p.id === e.ch.part)?.title || '')}</div>
      <div class="r-snippet">${snippet(e.text, state.query)}</div>
    </button>`).join('');
  $$('.result', box).forEach(btn => {
    btn.addEventListener('click', () => openResult(Number(btn.dataset.i)));
  });
}

function openResult(i) {
  const e = state.results[i];
  if (!e) return;
  closeSearch();
  state.current = null;
  history.pushState(
    { id: e.ch.id, anchor: e.anchor },
    '',
    sectionUrl(e.ch, e.anchor)
  );
  renderChapter(e.ch, { highlight: state.query, anchor: e.anchor });
}

function openSearch() {
  const panel = $('#searchPanel');
  if (!panel || !panel.hidden) return;
  lastSearchFocus = document.activeElement;
  panel.hidden = false;
  const inp = $('#search2');
  const chapterSelect = $('#searchChapter');
  if (chapterSelect) chapterSelect.value = state.searchChapter;
  inp.value = state.query;
  inp.focus();
  inp.select();
  if (state.query) renderResults(filteredSearch(state.query));
  else showSearchPrompt();
}

function closeSearch() {
  const panel = $('#searchPanel');
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  const sidebarInput = $('#search');
  if (sidebarInput) sidebarInput.value = state.query;
  if (lastSearchFocus && lastSearchFocus !== sidebarInput && document.contains(lastSearchFocus)) {
    lastSearchFocus.focus();
  } else if (sidebarInput) {
    sidebarInput.blur();
  }
  lastSearchFocus = null;
}

function moveSelection(delta) {
  if (!state.results.length) return;
  state.resultIndex = (state.resultIndex + delta + state.results.length) % state.results.length;
  $$('.result').forEach((el, i) => el.classList.toggle('sel', i === state.resultIndex));
  const sel = $$('.result')[state.resultIndex];
  if (sel) sel.scrollIntoView({ block: 'nearest' });
}

/* Init */
function init() {
  EonTheme.bindToggle($('#theme'));
  state.scrollMap = loadScrollMap();

  buildNav();
  routeFromHash();
  if (window.EonUI && window.EonUI.bindBackToTop) {
    window.EonUI.bindBackToTop({ threshold: 700, label: 'Наверх' });
  }
  window.addEventListener('beforeunload', () => saveScrollPosition(state.current));

  window.addEventListener('hashchange', () => {
    const h = parseHash();
    if (!h) return;
    const ch = findChapter(h.id);
    if (!ch) return;
    if (ch !== state.current) {
      renderChapter(ch, { anchor: h.anchor });
    } else if (h.anchor) {
      const target = document.getElementById(h.anchor);
      if (target) target.scrollIntoView({ block: 'start', behavior: 'auto' });
    }
  });

  $('#nav').addEventListener('click', e => {
    const a = e.target.closest('.nav-link');
    if (!a) return;
    e.preventDefault();
    navigate(a.dataset.id);
  });

  $('#prev').addEventListener('click', () => {
    const i = DATA.chapters.indexOf(state.current);
    if (i > 0) navigate(DATA.chapters[i - 1].id);
  });
  $('#next').addEventListener('click', () => {
    const i = DATA.chapters.indexOf(state.current);
    if (i >= 0 && i < DATA.chapters.length - 1) navigate(DATA.chapters[i + 1].id);
  });

  const printBtn = $('#print');
  if (printBtn) printBtn.addEventListener('click', () => window.print());
  const menuBtn = $('#menu');
  if (menuBtn) menuBtn.addEventListener('click', openMenu);
  const scrim = $('#scrim');
  if (scrim) scrim.addEventListener('click', closeMenu);
  const headerSearch = $('#headerSearch');
  if (headerSearch) headerSearch.addEventListener('click', openSearch);

  const sidebarSearch = $('#search');
  const openFromInput = () => {
    state.query = sidebarSearch ? sidebarSearch.value : state.query;
    openSearch();
  };
  if (sidebarSearch) {
    sidebarSearch.addEventListener('focus', openFromInput);
    sidebarSearch.addEventListener('input', () => { state.query = sidebarSearch.value; });
  }

  const chapterSelect = $('#searchChapter');
  if (chapterSelect) {
    chapterSelect.innerHTML = '<option value="">Все главы</option>' + DATA.chapters.map(ch => {
      const label = `${ch.num ? ch.num + '. ' : ''}${ch.title}`;
      return `<option value="${esc(ch.id)}">${esc(label)}</option>`;
    }).join('');
    chapterSelect.addEventListener('change', e => {
      state.searchChapter = e.target.value;
      if (state.query.trim()) renderResults(filteredSearch(state.query));
      else showSearchPrompt();
    });
  }

  $('#content').addEventListener('click', e => {
    const btn = e.target.closest('[data-copy-anchor], [data-copy-chapter]');
    if (!btn) return;
    e.preventDefault();
    const ch = findChapter(btn.dataset.copyChapter || (state.current && state.current.id));
    const anchor = btn.dataset.copyAnchor || '';
    const hash = ch ? sectionUrl(ch, anchor) : '#' + (btn.dataset.copyChapter || '');
    const url = `${location.href.split('#')[0]}${hash}`;
    copyText(url).then(() => flashCopied(btn, btn.classList.contains('section-link') ? '✓' : 'Скопировано'));
  });

  $('#search2').addEventListener('input', e => {
    state.query = e.target.value;
    if (sidebarSearch && sidebarSearch.value !== state.query) sidebarSearch.value = state.query;
    renderResults(filteredSearch(state.query));
  });
  $('#search2').addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveSelection(1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); moveSelection(-1); }
    if (e.key === 'Enter') { e.preventDefault(); openResult(state.resultIndex); }
    if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
  });
  $('#searchClose').addEventListener('click', closeSearch);
  $('#searchPanel').addEventListener('click', e => {
    if (e.target.id === 'searchPanel') closeSearch();
  });

  document.addEventListener('keydown', e => {
    const editable = e.target && (
      e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' ||
      e.target.tagName === 'SELECT' || e.target.isContentEditable
    );
    const isCtrlK = (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'k';
    const isSlash = e.key === '/' && !editable && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (isCtrlK || isSlash) {
      e.preventDefault();
      if (!$('#searchPanel').hidden) $('#search2').focus();
      else openSearch();
      return;
    }
    if (e.key === 'Escape') {
      if (!$('#searchPanel').hidden) closeSearch();
      else {
        const sidebar = $('#sidebar');
        if (sidebar && sidebar.classList.contains('open')) closeMenu();
      }
    }
  });
}

init();
})();
