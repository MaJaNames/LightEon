/* Интерфейс HTML-справочника: навигация, рендер главы, поиск, тема. */
(() => {
'use strict';

const DATA = window.EON_DATA;
const { $, $$, esc, escRe } = window.EonUtil;
const { search, snippet } = window.EonSiteSearch;

const state = {
  current: null,
  resultIndex: -1,
  results: [],
  query: '',
};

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
  state.current = ch;
  const el = $('#content');
  const crumbPart = DATA.parts.find(p => p.id === ch.part);
  let html = `<div class="doc-head">
    <div class="doc-kicker">${esc(crumbPart ? crumbPart.title : '')}</div>
    <h1>${esc(ch.num ? ch.num + '. ' : '')}${esc(ch.title)}</h1>
    <div class="doc-meta">Страницы PDF: ${ch.page}${ch.pageEnd && ch.pageEnd !== ch.page ? '–' + ch.pageEnd : ''} · Редакция от 5 декабря 2026</div>
  </div>`;

  for (const section of ch.sections) {
    if (section.title) html += `<h2 id="${section.id}">${esc(section.title)}</h2>`;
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
    window.scrollTo({ top: 0, behavior: 'instant' });
    $('#content').focus({ preventScroll: true });
  }
  markNav(ch.id);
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
  renderChapter(ch);
}

function closeMenu() {
  $('#sidebar').classList.remove('open');
  const scrim = $('.sidebar-scrim');
  if (scrim) scrim.remove();
}

function openMenu() {
  $('#sidebar').classList.add('open');
  const scrim = document.createElement('div');
  scrim.className = 'sidebar-scrim';
  scrim.addEventListener('click', closeMenu);
  document.body.append(scrim);
}

function renderResults(list) {
  const box = $('#results');
  state.results = list;
  state.resultIndex = list.length ? 0 : -1;
  if (!list.length) {
    box.innerHTML = `<div class="result-empty">Ничего не найдено. Попробуйте другое слово или команду.</div>`;
    return;
  }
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
  $('#searchPanel').hidden = false;
  const inp = $('#search2');
  inp.value = state.query;
  inp.focus();
  inp.select();
  if (state.query) renderResults(search(state.query));
  else $('#results').innerHTML = `<div class="result-empty">Введите слово, название предмета, эффекта или команду.</div>`;
}

function closeSearch() {
  $('#searchPanel').hidden = true;
  $('#search').blur();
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
  EonTheme.bindToggle($('#theme'), { label: true });

  buildNav();
  routeFromHash();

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

  $('#print').addEventListener('click', () => window.print());
  $('#menu').addEventListener('click', openMenu);

  const openFromInput = () => { state.query = $('#search').value; openSearch(); };
  $('#search').addEventListener('focus', openFromInput);

  $('#search2').addEventListener('input', e => {
    state.query = e.target.value;
    renderResults(search(state.query));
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
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault(); openSearch();
    }
    if (e.key === 'Escape') closeSearch();
  });
}

init();
})();
