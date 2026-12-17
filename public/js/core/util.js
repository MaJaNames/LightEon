/* Общие помощники DOM и экранирования для страниц сайта. */
(function (global) {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
  const escRe = (value) => String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  global.EonUtil = { $, $$, esc, escRe };
})(window);
