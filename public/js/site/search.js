/* Поиск по методичке. Работает по window.EON_DATA, загруженному до этого файла. */
(function (global) {
  'use strict';

  const { esc, escRe } = global.EonUtil;

  function normalize(s) {
    return s.toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim();
  }

  function buildIndex(data) {
    const idx = [];
    for (const [ci, ch] of data.chapters.entries()) {
      for (const [si, sec] of ch.sections.entries()) {
        let anchor = '';
        let buf = [];
        const flush = () => {
          const text = buf.join(' ').trim();
          if (text) idx.push({
            ci, si, anchor, ch, secTitle: sec.title,
            text, norm: normalize(text),
          });
          buf = [];
        };
        if (sec.title) {
          anchor = sec.id;
          buf.push(sec.title);
        }
        for (const b of sec.blocks) {
          if (b.kind === 'table') {
            flush();
            const text = [b.header.join(' '), ...b.rows.map(r => r.join(' '))].join(' · ');
            idx.push({ ci, si, anchor, ch, secTitle: sec.title, text, norm: normalize(text) });
          } else if (b.kind === 'ul' || b.kind === 'ol') {
            for (const item of b.items) { buf.push(item.map(r => r.text).join('')); flush(); }
          } else {
            buf.push(b.runs.map(r => r.text).join(''));
          }
        }
        flush();
      }
    }
    return idx;
  }

  const INDEX = buildIndex(global.EON_DATA);

  function search(q) {
    const nq = normalize(q);
    if (!nq) return [];
    const terms = nq.split(' ').filter(t => t.length > 1);
    const scored = [];
    for (const entry of INDEX) {
      let score = 0;
      const nt = entry.norm;
      if (nt.includes(nq)) score += 50 + Math.min(30, nq.length);
      for (const t of terms) {
        const p = nt.indexOf(t);
        if (p >= 0) score += 8 + (p === 0 ? 6 : 0);
      }
      if (!score) continue;
      if (normalize(entry.ch.title).includes(nq)) score += 80;
      if (normalize(entry.secTitle || '').includes(nq)) score += 25;
      scored.push({ entry, score, pos: Math.max(0, nt.indexOf(nq)) });
    }
    scored.sort((a, b) => b.score - a.score || a.entry.ci - b.entry.ci);
    return scored.slice(0, 60).map(s => s.entry);
  }

  function snippet(text, q) {
    const nq = normalize(q);
    const ntext = normalize(text);
    let p = ntext.indexOf(nq);
    if (p < 0) p = 0;
    // Приблизительный пересчёт в исходную строку: ищем по словам.
    const words = q.trim().split(/\s+/).filter(Boolean);
    let rawPos = -1;
    for (const w of words) {
      const i = text.toLowerCase().indexOf(w.toLowerCase());
      if (i >= 0) { rawPos = i; break; }
    }
    if (rawPos > 0) rawPos = Math.max(0, rawPos - 70);
    else rawPos = 0;
    let s = text.slice(rawPos, rawPos + 230);
    if (rawPos > 0) s = '…' + s;
    if (rawPos + 230 < text.length) s += '…';
    return highlightSnippet(s, q);
  }

  function highlightSnippet(s, q) {
    const terms = q.trim().split(/\s+/).filter(t => t.length > 1).sort((a, b) => b.length - a.length);
    let out = esc(s);
    for (const t of terms) {
      out = out.replace(new RegExp(`(${escRe(esc(t))})`, 'gi'), '<mark>$1</mark>');
    }
    return out;
  }

  global.EonSiteSearch = { normalize, buildIndex, search, snippet };
})(window);
