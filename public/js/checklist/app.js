/* Интерфейс чек-листа рецептов: список, карточка, сводка, инвентарь, модальные окна. */
(() => {
'use strict';

const CK = window.EonChecklist;
const { $, $$, esc } = window.EonUtil;
const {
  STORAGE_KEY, EDITED_TITLE, DEMO_TEXT, CATS, RARITY, ICONS, ICON_DEFAULT,
  fmt, clamp, pct, uid, plural, CAT_ALIASES, normalizeCat, catInfo, catIcon,
  itemRarity, rarityLabel, rarityBadgeHTML,
  splitName, MAX_RESOURCE, resourceKey, itemKey, etherKey,
  CRAFT_BONUS_MIN, CRAFT_BONUS_MAX, normalizeQty, normalizeBonus,
  craftMultiplier, effectiveNeed, formatBonus, formatFactor, baseUnits,
  craftCalcHTML, craftMetaText,
  state, invAmount, setInvAmount, buildInventory, syncRecipeFromInventory,
  syncAllFromInventory, blankState, normalizeRecipe, loadState, saveState,
  toggleFilterList, normalizeSettings, recipeTitleKey, findRecipeMatch, todayDeleted,
  stats, mergeParsed, normalizeIncoming, mergeImported, parseRecipes, recipeToText,
  catalogState, loadCatalog, catalogToIncoming
} = CK;

const detail = $('#detail');
const listEl = $('#recipeList');
const searchInput = $('#search');
const sidebar = $('#sidebar');
const scrim = $('#scrim');
const modal = $('#modal');
const toastEl = $('#toast');

let toastTimer = null;
let dragRecipeId = null;
let dropTarget = null;
let selectMode = false;
const selectedIds = new Set();
let invLocOpen = false;
let catalogTagsOpen = false;
let catalogComposing = false;
let catalogLimit = 60;
let catalogObserver = null;
const CATALOG_PAGE = 60;
const EDITOR_QUEUE_KEY = 'eon-recipe-editor-queue-v1';
const EDITOR_TOKEN_KEY = 'eon-recipe-editor-gh-token-v1';
const GH_OWNER = 'MaJaNames';
const GH_REPO = 'LightEon';
let optionsToken = '';
let optionsRemember = false;
let optionsTokenLoaded = false;
let optionsTokenVisible = false;
let optionsBusy = false;
let optionsStatus = { kind: '', text: '' };
let mapComposing = false;
let mapZoom = 1;
let mapPinch = null;
let mapLongPress = null;
let suppressMapClickUntil = 0;
let mapCancelGuardUntil = 0;
let mapLastTouchAt = 0;
let planState = null;
let quickSearchState = null;
let lastMainView = 'recipes';
const BACKUP_STALE_MS = 7 * 24 * 60 * 60 * 1000;
const QUICK_SECTIONS = [
  { view: 'recipes', title: 'Рецепты', hint: 'Текущий рецепт и список чек-листа', icon: '📋' },
  { view: 'catalog', title: 'Каталог рецептов', hint: 'Найти и добавить рецепты из каталога', icon: '📚' },
  { view: 'summary', title: 'Сводка ресурсов', hint: 'Сколько ресурсов нужно всего и план сбора', icon: '📦' },
  { view: 'inventory', title: 'Инвентарь', hint: 'Запас ресурсов и места добычи', icon: '🎒' },
  { view: 'map', title: 'Карта мира', hint: 'Локации и ресурсы на карте', icon: '🗺' },
  { view: 'options', title: 'Опции', hint: 'Настройки, горячие клавиши и доступ владельца', icon: '⚙️' }
];
const MAP_LONG_PRESS_MS = 550;
const MAP_LONG_PRESS_MOVE = 12;
const VIEW_KEYS = ['recipes', 'catalog', 'summary', 'inventory', 'map'];
const MAP_ZOOM_MIN = 1;
const MAP_ZOOM_MAX = 3.2;
const MAP_ZOOM_STEP = 1.5;
const MAP_ZOOM_LOW = 1.35;

function hideToast() {
  clearTimeout(toastTimer);
  toastEl.classList.remove('show');
}

function toast(message, action) {
  const actions = (Array.isArray(action) ? action : (action ? [action] : []))
    .filter((item) => item && typeof item.onClick === 'function');
  toastEl.textContent = message;
  actions.forEach((item) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-action';
    button.textContent = item.label || 'Ок';
    button.addEventListener('click', () => {
      hideToast();
      item.onClick();
    });
    toastEl.appendChild(button);
  });
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, actions.length ? 8000 : 2300);
}

// Снимок изменяемых срезов состояния — для отмены и повтора действий.
function captureUndo(keys) {
  const data = {};
  keys.forEach((key) => {
    const value = state[key];
    data[key] = value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  });
  return { keys: keys.slice(), data };
}

const UNDO_LIMIT = 30;
const undoStack = [];
const redoStack = [];

function keysSignature(keys) {
  return keys.slice().sort().join('|');
}

function updateUndoButtons() {
  const undoBtn = $('#undoBtn');
  const redoBtn = $('#redoBtn');
  if (undoBtn) {
    const top = undoStack[undoStack.length - 1];
    undoBtn.disabled = !top;
    undoBtn.title = top && top.label
      ? `Отменить: ${top.label} (Ctrl+Z)`
      : 'Отменить последнее действие (Ctrl+Z)';
  }
  if (redoBtn) {
    const top = redoStack[redoStack.length - 1];
    redoBtn.disabled = !top;
    redoBtn.title = top && top.label
      ? `Повторить: ${top.label} (Ctrl+Shift+Z)`
      : 'Повторить отменённое действие (Ctrl+Shift+Z)';
  }
}

// Кладёт снимок в стек отмены. Быстрые однотипные изменения (например, ввод
// количества в одном поле) склеиваются в один шаг, чтобы Ctrl+Z не отменял
// изменение по одному символу.
function recordUndo(entry, options) {
  if (!entry) return null;
  if (entry.recorded) return entry;
  const opts = options || {};
  const now = Date.now();
  const top = undoStack[undoStack.length - 1];
  if (opts.coalesceKey && top && top.coalesceKey === opts.coalesceKey &&
      keysSignature(top.keys) === keysSignature(entry.keys) &&
      now - (top.at || 0) <= (opts.windowMs || 1200)) {
    top.at = now;
    if (opts.label) top.label = opts.label;
    entry.recorded = true;
    updateUndoButtons();
    return top;
  }
  entry.at = now;
  entry.coalesceKey = opts.coalesceKey || '';
  entry.label = opts.label || entry.label || '';
  entry.recorded = true;
  undoStack.push(entry);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack.length = 0;
  updateUndoButtons();
  return entry;
}

function applySnapshot(entry) {
  entry.keys.forEach((key) => {
    const value = entry.data[key];
    state[key] = value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  });
  if (entry.keys.includes('recipes')) ensureSelection();
  saveState();
  renderAll();
}

function clearHistory() {
  undoStack.length = 0;
  redoStack.length = 0;
  updateUndoButtons();
}

function undoEntry(entry) {
  if (!entry) return;
  const idx = undoStack.indexOf(entry);
  if (idx >= 0) undoStack.splice(idx);
  const redoEntry = captureUndo(entry.keys);
  redoEntry.label = entry.label || '';
  applySnapshot(entry);
  redoStack.push(redoEntry);
  if (redoStack.length > UNDO_LIMIT) redoStack.shift();
  if (undoStack.length) undoStack[undoStack.length - 1].at = 0;
  updateUndoButtons();
  toast(entry.label ? `Отменено: ${entry.label}` : 'Действие отменено', {
    label: 'Повторить',
    onClick: redoLast
  });
}

function undoLast() {
  const entry = undoStack.pop();
  if (!entry) {
    toast('Нет действий для отмены');
    return;
  }
  const redoEntry = captureUndo(entry.keys);
  redoEntry.label = entry.label || '';
  applySnapshot(entry);
  redoStack.push(redoEntry);
  if (redoStack.length > UNDO_LIMIT) redoStack.shift();
  if (undoStack.length) undoStack[undoStack.length - 1].at = 0;
  updateUndoButtons();
  toast(entry.label ? `Отменено: ${entry.label}` : 'Действие отменено', {
    label: 'Повторить',
    onClick: redoLast
  });
}

function redoLast() {
  const entry = redoStack.pop();
  if (!entry) {
    toast('Нечего повторять');
    return;
  }
  const undoEntryNext = captureUndo(entry.keys);
  undoEntryNext.label = entry.label || '';
  applySnapshot(entry);
  undoStack.push(undoEntryNext);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  updateUndoButtons();
  toast(entry.label ? `Повторено: ${entry.label}` : 'Действие повторено', {
    label: 'Отменить',
    onClick: undoLast
  });
}

function showUndoToast(message, entry) {
  if (!entry) {
    toast(message);
    return;
  }
  recordUndo(entry, { label: message });
  toast(message, { label: 'Отменить', onClick: () => undoEntry(entry) });
}

function resourceTagHTML(entry, extraClass) {
  const tag = CK.resourceTagInfo ? CK.resourceTagInfo(entry) : null;
  if (!tag) return '';
  const cls = `res-tag${extraClass ? ` ${extraClass}` : ''}`;
  return `<span class="${cls}" style="--tag:${esc(tag.color)}" title="${esc(tag.title)}">${esc(tag.label)}</span>`;
}

function selectedRecipe() {
  return state.recipes.find((recipe) => recipe.id === state.selectedId) || null;
}

function searchTerms(query) {
  return String(query || '').toLowerCase().replace(/ё/g, 'е').split(/\s+/).filter(Boolean);
}

function textMatchesTerms(text, terms) {
  if (!terms.length) return true;
  const haystack = String(text == null ? '' : text).toLowerCase().replace(/ё/g, 'е');
  return terms.every((term) => haystack.includes(term));
}

function highlightText(text, query) {
  const terms = searchTerms(query);
  if (!terms.length) return esc(text);
  const pattern = terms
    .slice()
    .sort((a, b) => b.length - a.length)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[её]/g, '[её]'))
    .join('|');
  if (!pattern) return esc(text);
  let re;
  try {
    re = new RegExp(`(${pattern})`, 'gi');
  } catch (err) {
    return esc(text);
  }
  return String(text == null ? '' : text).split(re).map((part, index) => (
    index % 2 ? `<mark>${esc(part)}</mark>` : esc(part)
  )).join('');
}

function matchesQuery(recipe, query) {
  const terms = searchTerms(query);
  if (!terms.length) return true;
  const haystack = [
    'рецепт', recipe.num, recipe.title, recipe.originalTitle || '', recipe.type, recipe.rarity,
    ...recipe.items.map((item) => item.name),
    ...recipe.items.map((item) => catInfo(item.cat).label),
    ...recipe.items.map((item) => rarityLabel(itemRarity(item)))
  ].join(' ');
  return textMatchesTerms(haystack, terms);
}

function visibleRecipes() {
  let list = state.recipes.slice();
  if (state.filter === 'active') list = list.filter((recipe) => !stats(recipe).ready);
  if (state.filter === 'done') list = list.filter((recipe) => stats(recipe).ready);
  const query = state.query.trim().toLowerCase();
  if (query) list = list.filter((recipe) => matchesQuery(recipe, query));
  return list;
}

function checkedRecipes() {
  return state.recipes.filter((recipe) => selectedIds.has(recipe.id));
}

function reorderRecipe(dragId, targetId, placeAfter) {
  if (!dragId || !targetId || dragId === targetId) return false;
  const from = state.recipes.findIndex((recipe) => recipe.id === dragId);
  if (from < 0) return false;
  const recipe = state.recipes[from];
  const targetBefore = state.recipes.findIndex((item) => item.id === targetId);
  if (targetBefore < 0) return false;
  state.recipes.splice(from, 1);
  const targetIndex = state.recipes.findIndex((item) => item.id === targetId);
  state.recipes.splice(placeAfter ? targetIndex + 1 : targetIndex, 0, recipe);
  saveState();
  renderList();
  return true;
}

function moveRecipeByOne(id, direction) {
  if (direction !== -1 && direction !== 1) return false;
  const list = visibleRecipes();
  const index = list.findIndex((recipe) => recipe.id === id);
  if (index < 0) return false;
  const neighbor = list[index + direction];
  if (!neighbor) return false;
  return reorderRecipe(id, neighbor.id, direction > 0);
}

function ensureSelection() {
  if (state.selectedId && state.recipes.some((recipe) => recipe.id === state.selectedId)) return;
  const list = visibleRecipes();
  state.selectedId = (list[0] || state.recipes[0] || {}).id || null;
}

function selectFirstVisible() {
  const list = visibleRecipes();
  if (list.length && !list.some((recipe) => recipe.id === state.selectedId)) {
    state.selectedId = list[0].id;
    if (state.view === 'recipes') {
      try { history.replaceState(null, '', recipeHash(list[0])); } catch (err) { /* ignore */ }
    }
    return true;
  }
  return false;
}

function recipeHash(recipe) {
  const duplicate = state.recipes.some((item) => item.id !== recipe.id && item.num === recipe.num);
  return duplicate ? `#${recipe.num}~${recipe.id}` : `#${recipe.num}`;
}

function renderList() {
  const all = state.recipes.length;
  const counted = countedRecipes();
  const done = counted.filter((recipe) => stats(recipe).ready).length;
  const deletedCountEl = $('#deletedCount');
  if (deletedCountEl) deletedCountEl.textContent = todayDeleted().length;
  listEl.classList.toggle('selecting', selectMode);
  listEl.classList.toggle('compact', !!(state.settings && state.settings.compactList));
  const existingIds = new Set(state.recipes.map((recipe) => recipe.id));
  selectedIds.forEach((id) => {
    if (!existingIds.has(id)) selectedIds.delete(id);
  });
  const list = visibleRecipes();
  const selectToggle = $('#selectToggle');
  if (selectToggle) {
    selectToggle.classList.toggle('on', selectMode);
    selectToggle.setAttribute('aria-pressed', String(selectMode));
    const mark = $('.select-toggle-mark', selectToggle);
    if (mark) mark.textContent = selectMode ? '✓' : '';
  }
  const selectBulk = $('#selectBulk');
  if (selectBulk) selectBulk.hidden = !selectMode;
  const checked = checkedRecipes();
  const selectCount = $('#selectCount');
  if (selectCount) selectCount.textContent = `Выбрано: ${fmt(checked.length)}`;
  const allVisibleSelected = list.length > 0 && list.every((recipe) => selectedIds.has(recipe.id));
  const selectAllBtn = $('#selectAllVisible');
  if (selectAllBtn) {
    selectAllBtn.disabled = !list.length;
    selectAllBtn.textContent = allVisibleSelected ? 'Снять видимые' : 'Все видимые';
  }
  const selectClearBtn = $('#selectClear');
  if (selectClearBtn) selectClearBtn.disabled = !checked.length;
  const selSummaryBtn = $('#selSummary');
  if (selSummaryBtn) {
    selSummaryBtn.disabled = !checked.length;
    selSummaryBtn.textContent = checked.length && checked.every((recipe) => recipe.inSummary) ? '☆ Из сводки' : '★ В сводку';
  }
  const selCopyBtn = $('#selCopy');
  if (selCopyBtn) selCopyBtn.disabled = !checked.length;
  const selDeleteBtn = $('#selDelete');
  if (selDeleteBtn) selDeleteBtn.disabled = !checked.length;
  $('#fAllCount').textContent = all;
  $('#fActiveCount').textContent = counted.length - done;
  $('#fDoneCount').textContent = done;
  $('#listSummary').textContent = all ? `${done} готово из ${counted.length}${all > counted.length ? ` · ${all - counted.length} исключено` : ''}` : 'пока пусто';
  $$('.chip-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.filter === state.filter));

  const scrollTop = listEl.scrollTop;
  if (!all) {
    listEl.innerHTML = '<div class="list-empty">Добавьте первый рецепт — и он появится здесь.</div>';
    return;
  }
  if (!list.length) {
    listEl.innerHTML = '<div class="list-empty">Ничего не найдено.<br>Измените запрос или фильтр.</div>';
    return;
  }

  listEl.innerHTML = list.map((recipe, index) => {
    const s = stats(recipe);
    const meta = recipe.type
      ? `<span class="ri-type">${esc(recipe.type)}</span>`
      : '<span class="ri-type">рецепт</span>';
    const sumMark = recipe.inSummary
      ? '<span class="ri-sum" title="Добавлен в сводку ресурсов">★</span>'
      : '';
    const craftParts = [];
    if (recipe.qty !== 1) craftParts.push(`×${fmt(recipe.qty)}`);
    if (recipe.bonus !== 0) craftParts.push(formatBonus(recipe.bonus));
    const craftMark = craftParts.length
      ? `<span class="ri-craft" title="Количество и бонус создания">${esc(craftParts.join(' '))}</span>`
      : '';
    const excludedMark = recipe.excluded
      ? '<span class="ri-excluded" title="Исключён из расчётов">⦸</span>'
      : '';
    const originalNote = recipe.originalTitle && recipe.title === EDITED_TITLE
      ? `<span class="ri-orig" title="Исходное название рецепта">${highlightText(recipe.originalTitle, state.query)}</span>`
      : '';
    const active = state.view === 'recipes' && recipe.id === state.selectedId;
    const picked = selectMode && selectedIds.has(recipe.id);
    const locked = selectMode;
    const rowTitle = selectMode ? ' title="Нажмите, чтобы выбрать или снять выбор"' : '';
    const lead = selectMode
      ? '<span class="ri-pick" aria-hidden="true">✓</span>'
      : '<span class="ri-drag" aria-hidden="true" title="Перетащить">⋮⋮</span>';
    const canUp = index > 0;
    const canDown = index < list.length - 1;
    return `<div class="ri-wrap"${locked ? '' : ' draggable="true"'} data-order-id="${esc(recipe.id)}">
      <button class="ri${active ? ' active' : ''}${picked ? ' selected' : ''}${s.ready ? ' ready' : ''}${recipe.excluded ? ' excluded' : ''}" type="button" data-id="${esc(recipe.id)}"${rowTitle}>
        ${lead}
        <span class="ri-main">
          <span class="ri-title">${excludedMark}${sumMark}${highlightText(recipe.title, state.query)}${originalNote}</span>
          <span class="ri-meta">${meta}${craftMark}<span>${s.ready ? '· ✓ готов' : `· ${fmt(s.got)} / ${fmt(s.total)}`}</span></span>
          <span class="ri-bar"><i style="width:${s.pct}%"></i></span>
        </span>
        <span class="ri-pct">${s.pct}%</span>
      </button>
      <div class="ri-tools">
        <button class="ri-tool" type="button" data-move-id="${esc(recipe.id)}" data-dir="-1" title="Переместить выше" aria-label="Переместить рецепт «${esc(recipe.title)}» выше"${canUp ? '' : ' disabled'}>↑</button>
        <button class="ri-tool" type="button" data-move-id="${esc(recipe.id)}" data-dir="1" title="Переместить ниже" aria-label="Переместить рецепт «${esc(recipe.title)}» ниже"${canDown ? '' : ' disabled'}>↓</button>
      </div>
    </div>`;
  }).join('');
  listEl.scrollTop = scrollTop;
}

function rowHTML(kind, idx, item, need, have) {
  const cat = CATS[item.cat] ? item.cat : 'Other';
  const info = catInfo(cat);
  const parts = splitName(item.name);
  const rarity = itemRarity(item);
  const done = need > 0 && have >= need;
  const baseTitle = need !== item.need ? ` title="Базово: ${fmt(item.need)}"` : '';
  return `<div class="row${done ? ' done' : ''}" data-kind="${kind}" data-idx="${idx}" data-key="${esc(itemKey(item))}">
    <span class="cat-icon" style="--cat:${info.color}" title="${esc(info.label)}">${catIcon(cat)}</span>
    <div class="row-main" data-act="where">
      <div class="row-name">${esc(parts.base)}${parts.note ? `<span class="soft">${esc(parts.note)}</span>` : ''}${rarity ? rarityBadgeHTML(rarity) : ''}</div>
      <div class="row-sub"><span>${esc(info.label)}</span><span>${fmt(have)} / ${fmt(need)}</span></div>
      <div class="row-bar"><i style="width:${pct(have, need)}%"></i></div>
    </div>
    <div class="counter">
      <button class="mini" type="button" data-act="dec" title="Минус один (Shift — минус 10)" aria-label="Уменьшить">−</button>
      <input class="got" type="number" inputmode="numeric" min="0" max="${MAX_RESOURCE}" value="${have}" aria-label="В инвентаре: ${esc(parts.base)}">
      <span class="need"${baseTitle}>/ ${fmt(need)}</span>
      <button class="mini" type="button" data-act="inc" title="Плюс один (Shift — плюс 10)" aria-label="Увеличить">+</button>
      <button class="mini all${done ? ' on' : ''}" type="button" data-act="allrow" title="Отметить всё или снять отметку" aria-label="Отметить всё">✓</button>
    </div>
  </div>`;
}

function openWhereToGet(key) {
  let entry = null;
  if (key && CK.ATLAS) {
    entry = CK.ATLAS.find((item) => item.key === key) || null;
  }
  const bodyHTML = entry
    ? `<div class="where-body">
        <div class="where-title">${esc(entry.name)} ${resourceTagHTML(entry)}</div>
        <div class="where-row"><span>Категория</span><span>${esc(catInfo(entry.cat).label)}</span></div>
        <div class="where-row"><span>Тег предмета</span><span>[${esc(entry.cat)}]</span></div>
        <div class="where-row"><span>Занятие</span><span>${esc(entry.activity)}</span></div>
        <div class="where-row"><span>Редкость</span><span>${esc(entry.rarityWord)}</span></div>
        <div class="where-row"><span>Места добычи</span><span>${entry.allLocations ? 'Все локации' : (entry.locations.length ? entry.locations.join(', ') : 'нет данных')}</span></div>
        ${entry.chance ? `<div class="where-row"><span>Шанс</span><span>${esc(entry.chance)}</span></div>` : ''}
        ${entry.upto ? `<div class="where-row"><span>До</span><span>${esc(entry.upto)}</span></div>` : ''}
        ${entry.stock ? `<div class="where-row"><span>Запас</span><span>${esc(entry.stock)}</span></div>` : ''}
      </div>`
    : `<div class="where-body"><div class="where-meta">Для этого ресурса нет данных из атласа.</div></div>`;
  openModal(`<div class="modal-card">
    <div class="modal-head">
      <h2>Где взять: ${esc(entry ? entry.name : 'ресурс')}</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">${bodyHTML}</div>
    <div class="modal-foot">
      ${entry ? `<button class="btn ghost" type="button" data-map-pick="${esc(entry.key)}">Показать на карте</button>` : ''}
      <span class="spacer"></span>
      <button class="btn ghost" type="button" data-close>Закрыть</button>
    </div>
  </div>`);
}

function recipeConsumePlan(recipe) {
  if (!recipe) return [];
  const rows = [];
  if (recipe.ether > 0) rows.push({ key: etherKey(), need: effectiveNeed(recipe, recipe.ether) });
  recipe.items.forEach((item) => rows.push({ key: itemKey(item), need: effectiveNeed(recipe, item.need) }));
  return rows.map((row) => {
    const have = invAmount(row.key);
    return { key: row.key, need: row.need, have, take: Math.min(have, row.need) };
  }).filter((row) => row.take > 0);
}

function renderDetail() {
  const recipe = selectedRecipe();
  if (!recipe) {
    detail.dataset.recipeId = '';
    detail.innerHTML = emptyHTML();
    document.title = 'Чек-лист рецептов — Эон Света';
    return;
  }

  detail.dataset.recipeId = recipe.id;
  const s = stats(recipe);
  const meta = craftMetaText(recipe, s);
  const consumePlan = recipeConsumePlan(recipe);

  const etherNeed = effectiveNeed(recipe, recipe.ether);
  const etherRow = recipe.ether > 0
    ? rowHTML('ether', 0, { name: 'Эфир', cat: 'Ether', need: recipe.ether }, etherNeed, invAmount(etherKey()))
    : '';
  const itemRows = recipe.items.map((item, idx) => rowHTML('item', idx, item, effectiveNeed(recipe, item.need), invAmount(itemKey(item)))).join('');

  const originalNote = recipe.originalTitle && recipe.title === EDITED_TITLE
    ? `<div class="edited-origin">Исходное название: <b>${esc(recipe.originalTitle)}</b> · рецепт изменён вручную</div>`
    : '';
  const ownerMode = !!(readSavedEditorToken() || readEditorQueue().length);
  detail.innerHTML = `<div class="detail-head">
      <div class="kicker"><span>Рецепт</span>${recipe.type ? `<span class="chip">${esc(recipe.type)}</span>` : ''}</div>
      <div class="title-row">
        <h1>${esc(recipe.title)}</h1>
        ${recipe.rarity ? `<span class="rarity" title="${esc(RARITY[recipe.rarity] || 'Редкость')}">${esc(recipe.rarity)}</span>` : ''}
      </div>
      ${originalNote}
      <div class="meta" data-craft-meta>${meta}</div>
      ${recipe.excluded ? '<div class="excluded-banner">⦸ Рецепт исключён из расчётов — он остаётся в списке рецептов.</div>' : ''}
      <div class="craft-bar">
        <label class="craft-field">
          <span class="craft-label">Количество</span>
          <span class="craft-input">
            <input id="craftQty" type="number" inputmode="numeric" min="1" max="9999" step="1" value="${normalizeQty(recipe.qty)}" aria-label="Сколько изделий создать">
            <span class="craft-unit">шт.</span>
          </span>
        </label>
        <label class="craft-field" title="Бонус меняет расход состава: −25% = ×0,75, +25% = ×1,25">
          <span class="craft-label">Бонус создания</span>
          <span class="craft-input">
            <input id="craftBonus" type="number" inputmode="numeric" min="${CRAFT_BONUS_MIN}" max="${CRAFT_BONUS_MAX}" step="5" value="${normalizeBonus(recipe.bonus)}" aria-label="Бонус создания в процентах">
            <span class="craft-unit">%</span>
          </span>
        </label>
        <div class="craft-presets" role="group" aria-label="Быстрый бонус создания">
          <button class="craft-chip" type="button" data-bonus="-25">−25%</button>
          <button class="craft-chip" type="button" data-bonus="0">0%</button>
          <button class="craft-chip" type="button" data-bonus="25">+25%</button>
        </div>
        <div class="craft-calc" data-craft-calc>${craftCalcHTML(recipe, s.total)}</div>
      </div>
    </div>
    <div class="big-progress${s.ready ? ' ready' : ''}">
      <div class="bp-top"><span class="bp-label">Собрано</span><span class="bp-val"><b data-got>${fmt(s.got)}</b> / <span data-total>${fmt(s.total)}</span> · <span data-pct>${s.pct}%</span></span></div>
      <div class="bp-bar"><i data-bpbar style="width:${s.pct}%"></i></div>
      <div class="ready-banner">✓ Всё собрано — можно создавать</div>
    </div>
    <div class="actions">
      <button class="btn primary" type="button" data-act="consume"${consumePlan.length ? '' : ' disabled'} title="Уменьшить запас инвентаря на расход по рецепту (с учётом количества и бонуса создания)">Списать состав</button>
      <button class="btn ghost" type="button" data-act="craftpreview" title="Сколько изделий можно создать из текущего запаса инвентаря">Сколько можно сделать</button>
      <div class="act-more" data-act-more>
        <button class="btn ghost act-more-btn" type="button" data-act="moremenu" aria-haspopup="menu" aria-expanded="false" title="Другие действия">⋯ Ещё</button>
        <div class="act-menu" role="menu" hidden>
          <button class="act-menu-item" type="button" role="menuitem" data-act="all"${s.ready ? ' disabled' : ''}>Отметить всё в инвентаре</button>
          <button class="act-menu-item" type="button" role="menuitem" data-act="reset">Убрать из инвентаря</button>
          <button class="act-menu-item" type="button" role="menuitem" data-act="copy">Копировать</button>
          <button class="act-menu-item${recipe.inSummary ? ' sum-on' : ''}" type="button" role="menuitemcheckbox" data-act="sumtoggle" aria-checked="${recipe.inSummary ? 'true' : 'false'}" aria-pressed="${recipe.inSummary ? 'true' : 'false'}" title="Добавить рецепт в общую сводку ресурсов">${recipe.inSummary ? '★ В сводке' : '☆ В сводку'}</button>
          <button class="act-menu-item${recipe.excluded ? ' excl-on' : ''}" type="button" role="menuitemcheckbox" data-act="excltoggle" aria-checked="${recipe.excluded ? 'true' : 'false'}" aria-pressed="${recipe.excluded ? 'true' : 'false'}" title="Исключить рецепт из всех расчётов, не удаляя его">${recipe.excluded ? '↩ Вернуть в расчёты' : '⦸ Исключить из расчётов'}</button>
          <button class="act-menu-item" type="button" role="menuitem" data-act="edit">Изменить</button>
          ${ownerMode ? '<button class="act-menu-item" type="button" role="menuitem" data-act="queue" title="Отправить рецепт в очередь изменений редактора">В редактор</button>' : ''}
          <button class="act-menu-item danger" type="button" role="menuitem" data-act="del">Удалить</button>
        </div>
      </div>
    </div>
    <h2>Ресурсы <span class="count" data-pos>${s.doneRows} / ${s.rows}</span></h2>
    <div class="ing-card">${etherRow}${itemRows || '<div class="no-items">В рецепте нет ингредиентов.</div>'}</div>
    <p class="meta" style="margin-top:14px">Количество ресурсов — общий запас инвентаря: один ввод учитывается во всех рецептах. Отметки сохраняются автоматически. Для резервной копии используйте «Экспорт».</p>`;
  document.title = `${recipe.title} — Чек-лист`;
}

function setRecipeMenu(open) {
  const wrap = detail.querySelector('.act-more');
  if (!wrap) return;
  const menu = wrap.querySelector('.act-menu');
  const btn = wrap.querySelector('[data-act="moremenu"]');
  wrap.classList.toggle('open', !!open);
  if (menu) menu.hidden = !open;
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function closeRecipeMenu() {
  setRecipeMenu(false);
}

function toggleRecipeMenu() {
  const wrap = detail.querySelector('.act-more');
  if (!wrap) return;
  setRecipeMenu(!wrap.classList.contains('open'));
}

function emptyHTML() {
  return `<div class="empty">
    <div class="empty-art" aria-hidden="true">✦</div>
    <h1>Рецепты под рукой</h1>
    <p>Выберите рецепты из каталога или вставьте текст из игры — приложение разберёт состав, а вы будете отмечать, сколько ресурсов уже собрано.</p>
    <div class="empty-actions">
      <button class="btn primary" type="button" data-act="opencatalog">Выбрать рецепты из каталога</button>
      <button class="btn ghost" type="button" data-act="add">Вставить текст из игры</button>
    </div>
    <details class="format-hint-wrap">
      <summary>Показать пример формата</summary>
      <pre class="format-hint">Рецепт 484. [Inst] Набор земледельца I [Д]
:efir: Эфир: 0
:Leaf_Coin:[Res] Эссенция эфира (Дерево) (30)
:Leaf_Coin:[Core] Ядро существа (Дерево) (3)
:Leaf_Coin:[Meat] Жесткая вырезка дичи (4)</pre>
    </details>
    <button class="btn ghost small empty-demo" type="button" data-act="demo">Загрузить пример</button>
    <p class="empty-note">Данные хранятся только в этом браузере: они не уходят в сеть. Регулярно делайте экспорт для резервной копии.</p>
  </div>`;
}

function refreshProgress(recipe) {
  if (detail.dataset.recipeId !== recipe.id) return;
  const s = stats(recipe);
  const set = (sel, value) => {
    const el = detail.querySelector(sel);
    if (el) el.textContent = value;
  };
  set('[data-got]', fmt(s.got));
  set('[data-total]', fmt(s.total));
  set('[data-pct]', `${s.pct}%`);
  set('[data-pos]', `${s.doneRows} / ${s.rows}`);
  const metaEl = detail.querySelector('[data-craft-meta]');
  if (metaEl) metaEl.innerHTML = craftMetaText(recipe, s);
  const bar = detail.querySelector('[data-bpbar]');
  if (bar) bar.style.width = `${s.pct}%`;
  const big = detail.querySelector('.big-progress');
  if (big) big.classList.toggle('ready', s.ready);
  const allBtn = detail.querySelector('[data-act="all"]');
  if (allBtn) allBtn.disabled = s.ready;
  const consumeBtn = detail.querySelector('[data-act="consume"]');
  if (consumeBtn) consumeBtn.disabled = !recipeConsumePlan(recipe).length;

  $$('.row', detail).forEach((row) => {
    const kind = row.dataset.kind;
    const item = kind === 'ether'
      ? { cat: 'Ether', name: 'Эфир', need: recipe.ether }
      : recipe.items[Number(row.dataset.idx)];
    if (!item) return;
    const need = effectiveNeed(recipe, item.need);
    const have = invAmount(itemKey(item));
    const done = need > 0 && have >= need;
    row.classList.toggle('done', done);
    const rowBar = row.querySelector('.row-bar i');
    if (rowBar) rowBar.style.width = `${pct(have, need)}%`;
    const sub = row.querySelector('.row-sub span:last-child');
    if (sub) sub.textContent = `${fmt(have)} / ${fmt(need)}`;
    const input = row.querySelector('.got');
    if (input) {
      if (document.activeElement !== input) input.value = have;
      input.max = MAX_RESOURCE;
    }
    const needEl = row.querySelector('.need');
    if (needEl) {
      needEl.textContent = `/ ${fmt(need)}`;
      if (need !== item.need) needEl.title = `Базово: ${fmt(item.need)}`;
      else needEl.removeAttribute('title');
    }
    const all = row.querySelector('.mini.all');
    if (all) all.classList.toggle('on', done);
  });

  const calc = detail.querySelector('[data-craft-calc]');
  if (calc) calc.innerHTML = craftCalcHTML(recipe, s.total);
  const sumBtn = detail.querySelector('[data-act="sumtoggle"]');
  if (sumBtn) {
    sumBtn.classList.toggle('sum-on', recipe.inSummary);
    sumBtn.setAttribute('aria-pressed', recipe.inSummary ? 'true' : 'false');
    sumBtn.setAttribute('aria-checked', recipe.inSummary ? 'true' : 'false');
    sumBtn.textContent = recipe.inSummary ? '★ В сводке' : '☆ В сводку';
  }
}

function applyCraftSettings(recipe) {
  recipe.qty = normalizeQty(recipe.qty);
  recipe.bonus = normalizeBonus(recipe.bonus);
  syncRecipeFromInventory(recipe);
}

function afterInventoryChange() {
  saveState();
  if (state.view === 'recipes') {
    const recipe = selectedRecipe();
    if (recipe) refreshProgress(recipe);
  } else if (state.view === 'inventory') {
    refreshInventory();
  } else if (state.view === 'summary') {
    refreshSummary();
  }
  renderList();
}

function applyInventoryAmount(key, value) {
  if (!key) return false;
  const prev = invAmount(key);
  const num = Math.floor(Number(value));
  const next = Number.isFinite(num) && num > 0 ? Math.min(num, MAX_RESOURCE) : 0;
  if (next === prev) return false;
  const undo = captureUndo(['recipes', 'inventory']);
  setInvAmount(key, value);
  syncAllFromInventory();
  afterInventoryChange();
  recordUndo(undo, {
    label: 'Изменение запаса',
    coalesceKey: `inv:${key}`,
    windowMs: 1200
  });
  return true;
}

function setGot(recipe, kind, idx, value) {
  const item = kind === 'ether'
    ? { cat: 'Ether', name: 'Эфир' }
    : recipe.items[idx];
  if (!item) return;
  applyInventoryAmount(itemKey(item), value);
}

function selectRecipe(id) {
  state.view = 'recipes';
  state.selectedId = id;
  saveState();
  ensureSelection();
  updateViewUI();
  renderList();
  renderDetail();
  syncHash();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  closeSidebar();
}

function syncHash() {
  try {
    const query = location.search || '';
    if (state.view === 'summary' || state.view === 'inventory' || state.view === 'map' || state.view === 'catalog' || state.view === 'options') {
      history.replaceState(null, '', `${location.pathname}${query}#${state.view}`);
      return;
    }
    const recipe = selectedRecipe();
    if (recipe) history.replaceState(null, '', `${location.pathname}${query}${recipeHash(recipe)}`);
    else history.replaceState(null, '', location.pathname + query);
  } catch (err) { /* file:// может запретить */ }
}

function updateViewUI() {
  $$('.view-tab').forEach((tab) => {
    const active = tab.dataset.view === state.view;
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
    tab.tabIndex = active ? 0 : -1;
  });
  const settingsBtn = $('#settingsBtn');
  if (settingsBtn) {
    const active = state.view === 'options';
    settingsBtn.classList.toggle('active', active);
    settingsBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  document.body.dataset.view = state.view;
  detail.classList.toggle('map-view', state.view === 'map');
}

function backupDateText(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ru-RU', {
    day: 'numeric', month: 'long',
    hour: '2-digit', minute: '2-digit'
  });
}

function updateBackupUI() {
  const info = $('#backupInfo');
  const btn = $('#backupBtn');
  const hasRecipes = state.recipes.length > 0;
  const last = Number(state.lastExportAt) || 0;
  const stale = hasRecipes && (!last || Date.now() - last > BACKUP_STALE_MS);
  if (btn) btn.disabled = !hasRecipes;
  if (!info) return;
  info.classList.toggle('stale', stale);
  if (!hasRecipes) {
    info.textContent = 'Резервная копия появится после добавления рецептов';
  } else if (!last) {
    info.textContent = 'Резервная копия не создавалась';
  } else {
    const when = backupDateText(last);
    info.textContent = stale ? `Копия устарела: ${when}` : `Копия от ${when}`;
    info.title = stale
      ? 'Последняя резервная копия старше 7 дней — скачайте новую'
      : 'Последняя резервная копия сохранена в файл';
  }
}

function updateInstallButton() {
  const btn = $('#installBtn');
  if (!btn) return;
  const can = !!(window.EonPwa && typeof window.EonPwa.canInstall === 'function' && window.EonPwa.canInstall());
  btn.hidden = !can;
}

function renderCurrent() {
  if (state.view !== 'catalog') teardownCatalogObserver();
  if (state.view === 'summary') renderSummary();
  else if (state.view === 'inventory') renderInventory();
  else if (state.view === 'map') renderMap();
  else if (state.view === 'catalog') renderCatalog();
  else if (state.view === 'options') renderOptions();
  else renderDetail();
}

function setView(view) {
  closeRecipeMenu();
  state.view = ['recipes', 'catalog', 'summary', 'inventory', 'map', 'options'].includes(view) ? view : 'recipes';
  if (state.view !== 'options') lastMainView = state.view;
  saveState();
  updateViewUI();
  renderList();
  renderCurrent();
  syncHash();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  closeSidebar();
}

/* ---------- Сводка ресурсов ---------- */
const SUMMARY_CAT_ORDER = ['Ether', 'Res', 'Core', 'Ore', 'Wood', 'Herb', 'Meat', 'Fish', 'Cloth', 'Other'];
const summaryExpanded = new Set();
let sumComposing = false;
let invComposing = false;

function countedRecipes() {
  return state.recipes.filter((recipe) => !recipe.excluded);
}

function summaryScopeCounts() {
  const list = countedRecipes();
  return {
    all: list.length,
    active: list.filter((recipe) => !stats(recipe).ready).length,
    selected: list.filter((recipe) => recipe.inSummary).length
  };
}

function summaryRecipes() {
  let list = countedRecipes();
  if (state.summaryScope === 'active') list = list.filter((recipe) => !stats(recipe).ready);
  else if (state.summaryScope === 'selected') list = list.filter((recipe) => recipe.inSummary);
  return list;
}

function aggregateResources(recipes) {
  const map = new Map();
  const add = (recipe, item) => {
    const cat = CATS[item.cat] ? item.cat : 'Other';
    const key = itemKey(item);
    const atlasEntry = CK.atlasEntryForItem ? CK.atlasEntryForItem(item) : null;
    const rarity = atlasEntry ? atlasEntry.rarity : itemRarity(item);
    let entry = map.get(key);
    if (!entry) {
      entry = { key, name: item.name, cat, rarity, need: 0, got: 0, recipes: [] };
      map.set(key, entry);
    } else if (!entry.rarity) {
      entry.rarity = rarity;
    }
    const need = effectiveNeed(recipe, item.need);
    const have = invAmount(key);
    entry.need += need;
    entry.got = have;
    entry.recipes.push({ recipe, need, have });
  };
  recipes.forEach((recipe) => {
    if (recipe.ether > 0) {
      add(recipe, { name: 'Эфир', cat: 'Ether', need: recipe.ether, got: recipe.etherGot });
    }
    recipe.items.forEach((item) => add(recipe, item));
  });
  return [...map.values()].sort((a, b) => {
    const ca = SUMMARY_CAT_ORDER.indexOf(a.cat);
    const cb = SUMMARY_CAT_ORDER.indexOf(b.cat);
    const da = a.need > 0 && a.got >= a.need ? 1 : 0;
    const db = b.need > 0 && b.got >= b.need ? 1 : 0;
    return (ca === -1 ? 99 : ca) - (cb === -1 ? 99 : cb)
      || da - db
      || a.name.localeCompare(b.name, 'ru');
  });
}

function summaryEntryHTML(entry) {
  const info = catInfo(entry.cat);
  const parts = splitName(entry.name);
  const done = entry.need > 0 && entry.got >= entry.need;
  const expanded = summaryExpanded.has(entry.key);
  const remaining = Math.max(0, entry.need - entry.got);
  const sub = done
    ? 'собрано полностью'
    : `собрано ${fmt(entry.got)} из ${fmt(entry.need)} · осталось ${fmt(remaining)}`;
  const count = entry.recipes.length;
  const recipesLabel = count > 1
    ? `<span class="soft">в ${count} ${plural(count, 'рецепте', 'рецептах', 'рецептах')}</span>`
    : '';
  const partsHTML = entry.recipes.map((part) => {
    const partDone = part.need === 0 || part.have >= part.need;
    const qty = normalizeQty(part.recipe.qty);
    const bonus = normalizeBonus(part.recipe.bonus);
    const craft = qty !== 1 || bonus !== 0
      ? `<span class="sum-part-craft" title="Количество и бонус создания">${qty !== 1 ? `×${fmt(qty)}` : ''}${qty !== 1 && bonus !== 0 ? ' · ' : ''}${bonus !== 0 ? formatBonus(bonus) : ''}</span>`
      : '';
    return `<div class="sum-part" data-need="${part.need}">
      <button class="sum-part-name" type="button" data-recipe="${esc(part.recipe.id)}" title="Открыть рецепт ${esc(part.recipe.num)}">${esc(part.recipe.num)} · ${esc(part.recipe.title)}</button>
      ${craft}
      <span class="sum-part-num${partDone ? ' done' : ''}">${fmt(part.have)} / ${fmt(part.need)}</span>
    </div>`;
  }).join('');

  return `<div class="sum-item${done ? ' done' : ''}${expanded ? ' open' : ''}" data-key="${esc(entry.key)}" data-need="${entry.need}">
    <div class="sum-row">
      <button class="sum-exp" type="button" data-act="sumexp" data-key="${esc(entry.key)}" aria-expanded="${expanded ? 'true' : 'false'}" aria-label="Показать разбивку по рецептам">
        <span class="cat-icon" style="--cat:${info.color}">${catIcon(entry.cat)}</span>
        <span class="sum-main">
          <span class="sum-name">${esc(parts.base)}${parts.note ? `<span class="soft">${esc(parts.note)}</span>` : ''}${entry.rarity ? rarityBadgeHTML(entry.rarity) : ''}${recipesLabel}</span>
          <span class="sum-sub">${esc(sub)}</span>
          <span class="sum-bar"><i style="width:${pct(entry.got, entry.need)}%"></i></span>
        </span>
      </button>
      <div class="sum-edit">
        <input class="sum-got" type="number" inputmode="numeric" min="0" max="${MAX_RESOURCE}" value="${entry.got}" data-key="${esc(entry.key)}" aria-label="В инвентаре: ${esc(parts.base)}">
        <span class="sum-nums"><b>${fmt(entry.got)}</b> / ${fmt(entry.need)}</span>
        <button class="sum-done" type="button" data-act="sumdone" data-key="${esc(entry.key)}" title="Отметить ресурс собранным" aria-label="Отметить «${esc(parts.base)}» собранным"${done || !(entry.need > 0) ? ' disabled' : ''}>✓</button>
        <button class="sum-copy" type="button" data-act="sumcopy" data-key="${esc(entry.key)}" title="Копировать данные ресурса (название и локации)">📋</button>
        <button class="sum-caret" type="button" data-act="sumexp" data-key="${esc(entry.key)}" aria-expanded="${expanded ? 'true' : 'false'}" aria-label="Развернуть или свернуть разбивку">▾</button>
      </div>
    </div>
    ${expanded ? `<div class="sum-parts">${partsHTML}</div>` : ''}
  </div>`;
}

function summaryEmptyHTML(title, text, actions) {
  return `<div class="sum-empty">
    <h2>${title}</h2>
    <p>${text}</p>
    <div class="sum-empty-actions">${actions}</div>
  </div>`;
}

function filterSummaryEntries(entries, query, hideDone) {
  let list = entries;
  const terms = searchTerms(query);
  if (terms.length) {
    list = list.filter((entry) => {
      const hay = [
        entry.name,
        catInfo(entry.cat).label,
        rarityLabel(entry.rarity),
        ...entry.recipes.map((part) => `${part.recipe.num} ${part.recipe.title}`)
      ].join(' ');
      return textMatchesTerms(hay, terms);
    });
  }
  if (hideDone) list = list.filter((entry) => entry.need > 0 && entry.got < entry.need);
  return list;
}

function renderSummary() {
  const active = document.activeElement;
  const keepFocus = active && active.id === 'sumSearch';
  const caret = keepFocus ? active.selectionStart : null;

  detail.dataset.recipeId = '';
  document.title = 'Сводка ресурсов — Чек-лист';

  const counts = summaryScopeCounts();
  const recipes = summaryRecipes();
  const entries = filterSummaryEntries(aggregateResources(recipes), state.sumQuery, state.summaryHideDone);

  const totals = entries.reduce((acc, entry) => {
    acc.need += entry.need;
    acc.got += entry.got;
    return acc;
  }, { need: 0, got: 0 });
  const nums = [
    `${recipes.length} ${plural(recipes.length, 'рецепт', 'рецепта', 'рецептов')}`,
    `${entries.length} ${plural(entries.length, 'ресурс', 'ресурса', 'ресурсов')}`
  ];
  if (totals.need) nums.push(`${fmt(totals.got)} / ${fmt(totals.need)} · ${pct(totals.got, totals.need)}%`);

  const header = `<div class="detail-head summary-head">
      <div class="kicker"><span>Сводка ресурсов</span></div>
      <div class="title-row"><h1>Что нужно собрать</h1></div>
      <div class="meta" data-sum-meta>${nums.map(esc).join(' · ')}</div>
      <div class="sum-controls">
        <div class="search-box sum-search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M16.5 16.5 21 21"></path></svg>
          <input id="sumSearch" type="search" placeholder="Поиск ресурса или рецепта…" autocomplete="off" spellcheck="false" value="${esc(state.sumQuery)}">
        </div>
        <div class="sum-scope" role="group" aria-label="Какие рецепты учитывать">
          <button type="button" data-scope="all" aria-pressed="${state.summaryScope === 'all'}">Все <span>${counts.all}</span></button>
          <button type="button" data-scope="active" aria-pressed="${state.summaryScope === 'active'}">В работе <span>${counts.active}</span></button>
          <button type="button" data-scope="selected" aria-pressed="${state.summaryScope === 'selected'}">В сводке <span>${counts.selected}</span></button>
        </div>
        <label class="sum-check"><input id="sumHideDone" type="checkbox"${state.summaryHideDone ? ' checked' : ''}> Скрыть собранное</label>
      </div>
      <div class="sum-tools">
        <span class="sum-hint">${state.summaryScope === 'selected'
          ? 'Учитываются только рецепты, отмеченные «В сводку». Количество можно менять прямо в строке.'
          : 'Количество можно менять прямо в строке — оно применится во всех рецептах.'}</span>
        <span class="spacer"></span>
        <button class="btn ghost small" type="button" data-act="sumplan"${entries.some((entry) => entry.got < entry.need) ? '' : ' disabled'} title="Несобранные ресурсы и места добычи">План сбора</button>
        <button class="btn ghost small" type="button" data-act="copyres"${entries.length ? '' : ' disabled'} title="Скопировать видимый список ресурсов с количествами">Копировать список</button>
        ${state.summaryScope === 'selected'
          ? `<button class="btn ghost small" type="button" data-act="sumpickall">Добавить все</button><button class="btn ghost small" type="button" data-act="sumpicknone"${counts.selected ? '' : ' disabled'}>Очистить</button>`
          : ''}
      </div>
    </div>`;

  let body;
  if (!state.recipes.length) {
    body = summaryEmptyHTML(
      'Пока нет рецептов',
      'Добавьте рецепты — и сводка покажет, сколько каждого ресурса нужно собрать суммарно.',
      '<button class="btn primary" type="button" data-act="add">＋ Добавить рецепты</button>'
    );
  } else if (!countedRecipes().length) {
    body = summaryEmptyHTML(
      'Все рецепты исключены',
      'Рецепты остались в списке, но не участвуют в расчётах. Верните их, чтобы увидеть сводку.',
      '<button class="btn primary" type="button" data-act="inclall">Включить все рецепты</button>'
    );
  } else if (!recipes.length) {
    if (state.summaryScope === 'selected') {
      body = summaryEmptyHTML(
        'В сводке пока пусто',
        'Откройте рецепт и нажмите «☆ В сводку» — он попадёт в общий подсчёт. Или добавьте сразу все рецепты.',
        '<button class="btn primary" type="button" data-act="sumpickall">Добавить все рецепты</button><button class="btn ghost" type="button" data-act="sumshowall">Показать все</button>'
      );
    } else {
      body = summaryEmptyHTML(
        'Нет рецептов в работе',
        'В этом фильтре не осталось неготовых рецептов. Покажите все рецепты, чтобы увидеть полную сводку.',
        '<button class="btn primary" type="button" data-act="sumshowall">Показать все рецепты</button>'
      );
    }
  } else if (!entries.length) {
    body = summaryEmptyHTML(
      'Ничего не найдено',
      'Запрос или фильтр «Скрыть собранное» скрыли все ресурсы. Измените условия.',
      '<button class="btn ghost" type="button" data-act="sumresetfilters">Сбросить фильтры</button>'
    );
  } else {
    const groups = [];
    entries.forEach((entry) => {
      const group = groups.find((item) => item.cat === entry.cat);
      if (group) group.items.push(entry);
      else groups.push({ cat: entry.cat, items: [entry] });
    });
    body = groups.map((group) => {
      const info = catInfo(group.cat);
      return `<section class="sum-group">
        <h2 class="sum-group-head"><span class="cat-icon" style="--cat:${info.color}">${catIcon(group.cat)}</span>${esc(info.label)}<span class="count">${group.items.length}</span></h2>
        <div class="sum-card">${group.items.map(summaryEntryHTML).join('')}</div>
      </section>`;
    }).join('');
  }

  detail.innerHTML = header + body;

  if (keepFocus) {
    const input = $('#sumSearch', detail);
    if (input) {
      input.focus();
      if (caret != null) {
        try { input.setSelectionRange(caret, caret); } catch (err) { /* ignore */ }
      }
    }
  }
}

function refreshSummary() {
  if (state.view !== 'summary') return;
  $$('.sum-item', detail).forEach((item) => {
    const key = item.dataset.key;
    const need = Number(item.dataset.need) || 0;
    const have = invAmount(key);
    const done = need === 0 || have >= need;
    const remaining = Math.max(0, need - have);
    item.classList.toggle('done', done);
    const sub = item.querySelector('.sum-sub');
    if (sub) {
      sub.textContent = done
        ? (need === 0 ? 'не требуется' : 'собрано полностью')
        : `собрано ${fmt(have)} из ${fmt(need)} · осталось ${fmt(remaining)}`;
    }
    const bar = item.querySelector('.sum-bar i');
    if (bar) bar.style.width = `${pct(have, need)}%`;
    const nums = item.querySelector('.sum-nums');
    if (nums) nums.innerHTML = `<b>${fmt(have)}</b> / ${fmt(need)}`;
    const input = item.querySelector('.sum-got');
    if (input) {
      if (document.activeElement !== input) input.value = have;
      input.max = MAX_RESOURCE;
    }
    const doneBtn = item.querySelector('.sum-done');
    if (doneBtn) doneBtn.disabled = done || !(need > 0);
    $$('.sum-part', item).forEach((part) => {
      const partNeed = Number(part.dataset.need) || 0;
      const partDone = partNeed === 0 || have >= partNeed;
      const num = part.querySelector('.sum-part-num');
      if (num) {
        num.textContent = `${fmt(have)} / ${fmt(partNeed)}`;
        num.classList.toggle('done', partDone);
      }
    });
  });
  const meta = $('[data-sum-meta]', detail);
  if (meta) {
    const items = $$('.sum-item', detail);
    const need = items.reduce((sum, item) => sum + (Number(item.dataset.need) || 0), 0);
    const have = items.reduce((sum, item) => sum + invAmount(item.dataset.key), 0);
    const recipes = summaryScopeCounts()[state.summaryScope] || 0;
    const nums = [
      `${recipes} ${plural(recipes, 'рецепт', 'рецепта', 'рецептов')}`,
      `${items.length} ${plural(items.length, 'ресурс', 'ресурса', 'ресурсов')}`
    ];
    if (need) nums.push(`${fmt(have)} / ${fmt(need)} · ${pct(have, need)}%`);
    meta.textContent = nums.join(' · ');
  }
}

function planLocationText(entry) {
  const atlas = entry && entry.atlas;
  if (!atlas) return 'Нет данных в атласе';
  if (atlas.allLocations) return 'Все локации';
  if (Array.isArray(atlas.locations) && atlas.locations.length) return atlas.locations.join(', ');
  return 'Локации не указаны';
}

function planEntries() {
  const entries = filterSummaryEntries(aggregateResources(summaryRecipes()), state.sumQuery, state.summaryHideDone);
  return entries.map((entry) => {
    const atlas = (CK.ATLAS || []).find((item) => item.key === entry.key) || null;
    const got = invAmount(entry.key);
    return {
      key: entry.key,
      name: entry.name,
      cat: entry.cat,
      rarity: entry.rarity,
      need: entry.need,
      got,
      remaining: Math.max(0, entry.need - got),
      atlas,
      selectable: !!(atlas && CK.mapEntrySelectable(atlas))
    };
  }).filter((entry) => entry.remaining > 0)
    .sort((a, b) => b.remaining - a.remaining || a.name.localeCompare(b.name, 'ru'));
}

function openPlan() {
  const entries = planEntries();
  if (!entries.length) {
    toast('Все ресурсы уже собраны');
    return;
  }
  planState = { entries };
  const totalRemaining = entries.reduce((sum, entry) => sum + entry.remaining, 0);
  const mapCount = entries.filter((entry) => entry.selectable).length;
  const rows = entries.map((entry) => {
    const info = catInfo(entry.cat);
    const parts = splitName(entry.name);
    const mapOrEverywhere = entry.selectable
      ? `<button class="btn ghost small plan-map-btn" type="button" data-map-pick="${esc(entry.key)}">На карте</button>`
      : (entry.atlas && entry.atlas.allLocations ? '<span class="plan-everywhere">Везде</span>' : '');
    return `<div class="plan-row">
      <span class="cat-icon" style="--cat:${info.color}">${catIcon(entry.cat)}</span>
      <div class="plan-main">
        <div class="plan-name">${esc(parts.base)}${parts.note ? `<span class="soft">${esc(parts.note)}</span>` : ''}${entry.rarity ? rarityBadgeHTML(entry.rarity) : ''}</div>
        <div class="plan-loc">${esc(planLocationText(entry))}</div>
        <div class="plan-meta">осталось <b>${fmt(entry.remaining)}</b> из ${fmt(entry.need)}</div>
      </div>
      ${mapOrEverywhere}
    </div>`;
  }).join('');
  openModal(`<div class="modal-card plan-modal">
    <div class="modal-head">
      <h2>План сбора</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">
      <p class="hint">Несобранные ресурсы из текущей сводки: ${fmt(entries.length)} ${plural(entries.length, 'ресурс', 'ресурса', 'ресурсов')}, осталось ${fmt(totalRemaining)} шт. Сначала показаны самые крупные остатки.</p>
      <div class="plan-list">${rows}</div>
    </div>
    <div class="modal-foot">
      <button class="btn primary" type="button" data-plan-map${mapCount ? '' : ' disabled'}>Показать на карте (${fmt(mapCount)})</button>
      <span class="spacer"></span>
      <button class="btn ghost" type="button" data-close>Закрыть</button>
    </div>
  </div>`);
}

const INVENTORY_OUTSIDE = 'Вне атласа';

const INVENTORY_ACTIVITY_ICONS = {
  'Охота': 'Meat',
  'Собирательство': 'Herb',
  'Добыча руды': 'Ore',
  'Рыбалка': 'Fish',
  'Пустые печати и символы': 'Res',
  'Ядра существ': 'Core',
  'Вне атласа': 'Other'
};

function inventoryActivityRank(activity) {
  const order = CK.ATLAS_ACTIVITIES || [];
  const index = order.indexOf(activity);
  return index === -1 ? 99 : index;
}

function inventoryRarityRank(rarity) {
  const order = CK.ATLAS_RARITY_ORDER || [];
  const index = order.indexOf(rarity);
  return index === -1 ? 99 : index;
}

function sortInventoryEntries(entries) {
  return entries.slice().sort((a, b) => (
    inventoryActivityRank(a.activity) - inventoryActivityRank(b.activity)
    || a.name.localeCompare(b.name, 'ru')
    || inventoryRarityRank(a.rarity) - inventoryRarityRank(b.rarity)
  ));
}

function inventoryEntries(recipes) {
  const aggregated = aggregateResources(recipes);
  const byKey = new Map();
  aggregated.forEach((entry) => byKey.set(entry.key, entry));
  const used = new Set();
  const entries = (CK.ATLAS || []).map((atlas) => {
    const agg = byKey.get(atlas.key) || null;
    if (agg) used.add(atlas.key);
    return {
      key: atlas.key,
      name: atlas.name,
      rarity: atlas.rarity,
      rarityWord: atlas.rarityWord,
      cat: agg ? agg.cat : atlas.cat,
      activity: atlas.activity,
      locations: atlas.locations || [],
      allLocations: !!atlas.allLocations,
      chance: atlas.chance || '',
      upto: atlas.upto || '',
      stock: atlas.stock || '',
      need: agg ? agg.need : 0,
      recipes: agg ? agg.recipes : [],
      inAtlas: true
    };
  });
  aggregated.forEach((agg) => {
    if (used.has(agg.key) || !(agg.need > 0)) return;
    entries.push({
      key: agg.key,
      name: agg.name,
      rarity: agg.rarity || '',
      rarityWord: RARITY[agg.rarity] || '',
      cat: agg.cat,
      activity: INVENTORY_OUTSIDE,
      locations: [],
      allLocations: false,
      chance: '',
      upto: '',
      stock: '',
      need: agg.need,
      recipes: agg.recipes,
      inAtlas: false
    });
  });
  return entries;
}

function invRarityOrder() {
  return CK.ATLAS_RARITY_ORDER || Object.keys(RARITY);
}

function filterInventoryEntries(entries) {
  const terms = searchTerms(state.invQuery);
  const activity = state.invActivity;
  const rarities = state.invRarity;
  const locations = state.invLocation;
  return entries.filter((entry) => {
    if (activity && entry.activity !== activity) return false;
    if (rarities.length && !rarities.includes(entry.rarity)) return false;
    if (locations.length && !(entry.allLocations || locations.some((loc) => entry.locations.includes(loc)))) return false;
    if (state.invHideEnough) {
      const have = invAmount(entry.key);
      if (!(entry.need > 0 && have < entry.need)) return false;
    }
    if (terms.length) {
      const hay = [
        entry.name,
        entry.activity,
        entry.rarity || '',
        entry.rarityWord || '',
        catInfo(entry.cat).label,
        entry.allLocations ? CK.ATLAS_ALL_LOCATIONS || 'Все локации' : '',
        ...entry.locations,
        ...entry.recipes.map((part) => `${part.recipe.num} ${part.recipe.title}`)
      ].join(' ');
      if (!textMatchesTerms(hay, terms)) return false;
    }
    return true;
  });
}

function inventoryStatusText(need, have) {
  if (need === 0) return 'Не требуется';
  return have >= need ? 'достаточно' : `ещё нужно ${fmt(Math.max(0, need - have))}`;
}

function inventoryRecipesHTML(entry) {
  const parts = entry.recipes.filter((part) => part.need > 0);
  if (!parts.length) return '';
  return `<div class="inv-recipes"><span class="inv-recipes-label">Нужно в рецептах:</span>${parts.map((part) => (
    `<button class="inv-recipe" type="button" data-recipe="${esc(part.recipe.id)}" title="Открыть рецепт ${esc(part.recipe.num)}">
      <span class="inv-recipe-id">${esc(part.recipe.num)}</span>
      <span class="inv-recipe-title">${esc(part.recipe.title)}</span>
      <span class="inv-recipe-need">${fmt(part.need)} шт.</span>
    </button>`
  )).join('')}</div>`;
}

/* ---------- Где используется ресурс (инвентарь) ---------- */
let usageState = null;

function resourceBaseLower(name) {
  const parts = splitName(name);
  return (parts.base || name || '').trim().toLowerCase();
}

function recipeItemMatchesResource(item, target) {
  if (!item || !target) return false;
  if (resourceBaseLower(item.name) !== resourceBaseLower(target.name)) return false;
  let code = '';
  if (CK.stripRarityNote) {
    const note = CK.stripRarityNote(item.name);
    code = note && note.code ? note.code : '';
  }
  if (!code) code = itemRarity(item);
  return !(target.rarity && code && code !== target.rarity);
}

function resourceUsageList(target) {
  const list = [];
  const checklistIds = new Set();
  const collect = (items) => items.filter((item) => recipeItemMatchesResource(item, target));
  if (catalogState.loaded) {
    catalogState.recipes.forEach((recipe) => {
      const matches = collect(recipe.items);
      if (!matches.length) return;
      const need = matches.reduce((sum, item) => sum + (Number(item.need) || 0), 0);
      const inChecklist = findRecipeMatch(recipe);
      if (inChecklist) checklistIds.add(inChecklist.id);
      list.push({
        key: `catalog|${recipe.key}`,
        catalogKey: recipe.key,
        num: recipe.num,
        title: recipe.title,
        type: recipe.type,
        rarity: recipe.rarity,
        items: recipe.items,
        ether: recipe.ether,
        need,
        checklistId: inChecklist ? inChecklist.id : ''
      });
    });
  }
  state.recipes.forEach((recipe) => {
    if (checklistIds.has(recipe.id)) return;
    const matches = collect(recipe.items || []);
    if (!matches.length) return;
    const need = matches.reduce((sum, item) => sum + effectiveNeed(recipe, item.need), 0);
    list.push({
      key: `list|${recipe.id}`,
      catalogKey: '',
      num: recipe.num,
      title: recipe.title,
      type: recipe.type,
      rarity: recipe.rarity || itemRarity(matches[0]),
      items: recipe.items || [],
      ether: recipe.ether,
      need,
      checklistId: recipe.id
    });
  });
  return sortCatalogRecipes(list);
}

function resourceUsageTags(list) {
  const set = new Set();
  list.forEach((recipe) => {
    if (recipe.type) set.add(recipe.type);
  });
  return [...set].sort((a, b) => a.localeCompare(b, 'en'));
}

function usageRecipeDetailsHTML(recipe) {
  const items = Array.isArray(recipe.items) ? recipe.items : [];
  const ether = Math.max(0, Math.floor(Number(recipe.ether) || 0));
  const chips = items.map((item) => {
    const info = catInfo(item.cat);
    const rarity = itemRarity(item);
    const match = usageState && recipeItemMatchesResource(item, usageState.target);
    return `<span class="catalog-item${match ? ' usage-match' : ''}"${match ? ` title="Искомый ресурс"` : ''}>
      <span class="catalog-item-cat" style="--cat:${info.color}">${catIcon(item.cat)}</span>
      <span class="catalog-item-name">${esc(item.name)}</span>
      ${rarity ? rarityBadgeHTML(rarity) : ''}
      <b class="catalog-item-need">×${fmt(item.need)}</b>
    </span>`;
  }).join('');
  const etherHTML = ether > 0
    ? `<span class="catalog-item"><span class="catalog-item-name">Эфир</span><b class="catalog-item-need">×${fmt(ether)}</b></span>`
    : '';
  const content = chips || etherHTML
    ? `${chips}${etherHTML}`
    : '<span class="catalog-item catalog-item-empty">Без ингредиентов</span>';
  return `<div class="usage-details">
    <div class="usage-details-label">Состав рецепта</div>
    <div class="usage-items">${content}</div>
  </div>`;
}

function resourceUsageRowHTML(recipe) {
  const inChecklist = !!recipe.checklistId;
  const expanded = !!(usageState && usageState.expanded && usageState.expanded.has(recipe.key));
  const action = inChecklist
    ? `<button class="btn ghost small" type="button" data-usage-open="${esc(recipe.checklistId)}">Открыть</button>`
    : (recipe.catalogKey
      ? `<button class="btn primary small" type="button" data-usage-add="${esc(recipe.catalogKey)}">＋ В чек-лист</button>`
      : '');
  return `<div class="usage-item${expanded ? ' open' : ''}">
    <button class="usage-toggle" type="button" data-usage-expand="${esc(recipe.key)}" data-usage-focus="recipe-${esc(recipe.key)}" aria-expanded="${expanded ? 'true' : 'false'}" title="Показать или скрыть состав рецепта">
      <span class="usage-caret" aria-hidden="true">▾</span>
      <span class="usage-item-main">
        <span class="usage-item-top">
          ${recipe.rarity ? rarityBadgeHTML(recipe.rarity) : ''}
          <span class="usage-num">№${esc(recipe.num)}</span>
          ${recipe.type ? `<span class="catalog-tag">[${esc(recipe.type)}]</span>` : ''}
          <span class="usage-title">${esc(recipe.title)}</span>
        </span>
      </span>
      <span class="usage-need" title="Сколько нужно на один рецепт">×${fmt(recipe.need)}</span>
    </button>
    <div class="usage-action">
      ${inChecklist ? '<span class="usage-in">✓ в чек-листе</span>' : ''}
      ${action}
    </div>
    ${expanded ? usageRecipeDetailsHTML(recipe) : ''}
  </div>`;
}

function usageModalHTML() {
  const stateNow = usageState;
  if (!stateNow) return '';
  const target = stateNow.target;
  const all = resourceUsageList(target);
  const availableTags = resourceUsageTags(all);
  const rarityFilter = stateNow.rarityFilter || [];
  const tagFilter = (stateNow.tagFilter || []).filter((tag) => availableTags.includes(tag));
  const filtered = all.filter((recipe) => {
    if (rarityFilter.length && !rarityFilter.includes(recipe.rarity)) return false;
    if (tagFilter.length && !tagFilter.includes(recipe.type)) return false;
    return true;
  });
  const info = catInfo(target.cat);
  const have = invAmount(target.key);
  const inChecklistCount = all.filter((recipe) => recipe.checklistId).length;
  const loadingCatalog = !catalogState.loaded && stateNow.loading;
  const catalogError = !catalogState.loaded && catalogState.error;
  const rarityColors = CK.RARITY_COLORS || {};
  const rarityChips = catalogRarityOrder().map((code) => {
    const on = rarityFilter.includes(code);
    const color = rarityColors[code] || '';
    return `<button class="inv-chip${on ? ' on' : ''}" type="button" data-usage-rarity="${esc(code)}" data-usage-focus="rarity-${esc(code)}" aria-pressed="${on}" title="${esc(RARITY[code] || code)}"${color ? ` style="--rc:${esc(color)}"` : ''}><b>${esc(code)}</b><span>${esc(RARITY[code] || '')}</span></button>`;
  }).join('');
  let tagButtonText;
  if (!tagFilter.length) tagButtonText = 'Любой тег';
  else if (tagFilter.length === 1) tagButtonText = `[${tagFilter[0]}]`;
  else tagButtonText = `${tagFilter.length} ${plural(tagFilter.length, 'тег', 'тега', 'тегов')}`;
  const tagButtonTitle = tagFilter.length
    ? `Выбрано: ${tagFilter.map((tag) => `[${tag}]`).join(', ')}`
    : 'Теги не выбраны — показать все';
  const tagPanel = availableTags.length
    ? availableTags.map((tag, index) => {
        const on = tagFilter.includes(tag);
        return `<label class="inv-multi-opt"><input type="checkbox" id="usageTag${index}" data-usage-tag="${esc(tag)}" data-usage-focus="tag-${index}"${on ? ' checked' : ''}><span>[${esc(tag)}]</span></label>`;
      }).join('')
    : '<span class="where-meta">Нет тегов.</span>';
  const tagsHTML = availableTags.length
    ? `<div class="inv-multi usage-tags${stateNow.tagsOpen ? ' open' : ''}${tagFilter.length ? ' has-sel' : ''}">
        <button class="inv-filter inv-multi-btn" type="button" data-usage-tag-toggle data-usage-focus="tag-toggle" aria-haspopup="true" aria-expanded="${stateNow.tagsOpen ? 'true' : 'false'}" title="${esc(tagButtonTitle)}">
          <span class="inv-filter-label">Теги:</span>
          <span class="inv-multi-value">${esc(tagButtonText)}</span>
          <span class="inv-multi-caret" aria-hidden="true">▾</span>
        </button>
        <div class="inv-multi-panel"${stateNow.tagsOpen ? '' : ' hidden'} role="group" aria-label="Фильтр по тегам">
          <div class="inv-multi-head">
            <span>Можно выбрать несколько</span>
            <button class="inv-multi-clear" type="button" data-usage-tag-clear${tagFilter.length ? '' : ' disabled'}>Сбросить</button>
          </div>
          <div class="inv-multi-list">${tagPanel}</div>
        </div>
      </div>`
    : '';
  const hasFilters = rarityFilter.length > 0 || tagFilter.length > 0;

  let notice = '';
  if (loadingCatalog) {
    notice = '<div class="usage-note">Загружаем каталог рецептов…</div>';
  } else if (catalogError) {
    notice = `<div class="usage-note warn">Каталог рецептов недоступен (${esc(catalogState.error)}). Показаны только рецепты из чек-листа.<button class="usage-retry" type="button" data-usage-reload>Повторить</button></div>`;
  }

  const metaParts = [
    `${fmt(all.length)} ${plural(all.length, 'рецепт', 'рецепта', 'рецептов')}`,
    `в чек-листе: ${fmt(inChecklistCount)}`
  ];
  if (filtered.length !== all.length) metaParts.push(`показано: ${fmt(filtered.length)}`);
  if (loadingCatalog) metaParts.push('каталог загружается');

  let listHTML;
  if (!filtered.length) {
    if (!all.length && loadingCatalog) {
      listHTML = '<div class="usage-empty">Загружаем рецепты каталога…</div>';
    } else if (!all.length) {
      listHTML = '<div class="usage-empty">Этот ресурс пока не используется ни в одном рецепте.</div>';
    } else {
      listHTML = `<div class="usage-empty">Ничего не найдено по выбранным редкостям и тегам.${hasFilters ? '<br><button class="btn ghost small" type="button" data-usage-reset data-usage-focus="reset">Сбросить фильтры</button>' : ''}</div>`;
    }
  } else {
    listHTML = `<div class="usage-list">${filtered.map(resourceUsageRowHTML).join('')}</div>`;
  }

  const catalogButton = catalogState.loaded
    ? '<button class="btn ghost small" type="button" data-usage-catalog>Открыть в каталоге</button>'
    : '';

  return `<div class="modal-card usage-modal">
    <div class="modal-head">
      <h2>Где используется</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">
      <div class="usage-head">
        <span class="cat-icon" style="--cat:${info.color}">${catIcon(target.cat)}</span>
        <div class="usage-head-main">
          <div class="usage-head-title">${esc(target.name)}${target.rarity ? ` ${rarityBadgeHTML(target.rarity)}` : ''}</div>
          <div class="usage-head-meta">${esc(info.label)} · в инвентаре: <b>${fmt(have)}</b> шт.</div>
        </div>
      </div>
      <div class="inv-filters usage-filters">
        <div class="inv-chips" role="group" aria-label="Фильтр по редкости" title="Можно выбрать несколько редкостей">
          <span class="inv-filter-label">Редкость:</span>
          ${rarityChips}
        </div>
        ${tagsHTML}
        <button class="btn ghost small" type="button" data-usage-reset data-usage-focus="reset"${hasFilters ? '' : ' disabled'} title="Сбросить фильтры">Сбросить</button>
      </div>
      <div class="usage-meta">${metaParts.map(esc).join(' · ')}</div>
      ${notice}
      ${listHTML}
    </div>
    <div class="modal-foot">
      ${catalogButton}
      <span class="spacer"></span>
      <button class="btn ghost" type="button" data-close>Закрыть</button>
    </div>
  </div>`;
}

function renderUsageModal(options) {
  if (!usageState || !modal.open) return;
  const opts = options || {};
  const body = modal.querySelector('.modal-body');
  const scroll = opts.keepScroll && body ? body.scrollTop : 0;
  let focusKey = opts.focusKey || '';
  if (!focusKey) {
    const active = document.activeElement;
    if (active && modal.contains(active) && active.dataset) focusKey = active.dataset.usageFocus || '';
  }
  modal.innerHTML = usageModalHTML();
  const nextBody = modal.querySelector('.modal-body');
  if (nextBody && opts.keepScroll) nextBody.scrollTop = scroll;
  if (focusKey) {
    const target = Array.prototype.slice.call(modal.querySelectorAll('[data-usage-focus]'))
      .find((el) => el.dataset.usageFocus === focusKey);
    if (target) {
      try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
    }
  }
}

function loadUsageCatalog(key) {
  if (!usageState) return;
  usageState.loading = true;
  const done = () => {
    if (!usageState || usageState.target.key !== key) return;
    usageState.loading = false;
    if (modal.open) renderUsageModal({ keepScroll: true });
  };
  loadCatalog().then(done).catch(done);
}

function openResourceUsage(key) {
  const entry = inventoryEntries(countedRecipes()).find((item) => item.key === key);
  if (!entry) return;
  usageState = {
    target: entry,
    rarityFilter: [],
    tagFilter: [],
    tagsOpen: false,
    expanded: new Set(),
    loading: !catalogState.loaded
  };
  openModal(usageModalHTML());
  if (!catalogState.loaded) loadUsageCatalog(entry.key);
}

function inventoryEntryHTML(entry, activeLocations) {
  const iconCat = INVENTORY_ACTIVITY_ICONS[entry.activity] || 'Other';
  const info = catInfo(iconCat);
  const have = invAmount(entry.key);
  const need = entry.need;
  const done = need > 0 && have >= need;
  const activeLocs = Array.isArray(activeLocations)
    ? activeLocations
    : (activeLocations ? [activeLocations] : []);
  let where;
  if (entry.allLocations) {
    where = '<span class="inv-loc-all">Все локации</span>';
  } else if (entry.locations.length) {
    where = `<span class="inv-locs">${entry.locations.map((place) => (
      activeLocs.includes(place) ? `<span class="inv-loc-hit">${esc(place)}</span>` : esc(place)
    )).join(', ')}</span>`;
  } else {
    where = '<span class="inv-locs">нет данных в атласе</span>';
  }
  const stats = [`<span class="inv-tag">${esc(entry.activity)}</span>`];
  if (entry.inAtlas) {
    stats.push(`<span>Редкость: ${esc(entry.rarityWord)}</span>`);
    if (entry.chance) stats.push(`<span>Шанс: ${esc(entry.chance)}</span>`);
    if (entry.upto) stats.push(`<span>До: ${esc(entry.upto)} шт.</span>`);
    if (entry.stock) stats.push(`<span>Запас: ${esc(entry.stock)}</span>`);
  }
  const nums = need === 0
    ? `<b>${fmt(have)}</b> в запасе`
    : `<b>${fmt(have)}</b> / ${fmt(need)}`;
  const usageTitle = `Где используется ресурс «${entry.name}»`;
  const atlas = entry.inAtlas ? (CK.ATLAS || []).find((item) => item.key === entry.key) : null;
  const canMap = !!(atlas && CK.mapEntrySelectable(atlas));
  const mapLink = canMap
    ? `<button class="inv-map-link" type="button" data-map-resource="${esc(entry.key)}" title="Показать ресурс на карте">На карте</button>`
    : '';
  return `<div class="inv-row${done ? ' done' : ''}" data-key="${esc(entry.key)}" data-need="${need}">
    <button class="cat-icon inv-res-open" type="button" style="--cat:${info.color}" data-inv-resource="${esc(entry.key)}" title="${esc(usageTitle)}" aria-label="${esc(usageTitle)}">${catIcon(iconCat)}</button>
    <div class="inv-main">
      <div class="inv-name"><button class="inv-name-btn" type="button" data-inv-resource="${esc(entry.key)}" title="${esc(usageTitle)}">${esc(entry.name)}</button>${entry.rarity ? ` ${rarityBadgeHTML(entry.rarity)}` : ''}${mapLink}</div>
      <div class="inv-where"><span class="inv-where-label">Где искать:</span> ${where}</div>
      <div class="inv-stats">${stats.join('')}</div>
      <div class="inv-sub">${esc(inventoryStatusText(need, have))}</div>
      ${need > 0 ? `<div class="inv-bar"><i style="width:${pct(have, need)}%"></i></div>` : ''}
      ${inventoryRecipesHTML(entry)}
    </div>
    <div class="inv-counter">
      <div class="inv-steps" role="group" aria-label="Изменить запас «${esc(entry.name)}»">
        <button class="inv-step" type="button" data-inv-step="-10" data-key="${esc(entry.key)}" title="Минус 10" aria-label="Минус 10">−10</button>
        <button class="inv-step" type="button" data-inv-step="-1" data-key="${esc(entry.key)}" title="Минус 1" aria-label="Минус 1">−1</button>
        <button class="inv-step" type="button" data-inv-step="1" data-key="${esc(entry.key)}" title="Плюс 1" aria-label="Плюс 1">+1</button>
        <button class="inv-step" type="button" data-inv-step="10" data-key="${esc(entry.key)}" title="Плюс 10" aria-label="Плюс 10">+10</button>
      </div>
      <div class="inv-counter-row">
        <input class="inv-got" type="number" inputmode="numeric" min="0" max="${MAX_RESOURCE}" value="${have}" data-key="${esc(entry.key)}" aria-label="В запасе: ${esc(entry.name)}">
        <span class="inv-nums${need === 0 ? ' inv-nums-free' : ''}">${nums}</span>
      </div>
    </div>
  </div>`;
}

function inventoryGroupHTML(title, iconCat, items, activeLocations) {
  const info = catInfo(iconCat);
  return `<section class="sum-group">
    <h2 class="sum-group-head"><span class="cat-icon" style="--cat:${info.color}">${catIcon(iconCat)}</span>${esc(title)}<span class="count">${items.length}</span></h2>
    <div class="sum-card">${items.map((entry) => inventoryEntryHTML(entry, activeLocations)).join('')}</div>
  </section>`;
}

function inventoryMetaText(recipesCount, entriesCount, totalCount, need, got) {
  return [
    `${recipesCount} ${plural(recipesCount, 'рецепт', 'рецепта', 'рецептов')}`,
    `${entriesCount} ${plural(entriesCount, 'ресурс', 'ресурса', 'ресурсов')}${entriesCount !== totalCount ? ` из ${fmt(totalCount)}` : ''}`,
    `нужно ${fmt(need)} · есть ${fmt(got)}`
  ].join(' · ');
}

function normalizeInvQuick(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ');
}

function jumpToInventoryResource(raw) {
  const query = String(raw || '').trim();
  if (!query) return;
  const entries = inventoryEntries(countedRecipes());
  const q = normalizeInvQuick(query);
  const match = entries.find((entry) => normalizeInvQuick(entry.name) === q)
    || entries.find((entry) => normalizeInvQuick(entry.name).includes(q));
  if (!match) {
    toast(`Ресурс «${query}» не найден`);
    return;
  }
  const visible = filterInventoryEntries([match]);
  if (!visible.length) {
    state.invQuery = '';
    state.invHideEnough = false;
    state.invActivity = '';
    state.invRarity = [];
    state.invLocation = [];
    invLocOpen = false;
    saveState();
    renderInventory();
  }
  let row = Array.from(detail.querySelectorAll('.inv-row')).find((el) => el.dataset.key === match.key);
  if (!row) {
    renderInventory();
    row = Array.from(detail.querySelectorAll('.inv-row')).find((el) => el.dataset.key === match.key);
  }
  if (!row) {
    toast(`Ресурс «${match.name}» не найден в текущем списке`);
    return;
  }
  row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  row.classList.add('inv-jump-hit');
  setTimeout(() => row.classList.remove('inv-jump-hit'), 1600);
  const input = row.querySelector('.inv-got');
  if (input) {
    try { input.focus({ preventScroll: true }); } catch (err) { input.focus(); }
    try { input.select(); } catch (err) { /* ignore */ }
  }
}

function openChestModal() {
  const status = CK.chestStatusText ? CK.chestStatusText() : '';
  openModal(`<div class="modal-card chest-modal">
    <div class="modal-head">
      <h2>Содержимое сундука</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">
      <p class="hint">Вставьте список как в Showoff — количества попадут в инвентарь и будут меняться вместе с ним.</p>
      <textarea id="chestText" class="chest-text" spellcheck="false" placeholder="Все сундуки&#10;1. Сундук No2 · [Ore] Золото шутов [Д] x594&#10;2. Сундук No2 · [Ore] Титанит [Д] x240">${esc(state.chestText || '')}</textarea>
      <div class="chest-foot">
        <span class="chest-status" id="chestStatus">${esc(status)}</span>
        <span class="spacer"></span>
        <button class="btn ghost small" type="button" data-act="chestclear">Очистить текст</button>
        <button class="btn primary small" type="button" data-act="chestapply">Загрузить в инвентарь</button>
      </div>
    </div>
    <div class="modal-foot">
      <span class="spacer"></span>
      <button class="btn ghost" type="button" data-close>Закрыть</button>
    </div>
  </div>`);
  const area = $('#chestText', modal);
  if (area) {
    setTimeout(() => {
      try { area.focus(); } catch (err) { /* ignore */ }
    }, 30);
  }
}

function renderInventory() {
  const active = document.activeElement;
  const activeInside = !!(active && detail.contains(active));
  const activeId = activeInside && active.id ? active.id : '';
  const focusKey = activeInside && active.dataset ? (active.dataset.invFocus || '') : '';
  const keepFocus = activeId === 'invSearch';
  const keepCaret = keepFocus || activeId === 'chestText';
  const caret = keepCaret ? active.selectionStart : null;
  const chestScroll = activeId === 'chestText' ? active.scrollTop : 0;
  const prevPanelList = detail.querySelector('.inv-multi-list');
  const panelScroll = prevPanelList ? prevPanelList.scrollTop : 0;

  detail.dataset.recipeId = '';
  document.title = 'Инвентарь — Чек-лист';

  const recipes = countedRecipes();
  const allEntries = inventoryEntries(recipes);
  const entries = filterInventoryEntries(allEntries);
  const totalNeed = entries.reduce((sum, entry) => sum + entry.need, 0);
  const totalGot = entries.reduce((sum, entry) => sum + Math.min(invAmount(entry.key), entry.need), 0);
  const metaText = inventoryMetaText(recipes.length, entries.length, allEntries.length, totalNeed, totalGot);

  const rarities = state.invRarity;
  const locations = state.invLocation;
  const rarityColors = CK.RARITY_COLORS || {};
  const allLocations = CK.ATLAS_LOCATIONS || [];

  const activityOptions = ['<option value="">Все занятия</option>'].concat(
    (CK.ATLAS_ACTIVITIES || []).map((activity) => `<option value="${esc(activity)}"${activity === state.invActivity ? ' selected' : ''}>${esc(activity)}</option>`)
  ).join('');
  const rarityChips = invRarityOrder().map((code) => {
    const on = rarities.includes(code);
    const color = rarityColors[code] || '';
    return `<button class="inv-chip${on ? ' on' : ''}" type="button" data-inv-rarity="${esc(code)}" data-inv-focus="rarity-${esc(code)}" aria-pressed="${on}" title="${esc(RARITY[code] || code)}"${color ? ` style="--rc:${esc(color)}"` : ''}><b>${esc(code)}</b><span>${esc(RARITY[code] || '')}</span></button>`;
  }).join('');
  let locButtonText;
  if (!locations.length) locButtonText = 'Любая локация';
  else if (locations.length === 1) locButtonText = locations[0];
  else locButtonText = `${locations.length} ${plural(locations.length, 'локация', 'локации', 'локаций')}`;
  const locButtonTitle = locations.length ? `Выбрано: ${locations.join(', ')}` : 'Локации не выбраны — показать все';
  const locOptions = allLocations.map((place, index) => {
    const on = locations.includes(place);
    return `<label class="inv-multi-opt"><input type="checkbox" id="invLoc${index}" data-inv-loc="${esc(place)}" data-inv-focus="loc-${index}"${on ? ' checked' : ''}><span>${esc(place)}</span></label>`;
  }).join('');

  const quickNames = Array.from(new Set(allEntries.map((entry) => entry.name)))
    .sort((a, b) => a.localeCompare(b, 'ru'));
  const quickOptions = quickNames.map((name) => `<option value="${esc(name)}"></option>`).join('');
  const header = `<div class="detail-head inventory-head">
      <div class="kicker"><span>Инвентарь</span></div>
      <div class="title-row"><h1>Ресурсы и места добычи</h1></div>
      <div class="meta" data-inv-meta data-inv-total="${allEntries.length}">${esc(metaText)}</div>
      <div class="sum-controls">
        <div class="search-box sum-search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M16.5 16.5 21 21"></path></svg>
          <input id="invSearch" type="search" placeholder="Поиск: ресурс, локация, занятие, рецепт…" autocomplete="off" spellcheck="false" value="${esc(state.invQuery)}">
        </div>
        <div class="search-box inv-quick">
          <input id="invQuick" type="search" list="invQuickList" placeholder="Перейти к ресурсу…" autocomplete="off" spellcheck="false" aria-label="Быстрый переход к ресурсу">
          <datalist id="invQuickList">${quickOptions}</datalist>
        </div>
        <label class="sum-check"><input id="invHideEnough" type="checkbox"${state.invHideEnough ? ' checked' : ''}> Скрыть с достаточным количеством</label>
      </div>
      <div class="inv-filters">
        <select id="invActivity" class="inv-filter" aria-label="Фильтр по занятию" title="Занятие">${activityOptions}</select>
        <div class="inv-chips" role="group" aria-label="Фильтр по редкости" title="Можно выбрать несколько редкостей">
          <span class="inv-filter-label">Редкость:</span>
          ${rarityChips}
        </div>
        <div class="inv-multi${invLocOpen ? ' open' : ''}${locations.length ? ' has-sel' : ''}" data-inv-loc-wrap>
          <button class="inv-filter inv-multi-btn" type="button" data-inv-loc-toggle data-inv-focus="loc-toggle" aria-haspopup="true" aria-expanded="${invLocOpen}" title="${esc(locButtonTitle)}">
            <span class="inv-filter-label">Локации:</span>
            <span class="inv-multi-value">${esc(locButtonText)}</span>
            <span class="inv-multi-caret" aria-hidden="true">▾</span>
          </button>
          <div class="inv-multi-panel"${invLocOpen ? '' : ' hidden'} role="group" aria-label="Фильтр по локациям">
            <div class="inv-multi-head">
              <span>Можно выбрать несколько</span>
              <button class="inv-multi-clear" type="button" data-inv-loc-clear${locations.length ? '' : ' disabled'}>Сбросить</button>
            </div>
            <div class="inv-multi-list">${locOptions}</div>
          </div>
        </div>
        <button class="btn ghost small" type="button" data-act="invresetfilters" title="Сбросить все фильтры инвентаря">Сбросить</button>
      </div>
      <div class="sum-tools">
        <span class="sum-hint">Запас общий для всех рецептов: количество вводится один раз. Ресурсы из атласа справочника можно пополнять даже без рецептов.</span>
        <span class="spacer"></span>
        <button class="btn primary small" type="button" data-act="invcraft"${recipes.length ? '' : ' disabled'} title="Предпросмотр: сколько изделий можно сделать из текущего запаса инвентаря">Что можно сделать</button>
        <button class="btn ghost small" type="button" data-act="chestopen" title="Вставить список содержимого сундуков из Showoff">Сундук…</button>
        <button class="btn ghost small" type="button" data-act="invcopy"${entries.length ? '' : ' disabled'} title="Скопировать видимые ресурсы с запасом в инвентаре">Скопировать сводку</button>
        <button class="btn ghost small" type="button" data-act="invclear">Обнулить запас</button>
      </div>
    </div>`;

  let body;
  if (!allEntries.length) {
    body = summaryEmptyHTML(
      'Нет данных о ресурсах',
      'Не удалось прочитать атлас ресурсов из справочника. Пересоберите site-data.js.',
      ''
    );
  } else if (!entries.length) {
    body = summaryEmptyHTML(
      'Ничего не найдено',
      'Запрос или фильтры скрыли все ресурсы. Измените условия.',
      '<button class="btn ghost" type="button" data-act="invresetfilters">Сбросить фильтры</button>'
    );
  } else if (locations.length) {
    const single = locations.length === 1;
    const hits = sortInventoryEntries(entries.filter((entry) => (
      locations.some((loc) => entry.locations.includes(loc))
    )));
    const everywhere = sortInventoryEntries(entries.filter((entry) => (
      entry.allLocations && !locations.some((loc) => entry.locations.includes(loc))
    )));
    const title = single ? `В локации «${locations[0]}»` : `В выбранных локациях (${locations.length})`;
    body = [
      hits.length ? inventoryGroupHTML(title, 'Ore', hits, locations) : '',
      everywhere.length ? inventoryGroupHTML('Доступно во всех локациях', 'Other', everywhere, locations) : ''
    ].join('');
  } else {
    const order = (CK.ATLAS_ACTIVITIES || []).concat([INVENTORY_OUTSIDE]);
    body = order.map((activity) => {
      const items = sortInventoryEntries(entries.filter((entry) => entry.activity === activity));
      if (!items.length) return '';
      return inventoryGroupHTML(activity, INVENTORY_ACTIVITY_ICONS[activity] || 'Other', items, '');
    }).join('');
  }

  detail.innerHTML = header + body;

  if (focusKey) {
    const target = Array.prototype.slice.call(detail.querySelectorAll('[data-inv-focus]'))
      .find((el) => el.dataset.invFocus === focusKey);
    if (target) {
      try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
    }
  } else if (activeId) {
    const target = document.getElementById(activeId);
    if (target && detail.contains(target)) {
      try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
      if (keepCaret && caret != null) {
        try { target.setSelectionRange(caret, caret); } catch (err) { /* ignore */ }
      }
      if (activeId === 'chestText') target.scrollTop = chestScroll;
    }
  }
  if (invLocOpen) {
    const nextPanelList = detail.querySelector('.inv-multi-list');
    if (nextPanelList) nextPanelList.scrollTop = panelScroll;
  }
}

function refreshInventory() {
  if (state.view !== 'inventory') return;
  $$('.inv-row', detail).forEach((row) => {
    const key = row.dataset.key;
    const need = Number(row.dataset.need) || 0;
    const have = invAmount(key);
    const done = need > 0 && have >= need;
    row.classList.toggle('done', done);
    const sub = row.querySelector('.inv-sub');
    if (sub) sub.textContent = inventoryStatusText(need, have);
    const bar = row.querySelector('.inv-bar i');
    if (bar) bar.style.width = `${pct(have, need)}%`;
    const nums = row.querySelector('.inv-nums');
    if (nums) {
      nums.innerHTML = need === 0 ? `<b>${fmt(have)}</b> в запасе` : `<b>${fmt(have)}</b> / ${fmt(need)}`;
    }
    const input = row.querySelector('.inv-got');
    if (input) {
      if (document.activeElement !== input) input.value = have;
      input.max = MAX_RESOURCE;
    }
  });
  const meta = $('[data-inv-meta]', detail);
  if (meta) {
    const rows = $$('.inv-row', detail);
    let need = 0, got = 0;
    rows.forEach((row) => {
      const rowNeed = Number(row.dataset.need) || 0;
      const rowHave = invAmount(row.dataset.key);
      need += rowNeed;
      got += Math.min(rowHave, rowNeed);
    });
    const total = Number(meta.dataset.invTotal) || rows.length;
    const recipes = countedRecipes().length;
    meta.textContent = inventoryMetaText(recipes, rows.length, total, need, got);
  }
}

/* ---------- Предпросмотр: сколько можно сделать из инвентаря ---------- */
let craftPreviewState = null;

function maxUnitsForRequirement(base, have, mult) {
  const needBase = Math.max(0, Math.floor(Number(base) || 0));
  const amount = Math.max(0, Math.floor(Number(have) || 0));
  const factor = Number(mult) || 0;
  if (!needBase) return Infinity;
  if (factor <= 0) return Infinity;
  if (!amount) return 0;
  let lo = 0;
  let hi = Math.min(Number.MAX_SAFE_INTEGER, Math.floor(amount / (needBase * factor)) + 2);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const need = Math.max(0, Math.ceil(needBase * mid * factor - 1e-9));
    if (need <= amount) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function craftRequirementRows(recipe) {
  const map = new Map();
  const add = (key, name, cat, icon, base) => {
    const need = Math.max(0, Math.floor(Number(base) || 0));
    if (!key || need <= 0) return;
    const existing = map.get(key);
    if (existing) {
      existing.base += need;
      return;
    }
    map.set(key, {
      key,
      name: name || 'Ресурс',
      cat: CATS[cat] ? cat : 'Other',
      icon: icon || '',
      base: need
    });
  };
  if (recipe.ether > 0) add(etherKey(), 'Эфир', 'Ether', 'efir', recipe.ether);
  recipe.items.forEach((item) => add(itemKey(item), item.name, item.cat, item.icon, item.need));
  return [...map.values()];
}

function recipeCraftInfo(recipe) {
  const mult = craftMultiplier(recipe);
  const qty = normalizeQty(recipe && recipe.qty);
  const rows = craftRequirementRows(recipe).map((row) => {
    const have = invAmount(row.key);
    const perOne = mult > 0 ? Math.max(0, Math.ceil(row.base * mult - 1e-9)) : 0;
    return {
      ...row,
      have,
      perOne,
      max: maxUnitsForRequirement(row.base, have, mult)
    };
  });
  let max = Infinity;
  rows.forEach((row) => {
    if (row.max < max) max = row.max;
  });
  const unlimited = !Number.isFinite(max);
  rows.forEach((row) => {
    row.limiting = !unlimited && rows.length > 0 && row.max === max;
  });
  const bottleneck = rows.find((row) => row.limiting) || null;
  return {
    recipe,
    mult,
    qty,
    rows,
    max,
    unlimited,
    bottleneck,
    enoughPlan: unlimited || max >= qty,
    freeCraft: rows.length > 0 && mult <= 0,
    noRequirements: rows.length === 0
  };
}

function craftLimitSummary(info) {
  if (info.noRequirements) return 'рецепт не требует ресурсов';
  if (info.freeCraft) return 'бонус −100%: ресурсы не расходуются';
  if (info.unlimited) return 'можно создавать без ограничений';
  const b = info.bottleneck;
  if (!b) return '';
  const suffix = `есть ${fmt(b.have)}, нужно ${fmt(b.perOne)} на 1 шт.`;
  if (info.max <= 0) return `не хватает: ${b.name} — ${suffix}`;
  return `ограничивает: ${b.name} — ${suffix}`;
}

function craftBreakdownHTML(info, options) {
  const opts = options || {};
  let bonusNote;
  if (info.noRequirements) bonusNote = 'Рецепт не требует ресурсов — можно создавать без ограничений.';
  else if (info.mult <= 0) bonusNote = 'Бонус −100%: создание не расходует ресурсы.';
  else if (info.mult !== 1) bonusNote = `Расход на 1 шт. с учётом бонуса ${formatBonus(info.recipe.bonus)} (×${formatFactor(info.mult)}).`;
  else bonusNote = 'Расход указан на 1 шт.';
  const note = info.noRequirements ? bonusNote : `${bonusNote} В запасе учитывается общий инвентарь.`;
  const rows = info.rows.map((row) => {
    const cat = CATS[row.cat] ? row.cat : 'Other';
    const cInfo = catInfo(cat);
    const rarity = itemRarity(row);
    const reqText = info.mult <= 0 ? '0' : fmt(row.perOne);
    const maxText = Number.isFinite(row.max) ? `${fmt(row.max)} шт.` : '∞';
    const enoughOne = info.mult <= 0 || row.have >= row.perOne;
    const classes = ['craft-req'];
    if (row.limiting) classes.push('limit');
    if (!enoughOne) classes.push('lack');
    return `<div class="${classes.join(' ')}">
      <span class="cat-icon" style="--cat:${cInfo.color}">${catIcon(cat)}</span>
      <div class="craft-req-main">
        <div class="craft-req-name">${esc(row.name)}${rarity ? rarityBadgeHTML(rarity) : ''}${row.limiting ? '<span class="craft-limit-mark">ограничивает</span>' : ''}</div>
        <div class="craft-req-nums">
          <span>на 1 шт.: <b>${reqText}</b></span>
          <span>в запасе: <b>${fmt(row.have)}</b></span>
        </div>
      </div>
      <span class="craft-req-max${enoughOne ? ' ok' : ''}${row.limiting ? ' limit' : ''}" title="На сколько штук хватит этого ресурса">хватит на ${maxText}</span>
    </div>`;
  }).join('');
  return `<div class="craft-breakdown">
    <div class="craft-breakdown-note">${esc(note)}</div>
    ${rows ? `<div class="craft-req-list">${rows}</div>` : ''}
    ${opts.foot || ''}
  </div>`;
}

function craftRecipeKey(recipe) {
  return String(recipe && (recipe.id || recipe.key) || '');
}

function craftRecipeActionHTML(recipe) {
  if (recipe.id) {
    return `<button class="btn ghost small" type="button" data-craft-open="${esc(recipe.id)}">Открыть рецепт</button>`;
  }
  const existing = findRecipeMatch(recipe);
  if (existing) {
    return `<button class="btn ghost small" type="button" data-craft-open="${esc(existing.id)}">Открыть рецепт</button>`;
  }
  return `<button class="btn primary small" type="button" data-craft-add="${esc(recipe.key)}">＋ В чек-лист</button>`;
}

function craftRecipeRowHTML(info, expanded) {
  const recipe = info.recipe;
  const rowKey = craftRecipeKey(recipe);
  const can = info.unlimited || info.max > 0;
  const classes = ['craft-item'];
  if (can) classes.push('can');
  if (info.unlimited) classes.push('unlimited');
  if (expanded) classes.push('open');
  const countText = info.unlimited ? '∞' : `${fmt(info.max)} шт.`;
  const countTitle = info.unlimited
    ? 'Без ограничений по ресурсам'
    : 'Сколько изделий можно сделать из текущего запаса';
  const foot = `<div class="craft-breakdown-foot"><span class="spacer"></span>${craftRecipeActionHTML(recipe)}</div>`;
  return `<div class="${classes.join(' ')}" data-craft-key="${esc(rowKey)}">
    <button class="craft-toggle" type="button" data-craft-expand="${esc(rowKey)}" aria-expanded="${expanded ? 'true' : 'false'}" title="Показать расчёт по ресурсам">
      <span class="craft-caret" aria-hidden="true">▾</span>
      <span class="craft-item-main">
        <span class="craft-item-top">
          ${recipe.rarity ? rarityBadgeHTML(recipe.rarity) : ''}
          <span class="craft-num">№${esc(recipe.num)}</span>
          ${recipe.type ? `<span class="catalog-tag">[${esc(recipe.type)}]</span>` : ''}
          <span class="craft-item-title">${esc(recipe.title)}</span>
        </span>
        <span class="craft-item-sub">${esc(craftLimitSummary(info))}</span>
      </span>
      <span class="craft-item-count" title="${esc(countTitle)}">${countText}</span>
    </button>
    ${expanded ? craftBreakdownHTML(info, { foot }) : ''}
  </div>`;
}

function craftSingleHTML(info) {
  const recipe = info.recipe;
  const resultClass = info.unlimited ? 'unlimited' : (info.max > 0 ? 'can' : 'empty');
  const valueText = info.unlimited ? '∞' : `${fmt(info.max)} шт.`;
  let noteText;
  if (info.noRequirements) noteText = 'Рецепт не требует ресурсов — ограничений нет.';
  else if (info.freeCraft) noteText = 'Бонус создания −100%: ресурсы не расходуются.';
  else if (!recipe.id) {
    const summary = craftLimitSummary(info);
    noteText = summary
      ? `${summary.charAt(0).toUpperCase()}${summary.slice(1)}${/[.!?]$/.test(summary) ? '' : '.'}`
      : 'Недостаточно данных для расчёта.';
  } else if (info.max <= 0) noteText = `Для плана (${fmt(info.qty)} шт.) не хватает ресурсов.`;
  else if (info.enoughPlan) noteText = `Для плана (${fmt(info.qty)} шт.) запаса достаточно.`;
  else noteText = `Для плана (${fmt(info.qty)} шт.) запаса пока не хватает.`;
  const noteClass = info.unlimited || info.enoughPlan ? '' : ' warn';
  return `<div class="craft-preview-head">
      ${recipe.rarity ? rarityBadgeHTML(recipe.rarity) : ''}
      <span class="craft-num">№${esc(recipe.num)}</span>
      ${recipe.type ? `<span class="catalog-tag">[${esc(recipe.type)}]</span>` : ''}
      <span class="craft-preview-title">${esc(recipe.title)}</span>
    </div>
    <div class="craft-result ${resultClass}">
      <div class="craft-result-label">Из текущего запаса инвентаря можно сделать</div>
      <div class="craft-result-value">${valueText}</div>
      <div class="craft-result-note${noteClass}">${esc(noteText)}</div>
    </div>
    ${craftBreakdownHTML(info)}`;
}

function craftPreviewSingleRecipe() {
  if (!craftPreviewState) return null;
  if (craftPreviewState.source === 'catalog') {
    return catalogState.byKey.get(craftPreviewState.recipeRef || '') || null;
  }
  return state.recipes.find((item) => item.id === craftPreviewState.recipeRef) || null;
}

function craftPreviewModalHTML() {
  if (!craftPreviewState) return '';
  if (craftPreviewState.mode === 'single') {
    const recipe = craftPreviewSingleRecipe();
    if (!recipe) return '';
    const info = recipeCraftInfo(recipe);
    const catalogAction = recipe.id ? '' : craftRecipeActionHTML(recipe);
    return `<div class="modal-card craft-modal">
      <div class="modal-head">
        <h2>Сколько можно сделать</h2>
        <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
      </div>
      <div class="modal-body">${craftSingleHTML(info)}</div>
      <div class="modal-foot">
        <button class="btn ghost small" type="button" data-craft-inventory>Открыть инвентарь</button>
        ${catalogAction}
        <span class="spacer"></span>
        <button class="btn ghost" type="button" data-close>Закрыть</button>
      </div>
    </div>`;
  }

  const isCatalog = craftPreviewState.source === 'catalog';
  const recipes = isCatalog ? filteredCatalogRecipes() : countedRecipes();
  const infos = recipes.map(recipeCraftInfo);
  const canCount = infos.filter((info) => info.unlimited || info.max > 0).length;
  let body;
  if (isCatalog) {
    if (!catalogState.loaded) {
      body = '<div class="usage-empty">Каталог ещё не загружен. Откройте вкладку «Каталог» и повторите попытку.</div>';
    } else if (!catalogState.recipes.length) {
      body = '<div class="usage-empty">Каталог пуст — в файлах рецептов нет ни одной записи.</div>';
    } else if (!recipes.length) {
      body = '<div class="usage-empty">Среди найденных рецептов каталога ничего нет. Измените поиск или фильтры.</div>';
    } else {
      const rows = infos.map((info) => craftRecipeRowHTML(info, craftPreviewState.expanded.has(craftRecipeKey(info.recipe)))).join('');
      body = `<p class="hint">Расчёт по текущему запасу инвентаря для найденных рецептов каталога (с учётом поиска и фильтров). Каждый рецепт считается отдельно — ресурсы не списываются между рецептами.</p>
        <div class="craft-summary">
          <span>Рецептов: <b>${fmt(recipes.length)}</b></span>
          <span>Можно сделать: <b>${fmt(canCount)}</b></span>
          <span>Пока не хватает: <b>${fmt(recipes.length - canCount)}</b></span>
        </div>
        <div class="craft-list">${rows}</div>`;
    }
  } else if (!state.recipes.length) {
    body = '<div class="usage-empty">В чек-листе пока нет рецептов. Добавьте рецепты, чтобы увидеть расчёт.</div>';
  } else if (!recipes.length) {
    body = '<div class="usage-empty">Все рецепты исключены из расчётов. Верните их, чтобы увидеть предпросмотр.</div>';
  } else {
    const rows = infos.map((info) => craftRecipeRowHTML(info, craftPreviewState.expanded.has(craftRecipeKey(info.recipe)))).join('');
    body = `<p class="hint">Расчёт по текущему запасу инвентаря с учётом количества и бонуса создания в каждом рецепте. Каждый рецепт считается отдельно — ресурсы не списываются между рецептами.</p>
      <div class="craft-summary">
        <span>Рецептов: <b>${fmt(recipes.length)}</b></span>
        <span>Можно сделать: <b>${fmt(canCount)}</b></span>
        <span>Пока не хватает: <b>${fmt(recipes.length - canCount)}</b></span>
      </div>
      <div class="craft-list">${rows}</div>`;
  }
  return `<div class="modal-card craft-modal">
    <div class="modal-head">
      <h2>${isCatalog ? 'Что можно сделать в каталоге' : 'Что можно сделать'}</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">${body}</div>
    <div class="modal-foot">
      <span class="spacer"></span>
      <button class="btn ghost" type="button" data-close>Закрыть</button>
    </div>
  </div>`;
}

function renderCraftPreviewModal(options) {
  if (!craftPreviewState || !modal.open) return;
  const opts = options || {};
  const body = modal.querySelector('.modal-body');
  const scroll = opts.keepScroll && body ? body.scrollTop : 0;
  modal.innerHTML = craftPreviewModalHTML();
  const nextBody = modal.querySelector('.modal-body');
  if (nextBody && opts.keepScroll) nextBody.scrollTop = scroll;
  if (opts.focusExpand) {
    const target = Array.prototype.slice.call(modal.querySelectorAll('[data-craft-expand]'))
      .find((el) => el.dataset.craftExpand === opts.focusExpand);
    if (target) {
      try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
    }
  }
}

function openCraftPreview(recipeRef, options) {
  const opts = options || {};
  const source = opts.source === 'catalog' ? 'catalog' : 'checklist';
  const single = recipeRef
    ? (source === 'catalog'
      ? catalogState.byKey.get(recipeRef) || null
      : state.recipes.find((recipe) => recipe.id === recipeRef) || null)
    : null;
  if (recipeRef && !single) return;
  craftPreviewState = {
    source,
    mode: single ? 'single' : (source === 'catalog' ? 'catalog' : 'all'),
    recipeRef: single ? (source === 'catalog' ? single.key : single.id) : '',
    expanded: new Set()
  };
  openModal(craftPreviewModalHTML());
}

/* ---------- Каталог рецептов ---------- */
function catalogRarityOrder() {
  return CK.ATLAS_RARITY_ORDER || Object.keys(RARITY);
}

function checklistRecipeKey(recipe) {
  return `${Math.max(0, Math.floor(Number(recipe && recipe.num) || 0))}|${recipeTitleKey(recipe && recipe.title)}`;
}

function sortCatalogRecipes(list) {
  const order = catalogRarityOrder();
  return list.slice().sort((a, b) => {
    const ra = order.indexOf(a.rarity);
    const rb = order.indexOf(b.rarity);
    return (ra === -1 ? 99 : ra) - (rb === -1 ? 99 : rb)
      || a.num - b.num
      || a.title.localeCompare(b.title, 'ru');
  });
}

function catalogMatchesQuery(recipe, query) {
  const terms = searchTerms(query);
  if (!terms.length) return true;
  const haystack = [
    'рецепт', recipe.num, recipe.title, recipe.type,
    recipe.type ? `[${recipe.type}]` : '',
    recipe.rarity, RARITY[recipe.rarity] || '',
    ...recipe.items.map((item) => item.name),
    ...recipe.items.map((item) => catInfo(item.cat).label),
    ...recipe.items.map((item) => rarityLabel(itemRarity(item)))
  ].join(' ');
  return textMatchesTerms(haystack, terms);
}

function filteredCatalogRecipes() {
  const rarities = state.catalogRarity || [];
  const tags = state.catalogTags || [];
  return sortCatalogRecipes(catalogState.recipes.filter((recipe) => {
    if (rarities.length && !rarities.includes(recipe.rarity)) return false;
    if (tags.length && !tags.includes(recipe.type)) return false;
    if (!catalogMatchesQuery(recipe, state.catalogQuery)) return false;
    return true;
  }));
}

function catalogMetaText(found, total, shown) {
  const base = `${fmt(found)} ${plural(found, 'рецепт', 'рецепта', 'рецептов')}${found !== total ? ` из ${fmt(total)}` : ''}`;
  if (shown < found) return `${base} · показано ${fmt(shown)}`;
  return base;
}

function catalogItemRelatedCount(item) {
  const parts = splitName(item.name);
  const baseLower = (parts.base || item.name || '').trim().toLowerCase();
  if (!baseLower) return 0;
  return catalogState.recipes.filter((recipe) => recipe.items.some((other) => {
    const otherParts = splitName(other.name);
    return (otherParts.base || other.name || '').trim().toLowerCase() === baseLower;
  })).length;
}

function openCatalogItem(recipeKey, itemIndex) {
  const recipe = catalogState.byKey.get(recipeKey || '');
  if (!recipe) return;
  const item = recipe.items[Number(itemIndex)];
  if (!item) return;

  const cat = CATS[item.cat] ? item.cat : 'Other';
  const parts = splitName(item.name);
  const baseName = (parts.base || item.name || 'Ресурс').trim();
  const atlasEntry = CK.atlasEntryForItem ? CK.atlasEntryForItem(item) : null;
  const rarity = atlasEntry ? atlasEntry.rarity : itemRarity(item);
  const info = catInfo(atlasEntry && CATS[atlasEntry.cat] ? atlasEntry.cat : cat);
  const have = invAmount(itemKey(item));
  const related = catalogItemRelatedCount(item);
  const mapButton = atlasEntry && CK.mapEntrySelectable && CK.mapEntrySelectable(atlasEntry)
    ? `<button class="btn ghost" type="button" data-map-pick="${esc(atlasEntry.key)}">Показать на карте</button>`
    : '';
  const atlasRows = atlasEntry
    ? `<div class="where-row"><span>Занятие</span><span>${esc(atlasEntry.activity)}</span></div>
       <div class="where-row"><span>Места добычи</span><span>${atlasEntry.allLocations ? 'Все локации' : (atlasEntry.locations.length ? atlasEntry.locations.join(', ') : 'нет данных')}</span></div>
       ${atlasEntry.chance ? `<div class="where-row"><span>Шанс</span><span>${esc(atlasEntry.chance)}</span></div>` : ''}
       ${atlasEntry.upto ? `<div class="where-row"><span>До</span><span>${esc(atlasEntry.upto)}</span></div>` : ''}
       ${atlasEntry.stock ? `<div class="where-row"><span>Запас</span><span>${esc(atlasEntry.stock)}</span></div>` : ''}`
    : '<div class="where-meta">Для этого ресурса нет данных из справочника.</div>';
  const bodyHTML = `<div class="where-body">
      <div class="where-row"><span>Категория</span><span>${esc(info.label)}</span></div>
      <div class="where-row"><span>Редкость</span><span>${rarity ? `${rarityBadgeHTML(rarity)} ${esc(rarityLabel(rarity) || '')}` : '—'}</span></div>
      ${atlasRows}
      <div class="where-row"><span>В инвентаре</span><span><b>${fmt(have)}</b> шт.</span></div>
      <div class="where-row"><span>Нужно в рецепте</span><span>×${fmt(item.need)}${parts.note ? ` · ${esc(parts.note)}` : ''}</span></div>
      <div class="where-row"><span>Рецептов в каталоге</span><span>${fmt(related)}</span></div>
    </div>`;
  openModal(`<div class="modal-card">
    <div class="modal-head">
      <h2>${esc(baseName)}</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">${bodyHTML}</div>
    <div class="modal-foot">
      ${mapButton}
      <button class="btn ghost" type="button" data-catalog-item-recipes="${esc(baseName)}"${related ? '' : ' disabled'}>Рецепты с этим ресурсом</button>
      <span class="spacer"></span>
      <button class="btn ghost" type="button" data-close>Закрыть</button>
    </div>
  </div>`);
}

function catalogCraftButtonHTML(recipe) {
  const info = recipeCraftInfo(recipe);
  const can = info.unlimited || info.max > 0;
  const classes = ['catalog-craft'];
  if (can) classes.push('can');
  if (info.unlimited) classes.push('unlimited');
  const countText = info.unlimited ? '∞' : `${fmt(info.max)} шт.`;
  const title = info.unlimited
    ? 'Без ограничений по ресурсам — открыть расчёт'
    : 'Сколько изделий можно сделать из текущего запаса — открыть расчёт';
  return `<button class="${classes.join(' ')}" type="button" data-catalog-craft="${esc(recipe.key)}" title="${esc(title)}">
    <span>Можно сделать:</span> <b>${countText}</b>
  </button>`;
}

function catalogRecipeCardHTML(recipe, existingKeys) {
  const inChecklist = existingKeys.has(checklistRecipeKey(recipe));
  const craftBtn = catalogCraftButtonHTML(recipe);
  const items = recipe.items.map((item, idx) => {
    const info = catInfo(item.cat);
    const rarity = itemRarity(item);
    return `<button class="catalog-item" type="button" data-catalog-item="${esc(recipe.key)}" data-item-idx="${idx}" title="${esc(info.label)} — нажмите, чтобы узнать подробнее">
      <span class="catalog-item-cat" style="--cat:${info.color}">${catIcon(item.cat)}</span>
      <span class="catalog-item-name">${esc(item.name)}</span>
      ${rarity ? rarityBadgeHTML(rarity) : ''}
      <b class="catalog-item-need">×${fmt(item.need)}</b>
    </button>`;
  }).join('');
  const ether = recipe.ether > 0
    ? `<span class="catalog-item"><span class="catalog-item-name">Эфир</span><b class="catalog-item-need">×${fmt(recipe.ether)}</b></span>`
    : '';
  const addBtn = inChecklist
    ? '<button class="btn ghost small catalog-add" type="button" disabled>✓ В чек-листе</button>'
    : `<button class="btn primary small catalog-add" type="button" data-act="catalogadd" data-catalog-add="${esc(recipe.key)}" data-catalog-focus="add-${esc(recipe.key)}">＋ В чек-лист</button>`;
  return `<article class="catalog-card${inChecklist ? ' added' : ''}" data-catalog-key="${esc(recipe.key)}">
    <div class="catalog-top">
      <span class="catalog-num">№${esc(recipe.num)}</span>
      ${recipe.type ? `<span class="catalog-tag">[${esc(recipe.type)}]</span>` : ''}
      <span class="catalog-title">${highlightText(recipe.title, state.catalogQuery)}</span>
      ${recipe.rarity ? rarityBadgeHTML(recipe.rarity) : ''}
      ${addBtn}
    </div>
    <div class="catalog-items">${items || ether ? `${items}${ether}` : '<span class="catalog-item catalog-item-empty">Без ингредиентов</span>'}</div>
    <div class="catalog-foot">${craftBtn}</div>
  </article>`;
}

function catalogGroupHTML(rarity, recipes, existingKeys, missingCount, totalCount) {
  const label = RARITY[rarity] || '';
  const color = (CK.RARITY_COLORS || {})[rarity] || 'var(--muted)';
  const missing = Number(missingCount) || 0;
  const total = totalCount == null ? recipes.length : totalCount;
  return `<section class="sum-group catalog-group">
    <h2 class="sum-group-head">
      <span class="rarity" style="--rar:${esc(color)}" title="${esc(label || 'Редкость')}">${esc(rarity)}</span>
      ${esc(label)}
      <span class="count">${fmt(total)}</span>
      <button class="btn ghost small catalog-group-add" type="button" data-act="catalogaddgroup" data-rarity="${esc(rarity)}"${missing ? '' : ' disabled'} title="Добавить в чек-лист все найденные рецепты этой редкости">＋ Добавить все (${fmt(missing)})</button>
    </h2>
    <div class="sum-card catalog-list">${recipes.map((recipe) => catalogRecipeCardHTML(recipe, existingKeys)).join('')}</div>
  </section>`;
}

function ensureCatalogLoaded() {
  if (catalogState.loaded || catalogState.loading || catalogState.error) return;
  loadCatalog().then(() => {
    const allowed = catalogState.tags || [];
    const cleaned = (state.catalogTags || []).filter((tag) => allowed.includes(tag));
    if (cleaned.length !== (state.catalogTags || []).length) {
      state.catalogTags = cleaned;
      saveState();
    }
    if (state.view === 'catalog') renderCatalog();
  }).catch(() => {
    if (state.view === 'catalog') renderCatalog();
  });
}

function addCatalogToChecklist(recipes) {
  let added = 0;
  recipes.forEach((recipe) => {
    if (!recipe || findRecipeMatch(recipe)) return;
    const incoming = normalizeIncoming(catalogToIncoming(recipe));
    if (!incoming) return;
    mergeImported(incoming);
    added += 1;
  });
  if (added) {
    syncAllFromInventory();
    saveState();
    updateBackupUI();
    renderList();
    if (state.view === 'catalog') renderCatalog();
    else if (state.view === 'inventory') renderInventory();
  }
  return added;
}

function teardownCatalogObserver() {
  if (catalogObserver) {
    catalogObserver.disconnect();
    catalogObserver = null;
  }
}

function observeCatalogSentinel() {
  teardownCatalogObserver();
  if (state.view !== 'catalog' || typeof IntersectionObserver !== 'function') return;
  const sentinel = detail.querySelector('[data-catalog-sentinel]');
  if (!sentinel) return;
  catalogObserver = new IntersectionObserver((entries) => {
    if (state.view !== 'catalog') return;
    if (!entries.some((entry) => entry.isIntersecting)) return;
    const found = filteredCatalogRecipes();
    if (catalogLimit >= found.length) {
      teardownCatalogObserver();
      return;
    }
    catalogLimit += CATALOG_PAGE;
    renderCatalog();
  }, { rootMargin: '600px 0px' });
  catalogObserver.observe(sentinel);
}

function renderCatalog() {
  teardownCatalogObserver();
  const active = document.activeElement;
  const activeInside = !!(active && detail.contains(active));
  const activeId = activeInside && active.id ? active.id : '';
  const focusKey = activeInside && active.dataset ? (active.dataset.catalogFocus || '') : '';
  const keepFocus = activeId === 'catalogSearch';
  const caret = keepFocus ? active.selectionStart : null;
  const prevPanelList = detail.querySelector('[data-catalog-tag-wrap] .inv-multi-list');
  const panelScroll = prevPanelList ? prevPanelList.scrollTop : 0;

  detail.dataset.recipeId = '';
  document.title = 'Каталог рецептов — Чек-лист';
  ensureCatalogLoaded();

  if (!catalogState.loaded) {
    const loading = catalogState.loading || !catalogState.error;
    const body = loading
      ? summaryEmptyHTML('Загрузка каталога…', 'Читаем файлы рецептов по редкостям.', '')
      : summaryEmptyHTML(
        'Не удалось загрузить каталог',
        `Файлы data/recipes/*.json не загрузились (${esc(catalogState.error)}). Откройте сайт через http-сервер: при открытии файла напрямую браузер блокирует загрузку JSON.`,
        '<button class="btn ghost" type="button" data-act="catalogreload">Повторить</button>'
      );
    detail.innerHTML = `<div class="detail-head catalog-head">
        <div class="kicker"><span>Каталог рецептов</span></div>
        <div class="title-row"><h1>Все рецепты</h1></div>
        <div class="meta">${loading ? 'Загрузка…' : 'Каталог недоступен'}</div>
      </div>${body}`;
    return;
  }

  const all = catalogState.recipes;
  const allTags = catalogState.tags || [];
  const activeRarities = state.catalogRarity || [];
  const activeTags = (state.catalogTags || []).filter((tag) => allTags.includes(tag));
  const found = filteredCatalogRecipes();
  const visible = found.slice(0, catalogLimit);
  const groups = [];
  visible.forEach((recipe) => {
    const last = groups[groups.length - 1];
    if (last && last.rarity === recipe.rarity) last.recipes.push(recipe);
    else groups.push({ rarity: recipe.rarity, recipes: [recipe] });
  });
  const existingKeys = new Set(state.recipes.map(checklistRecipeKey));
  const rarityTotals = new Map();
  const rarityMissing = new Map();
  found.forEach((recipe) => {
    rarityTotals.set(recipe.rarity, (rarityTotals.get(recipe.rarity) || 0) + 1);
    if (!existingKeys.has(checklistRecipeKey(recipe))) {
      rarityMissing.set(recipe.rarity, (rarityMissing.get(recipe.rarity) || 0) + 1);
    }
  });
  const rarityColors = CK.RARITY_COLORS || {};
  const rarityChips = catalogRarityOrder().map((code) => {
    const on = activeRarities.includes(code);
    const color = rarityColors[code] || '';
    return `<button class="inv-chip${on ? ' on' : ''}" type="button" data-catalog-rarity="${esc(code)}" data-catalog-focus="rarity-${esc(code)}" aria-pressed="${on}" title="${esc(RARITY[code] || code)}"${color ? ` style="--rc:${esc(color)}"` : ''}><b>${esc(code)}</b><span>${esc(RARITY[code] || '')}</span></button>`;
  }).join('');
  let tagButtonText;
  if (!activeTags.length) tagButtonText = 'Любой тег';
  else if (activeTags.length === 1) tagButtonText = `[${activeTags[0]}]`;
  else tagButtonText = `${activeTags.length} ${plural(activeTags.length, 'тег', 'тега', 'тегов')}`;
  const tagButtonTitle = activeTags.length
    ? `Выбрано: ${activeTags.map((tag) => `[${tag}]`).join(', ')}`
    : 'Теги не выбраны — показать все';
  const tagOptions = allTags.length
    ? allTags.map((tag, index) => {
        const on = activeTags.includes(tag);
        return `<label class="inv-multi-opt"><input type="checkbox" id="catalogTag${index}" data-catalog-tag="${esc(tag)}" data-catalog-focus="tag-${index}"${on ? ' checked' : ''}><span>[${esc(tag)}]</span></label>`;
      }).join('')
    : '<span class="where-meta">В каталоге нет тегов.</span>';

  const header = `<div class="detail-head catalog-head">
      <div class="kicker"><span>Каталог рецептов</span></div>
      <div class="title-row"><h1>Все рецепты</h1></div>
      <div class="meta" data-catalog-meta>${esc(catalogMetaText(found.length, all.length, visible.length))}</div>
      <div class="sum-controls">
        <div class="search-box sum-search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M16.5 16.5 21 21"></path></svg>
          <input id="catalogSearch" type="search" placeholder="Поиск: название, номер, ресурс, тег…" autocomplete="off" spellcheck="false" value="${esc(state.catalogQuery)}">
        </div>
        <button class="btn ghost small" type="button" data-act="catalogaddall"${found.length ? '' : ' disabled'} title="Добавить в чек-лист все рецепты, подходящие под фильтры">＋ Добавить найденные (${fmt(found.length)})</button>
      </div>
      <div class="inv-filters">
        <div class="inv-chips" role="group" aria-label="Фильтр по редкости" title="Можно выбрать несколько редкостей">
          <span class="inv-filter-label">Редкость:</span>
          ${rarityChips}
        </div>
        <div class="inv-multi catalog-tags-wrap${catalogTagsOpen ? ' open' : ''}${activeTags.length ? ' has-sel' : ''}" data-catalog-tag-wrap>
          <button class="inv-filter inv-multi-btn" type="button" data-catalog-tag-toggle data-catalog-focus="tag-toggle" aria-haspopup="true" aria-expanded="${catalogTagsOpen}" title="${esc(tagButtonTitle)}">
            <span class="inv-filter-label">Теги:</span>
            <span class="inv-multi-value">${esc(tagButtonText)}</span>
            <span class="inv-multi-caret" aria-hidden="true">▾</span>
          </button>
          <div class="inv-multi-panel"${catalogTagsOpen ? '' : ' hidden'} role="group" aria-label="Фильтр по тегам">
            <div class="inv-multi-head">
              <span>Можно выбрать несколько</span>
              <button class="inv-multi-clear" type="button" data-catalog-tag-clear${activeTags.length ? '' : ' disabled'}>Сбросить</button>
            </div>
            <div class="inv-multi-list">${tagOptions}</div>
          </div>
        </div>
        <button class="btn ghost small" type="button" data-act="catalogresetfilters" title="Сбросить все фильтры каталога">Сбросить</button>
      </div>
      <div class="sum-tools">
        <button class="btn ghost small" type="button" data-act="catalogcraft"${found.length ? '' : ' disabled'} title="Показать, сколько рецептов из найденных можно сделать из текущего запаса инвентаря">Что можно сделать</button>
        <span class="sum-hint">Рецепты из каталога добавляются в список «Рецепты» и сохраняются в этом браузере.</span>
      </div>
    </div>`;

  let body;
  if (!all.length) {
    body = summaryEmptyHTML(
      'Каталог пуст',
      'В файлах data/recipes/*.json нет ни одного рецепта. Пересоберите их из локальных выгрузок.',
      ''
    );
  } else if (!found.length) {
    body = summaryEmptyHTML(
      'Ничего не найдено',
      'Запрос или фильтры скрыли все рецепты. Измените условия.',
      '<button class="btn ghost" type="button" data-act="catalogresetfilters">Сбросить фильтры</button>'
    );
  } else {
    body = groups.map((group) => catalogGroupHTML(
      group.rarity,
      group.recipes,
      existingKeys,
      rarityMissing.get(group.rarity) || 0,
      rarityTotals.get(group.rarity) || group.recipes.length
    )).join('');
    if (visible.length < found.length) {
      const rest = found.length - visible.length;
      if (typeof IntersectionObserver === 'function') {
        body += '<div class="catalog-more" data-catalog-sentinel aria-hidden="true"><span class="catalog-more-hint">Загружаем ещё…</span></div>';
      } else {
        body += `<div class="catalog-more"><button class="btn ghost" type="button" data-act="catalogmore">Показать ещё ${fmt(Math.min(CATALOG_PAGE, rest))}</button></div>`;
      }
    }
  }

  detail.innerHTML = header + body;
  observeCatalogSentinel();

  if (focusKey) {
    const target = Array.prototype.slice.call(detail.querySelectorAll('[data-catalog-focus]'))
      .find((el) => el.dataset.catalogFocus === focusKey);
    if (target) {
      try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
    }
  } else if (activeId) {
    const target = document.getElementById(activeId);
    if (target && detail.contains(target)) {
      try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
      if (keepFocus && caret != null) {
        try { target.setSelectionRange(caret, caret); } catch (err) { /* ignore */ }
      }
    }
  }
  const nextPanelList = detail.querySelector('[data-catalog-tag-wrap] .inv-multi-list');
  if (nextPanelList) nextPanelList.scrollTop = panelScroll;
}

/* ---------- Карта мира ---------- */
const MAP_BADGE_LIMIT = 9;

function mapChanceText(entry) {
  return entry && entry.chance ? String(entry.chance).trim() : '';
}

function mapRarityText(code) {
  if (!code) return '';
  return rarityLabel(code) || String(code);
}

function mapRarityColor(code) {
  return (CK.RARITY_COLORS || {})[code] || '';
}

function mapChanceHTML(entry, extraClass) {
  const chance = mapChanceText(entry);
  if (!chance) return '';
  const cls = extraClass ? `map-chance ${extraClass}` : 'map-chance';
  return `<span class="${cls}" title="Шанс выпадения: ${esc(chance)}" aria-label="Шанс выпадения: ${esc(chance)}">${esc(chance)}</span>`;
}

function mapRarityHTML(code, extraClass) {
  const name = mapRarityText(code);
  if (!name) return '';
  const color = mapRarityColor(code) || 'var(--muted)';
  const cls = extraClass ? `map-rarity ${extraClass}` : 'map-rarity';
  return `<span class="${cls}" style="--rar:${esc(color)}" title="Редкость: ${esc(name)}" aria-label="Редкость: ${esc(name)}">${esc(name)}</span>`;
}

function mapSelectableAtlas() {
  return (CK.ATLAS || []).filter((entry) => CK.mapEntrySelectable(entry));
}

function mapSelectedList() {
  const raw = Array.isArray(state.mapSelected) ? state.mapSelected : [];
  const selectable = new Set(mapSelectableAtlas().map((entry) => entry.key));
  const seen = new Set();
  return raw.filter((key) => {
    if (typeof key !== 'string' || seen.has(key) || !selectable.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function mapResourceKeysForRecipes(recipes) {
  const selectable = new Set(mapSelectableAtlas().map((entry) => entry.key));
  return aggregateResources(recipes)
    .map((entry) => entry.key)
    .filter((key) => selectable.has(key));
}

function addMapResources(keys) {
  const current = mapSelectedList();
  const existing = new Set(current);
  let added = 0;
  (keys || []).forEach((key) => {
    if (!key || existing.has(key)) return;
    existing.add(key);
    current.push(key);
    added += 1;
  });
  if (added) {
    state.mapSelected = current;
    saveState();
    renderMap({ preserveScroll: true });
  }
  return added;
}

function mapSelectedItems() {
  const byKey = new Map((CK.ATLAS || []).map((entry) => [entry.key, entry]));
  const out = [];
  const seen = new Set();
  mapSelectedList().forEach((key) => {
    if (seen.has(key)) return;
    const entry = byKey.get(key);
    if (!entry) return;
    seen.add(key);
    out.push({ key, entry, num: out.length + 1, color: CK.mapResourceColor(out.length) });
  });
  return out;
}

function mapMatchesByHex(selected) {
  const result = new Map();
  (CK.MAP_LOCATIONS || []).forEach((hex) => {
    result.set(hex.id, selected.filter((item) => CK.mapEntryInHex(item.entry, hex)));
  });
  return result;
}

function mapRouteList() {
  if (CK.mapNormalizeRoute) return CK.mapNormalizeRoute(state.mapRoute);
  const allowed = new Set((CK.MAP_LOCATIONS || []).map((hex) => hex.id));
  return (Array.isArray(state.mapRoute) ? state.mapRoute : [])
    .filter((id) => typeof id === 'string' && allowed.has(id))
    .slice(0, 500);
}

function mapRouteLocationIds(route) {
  return (route || []).filter((entry) => typeof entry === 'string');
}

function mapRouteLastLocation(route) {
  const list = route || [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (typeof list[i] === 'string') return list[i];
  }
  return '';
}

function mapHexName(id) {
  const hex = (CK.MAP_LOCATIONS || []).find((item) => item.id === id);
  return hex ? hex.name : id;
}

function mapRouteMoves(route) {
  return Math.max(0, mapRouteLocationIds(route).length - 1);
}

function mapRouteByHex(route) {
  const byId = new Map((CK.MAP_LOCATIONS || []).map((hex) => [hex.id, hex]));
  return mapRouteLocationIds(route).map((id) => byId.get(id)).filter(Boolean);
}

function mapRouteCalc(route) {
  return CK.mapRouteCalc(route, state.mapRouteAttr, state.mapRouteFatigue);
}

function mapRouteEventsByHex(route) {
  const result = new Map();
  let current = '';
  (route || []).forEach((entry) => {
    if (typeof entry === 'string') {
      current = entry;
      return;
    }
    if (!current || !entry) return;
    if (!result.has(current)) result.set(current, { breaks: 0, rests: 0 });
    const item = result.get(current);
    if (entry.type === 'break') item.breaks += 1;
    else if (entry.type === 'rest') item.rests += 1;
  });
  return result;
}

function mapRouteAffected(selected, route) {
  const hexes = mapRouteByHex(route);
  return (selected || []).map((item) => {
    let count = 0;
    hexes.forEach((hex) => {
      if (CK.mapEntryInHex(item.entry, hex)) count += 1;
    });
    return { item, count };
  });
}

function mapRouteSegments(route) {
  const geo = CK.MAP_GEOMETRY;
  const segments = [];
  let lastId = '';
  (route || []).forEach((entry) => {
    if (typeof entry !== 'string') return;
    if (lastId && lastId !== entry) {
      const from = geo.positions[lastId];
      const to = geo.positions[entry];
      if (from && to) segments.push({ from, to });
    }
    lastId = entry;
  });
  return segments;
}

function mapRouteLinesHTML(route) {
  const segments = mapRouteSegments(route || []);
  if (!segments.length) return '';
  return `<g class="map-route-lines" pointer-events="none">${segments.map(({ from, to }) => (
    `<line class="map-route-seg" x1="${from.x.toFixed(1)}" y1="${from.y.toFixed(1)}" x2="${to.x.toFixed(1)}" y2="${to.y.toFixed(1)}"/>`
  )).join('')}</g>`;
}

function mapRouteArrowEdges(route) {
  const geo = CK.MAP_GEOMETRY;
  const ids = mapRouteLocationIds(route);
  const edges = [];
  const byKey = new Map();
  for (let i = 1; i < ids.length; i += 1) {
    const fromId = ids[i - 1];
    const toId = ids[i];
    if (!fromId || !toId || fromId === toId) continue;
    const from = geo.positions[fromId];
    const to = geo.positions[toId];
    if (!from || !to) continue;
    const key = `${fromId}>${toId}`;
    let edge = byKey.get(key);
    if (!edge) {
      edge = { key, fromId, toId, from, to, count: 0 };
      byKey.set(key, edge);
      edges.push(edge);
    }
    edge.count += 1;
  }
  edges.forEach((edge) => {
    edge.reverse = byKey.has(`${edge.toId}>${edge.fromId}`);
    const dx = edge.to.x - edge.from.x;
    const dy = edge.to.y - edge.from.y;
    const len = Math.hypot(dx, dy) || 1;
    edge.nx = -dy / len;
    edge.ny = dx / len;
    edge.mx = (edge.from.x + edge.to.x) / 2;
    edge.my = (edge.from.y + edge.to.y) / 2;
    edge.angle = Math.atan2(dy, dx) * 180 / Math.PI;
    const shift = edge.reverse ? 8 : 0;
    edge.arrowX = edge.mx + edge.nx * shift;
    edge.arrowY = edge.my + edge.ny * shift;
    const badgeDist = shift + 17;
    edge.badgeX = edge.mx + edge.nx * badgeDist;
    edge.badgeY = edge.my + edge.ny * badgeDist;
    edge.label = `×${edge.count}`;
    edge.badgeW = Math.max(18, edge.label.length * 6.5 + 10);
  });
  return edges;
}

function mapRouteArrowsHTML(route) {
  const edges = mapRouteArrowEdges(route || []);
  if (!edges.length) return '';
  return `<g class="map-route-arrows" pointer-events="none">${edges.map((edge) => (
    `<polygon class="map-route-arrow" points="-12,-8 12,0 -12,8" transform="translate(${edge.arrowX.toFixed(1)},${edge.arrowY.toFixed(1)}) rotate(${edge.angle.toFixed(1)})"/>` +
    `<g class="map-route-arrow-count" transform="translate(${edge.badgeX.toFixed(1)},${edge.badgeY.toFixed(1)})">` +
      `<rect x="${(-edge.badgeW / 2).toFixed(1)}" y="-8" width="${edge.badgeW.toFixed(1)}" height="16" rx="8"/>` +
      `<text y="0.5">${esc(edge.label)}</text></g>`
  )).join('')}</g>`;
}

function mapRouteMarkerPillHTML(pos, dx, label, cls) {
  if (!pos) return '';
  const width = Math.max(20, String(label).length * 7 + 10);
  const x = pos.x + dx;
  return `<g class="map-route-marker map-route-pill ${cls}" transform="translate(${x.toFixed(1)},${pos.y.toFixed(1)})">` +
    `<rect x="${(-width / 2).toFixed(1)}" y="-9" width="${width.toFixed(1)}" height="18" rx="9"/>` +
    `<text y="0.5">${esc(label)}</text></g>`;
}

function mapRouteEventMarkersHTML(route) {
  if (!route || !route.length) return '';
  const geo = CK.MAP_GEOMETRY;
  const events = mapRouteEventsByHex(route);
  const markers = [];
  events.forEach((item, hexId) => {
    const pos = geo.positions[hexId];
    if (!pos) return;
    if (item.breaks) {
      markers.push(mapRouteMarkerPillHTML(pos, -58, item.breaks > 1 ? `П×${item.breaks}` : 'П', 'is-break'));
    }
    if (item.rests) {
      markers.push(mapRouteMarkerPillHTML(pos, 58, item.rests > 1 ? `О×${item.rests}` : 'О', 'is-rest'));
    }
  });
  return markers.length ? `<g class="map-route-events" pointer-events="none">${markers.join('')}</g>` : '';
}

function mapRouteMarkersHTML(route) {
  const ids = mapRouteLocationIds(route);
  if (!ids.length) return '';
  const geo = CK.MAP_GEOMETRY;
  const startPos = geo.positions[ids[0]];
  const endPos = geo.positions[ids[ids.length - 1]];
  const markers = [];
  const marker = (pos, x, y, label) => {
    if (!pos) return '';
    return `<g class="map-route-marker" transform="translate(${(pos.x + x).toFixed(1)},${(pos.y + y).toFixed(1)})">` +
      `<circle r="11"/><text y="0.5">${label}</text></g>`;
  };
  markers.push(marker(startPos, -34, -34, 'С'));
  if (ids.length > 1) markers.push(marker(endPos, 34, -34, 'Ф'));
  return `<g class="map-route-markers" pointer-events="none">${markers.join('')}</g>${mapRouteEventMarkersHTML(route)}`;
}

function mapRouteStepsHTML(calc) {
  if (!calc.steps.length) return '';
  const rows = calc.steps.map((step) => {
    if (step.kind === 'start') {
      return `<li>Старт: ${esc(mapHexName(step.id))} · (+) ${fmt(step.fatigueBefore)}</li>`;
    }
    if (step.kind === 'move') {
      const routeText = `${esc(mapHexName(step.from))} → ${esc(mapHexName(step.to))}`;
      if (step.impossible) return `<li class="is-warn">${routeText}: переход невозможен ((+) 100)</li>`;
      return `<li>${routeText}: ${fmt(step.cost)} ЗС · (+) ${fmt(step.fatigueBefore)} → ${fmt(step.fatigueAfter)}</li>`;
    }
    if (step.kind === 'break') {
      return `<li>Перерыв в ${esc(mapHexName(step.id))}: 1 ч · (+) ${fmt(step.fatigueBefore)} → ${fmt(step.fatigueAfter)}</li>`;
    }
    if (step.kind === 'rest') {
      return step.available
        ? `<li>Отдых в ${esc(mapHexName(step.id))}: (+) ${fmt(step.fatigueBefore)} → 0</li>`
        : `<li class="is-warn">Отдых в ${esc(mapHexName(step.id))} недоступен: в запасе только 1 отдых, КД ещё ${fmt(step.restWait)} ч (после использования — ${fmt(CK.MAP_REST_HOURS || 6)} ч)</li>`;
    }
    return '';
  }).join('');
  return `<details class="map-route-steps"><summary>Расчёт по шагам</summary><ol>${rows}</ol></details>`;
}

function mapRouteSummaryHTML(selected, route) {
  const calc = mapRouteCalc(route);
  const stats = mapRouteAffected(selected, route);
  const affected = stats.filter((entry) => entry.count > 0).length;
  const restHours = CK.MAP_REST_HOURS || 6;
  const restTitle = calc.restReady
    ? `Отдых (в запасе 1): полностью сбрасывает накопление (+); после использования КД ${fmt(restHours)} ч`
    : `Отдых на КД ещё ${fmt(calc.restWait)} ч (в запасе только 1 отдых, после использования — КД ${fmt(restHours)} ч, 1 перерыв = 1 ч)`;
  const actions = route.length
    ? `<div class="map-route-actions">
        <button class="map-clear" type="button" data-act="maprouterest"${calc.restReady ? '' : ' disabled'} title="${esc(restTitle)}">Отдых</button>
        <button class="map-clear" type="button" data-act="maproutecopy" title="Скопировать маршрут текстом">Копировать</button>
        <button class="map-clear" type="button" data-act="maprouteundo" title="Убрать последний шаг маршрута">← Шаг назад</button>
        <button class="map-clear" type="button" data-act="maprouteclear" title="Очистить маршрут">Сбросить</button>
      </div>`
    : '';
  let resourcesHTML;
  if (!selected.length) {
    resourcesHTML = '<div class="map-route-empty">Выберите ресурсы в списке — здесь появится, сколько раз маршрут затронет каждый из них.</div>';
  } else if (!route.length) {
    resourcesHTML = '<div class="map-route-empty">Маршрут не проложен. Включите «Рисовать маршрут» и нажмите на гекс, чтобы начать, затем на следующие локации. Повторный клик по текущей локации ставит перерыв.</div>';
  } else {
    resourcesHTML = `<div class="map-route-res-list">${stats.map(({ item, count }) => {
      const countWord = `${fmt(count)} ${plural(count, 'раз', 'раза', 'раз')}`;
      return `<span class="map-route-res${count ? '' : ' is-zero'}" title="${esc(item.entry.name)} — затронут ${countWord}">
        <span class="map-chip-num" style="--res:${item.color}">${item.num}</span>
        <span class="map-route-res-name">${esc(item.entry.name)}</span>
        ${resourceTagHTML(item.entry, 'res-tag-sm')}
        <b class="map-route-res-count">×${fmt(count)}</b>
      </span>`;
    }).join('')}</div>`;
    if (!affected) resourcesHTML += '<div class="map-route-empty">Маршрут пока не затрагивает выбранные ресурсы.</div>';
  }
  const metaParts = [];
  if (route.length) {
    metaParts.push(`Переходов: ${fmt(calc.moves)}`);
    if (calc.impossible) metaParts.push(`невозможных: ${fmt(calc.impossible)}`);
    metaParts.push(`(+): ${fmt(calc.startFatigue)} → ${fmt(calc.finalFatigue)}`);
    if (calc.breaks) metaParts.push(`перерывов: ${fmt(calc.breaks)} ч`);
    if (calc.rests) metaParts.push(`отдых: ${fmt(calc.rests)}`);
    metaParts.push(calc.restReady ? 'отдых в запасе: 1' : `КД отдыха: ${fmt(calc.restWait)} ч`);
    if (stats.length) metaParts.push(`затронуто ресурсов: ${fmt(affected)} из ${fmt(stats.length)}`);
    metaParts.push('сохраняется в браузере');
  } else {
    metaParts.push(`1–4 ЗС за переход в зависимости от текущего (+) · отдых: 1 в запасе, после использования КД ${fmt(restHours)} ч`);
    metaParts.push('сохраняется в браузере');
  }
  const warnings = [];
  if (calc.impossible) {
    warnings.push(`<div class="map-route-warn">⚠ Переход при (+) 100 невозможен${calc.impossible > 1 ? ` (${fmt(calc.impossible)} шт.)` : ''}. Поставьте перерыв (1 ч = −${fmt(CK.MAP_FATIGUE_HOUR || 10)} (+)) или отдых.</div>`);
  }
  if (calc.invalidRests) {
    warnings.push(`<div class="map-route-warn">⚠ В запасе только 1 отдых: следующий доступен через ${fmt(restHours)} ч после использования — лишние метки не сработали.</div>`);
  }
  return `<section class="map-route-summary" data-map-route-summary aria-label="Итоги маршрута">
    <div class="map-route-summary-head">
      <h3>Итоги маршрута</h3>
      <span class="map-route-zs">Требуется ЗС: <b>${fmt(calc.totalZS)}</b></span>
      <span class="map-route-moves">${metaParts.join(' · ')}</span>
      ${actions}
    </div>
    ${warnings.join('')}
    ${mapRouteStepsHTML(calc)}
    ${resourcesHTML}
  </section>`;
}

function mapRouteCopyText(route) {
  const list = mapRouteList();
  const calc = mapRouteCalc(list);
  if (!calc.steps.length) return '';
  const lines = [
    `Маршрут: переходов ${fmt(calc.moves)}, требуется ЗС: ${fmt(calc.totalZS)}`,
    `Атрибут: ${calc.attr.label} (прибавка (+) +${fmt(calc.attr.gain)} за переход), стартовое ДУ: ${fmt(calc.startFatigue)}, итоговое ДУ: ${fmt(calc.finalFatigue)}`
  ];
  if (calc.breaks || calc.rests || !calc.restReady) {
    const restLine = calc.restReady
      ? 'отдых в запасе: 1'
      : `КД отдыха: ещё ${fmt(calc.restWait)} ч`;
    lines.push(`Перерывов: ${fmt(calc.breaks)} ч, использовано отдыхов: ${fmt(calc.rests)}, ${restLine} (в запасе только 1, после использования — КД ${fmt(CK.MAP_REST_HOURS || 6)} ч)`);
  }
  if (calc.impossible) lines.push(`Невозможных переходов при (+) 100: ${fmt(calc.impossible)}`);
  const locationCount = mapRouteLocationIds(list).length;
  lines.push('', `Локаций: ${fmt(locationCount)}`);
  let locNum = 0;
  calc.steps.forEach((step) => {
    if (step.kind === 'start') {
      locNum += 1;
      lines.push(`${locNum}. ${mapHexName(step.id)}`);
    } else if (step.kind === 'move') {
      locNum += 1;
      lines.push(step.impossible
        ? `${locNum}. ${mapHexName(step.to)} — переход невозможен ((+) 100)`
        : `${locNum}. ${mapHexName(step.to)} — ${fmt(step.cost)} ЗС ((+) ${fmt(step.fatigueBefore)}→${fmt(step.fatigueAfter)})`);
    } else if (step.kind === 'break') {
      lines.push(`   • Перерыв в ${mapHexName(step.id)}: 1 ч ((+) ${fmt(step.fatigueBefore)}→${fmt(step.fatigueAfter)})`);
    } else if (step.kind === 'rest') {
      lines.push(step.available
        ? `   • Отдых в ${mapHexName(step.id)}: (+) ${fmt(step.fatigueBefore)}→0`
        : `   • Отдых в ${mapHexName(step.id)} недоступен (в запасе 1, КД ещё ${fmt(step.restWait)} ч)`);
    }
  });
  const stats = mapRouteAffected(mapSelectedList(), list).filter((entry) => entry.count > 0);
  if (stats.length) {
    lines.push('', 'Затронутые ресурсы:');
    stats.forEach(({ item, count }) => {
      lines.push(`${item.num}. ${item.entry.name} — ${fmt(count)} ${plural(count, 'раз', 'раза', 'раз')}`);
    });
  }
  return lines.join('\n');
}

async function copyMapRoute() {
  const route = mapRouteList();
  if (!route.length) {
    toast('Маршрут не проложен');
    return;
  }
  const text = mapRouteCopyText(route);
  try {
    await navigator.clipboard.writeText(text);
  } catch (err) {
    fallbackCopy(text);
  }
  toast('Маршрут скопирован текстом');
}

function mapRouteSet(nextRoute) {
  state.mapRoute = CK.mapNormalizeRoute
    ? CK.mapNormalizeRoute(nextRoute)
    : (Array.isArray(nextRoute) ? nextRoute : []).slice(0, 500);
  saveState();
  renderMap({ preserveScroll: true });
}

function mapRouteAddHex(hexId) {
  const allowed = CK.MAP_LOCATION_IDS || new Set((CK.MAP_LOCATIONS || []).map((hex) => hex.id));
  if (!allowed.has(hexId)) return;
  const route = mapRouteList();
  if (!route.length) {
    mapRouteSet([hexId]);
    return;
  }
  const current = mapRouteLastLocation(route);
  if (!current) {
    mapRouteSet([hexId]);
    return;
  }
  if (current === hexId) {
    route.push({ type: 'break', id: current });
    mapRouteSet(route);
    return;
  }
  const path = CK.mapShortestPath ? CK.mapShortestPath(current, hexId) : null;
  if (!path || path.length < 2) return;
  mapRouteSet(route.concat(path.slice(1)));
}

function mapRouteAddRest() {
  const route = mapRouteList();
  const calc = mapRouteCalc(route);
  if (!calc.currentLocation) {
    toast('Сначала проложите маршрут');
    return;
  }
  if (!calc.restReady) {
    toast(`Отдых на КД: в запасе только 1, доступен через ${fmt(calc.restWait)} ч (1 перерыв = 1 ч)`);
    return;
  }
  route.push({ type: 'rest', id: calc.currentLocation });
  mapRouteSet(route);
  toast('Отдых добавлен: накопление (+) сброшено');
}

// ПКМ по гексу: на текущей локации сначала снимает привал (перерыв/отдых),
// иначе отменяет ход к этой локации, обрезая маршрут перед ней.
function mapRouteCancelToHex(hexId) {
  const route = mapRouteList();
  if (!hexId || !route.length) return false;
  let lastIdx = -1;
  let lastLocIdx = -1;
  for (let i = 0; i < route.length; i += 1) {
    if (typeof route[i] === 'string') {
      lastLocIdx = i;
      if (route[i] === hexId) lastIdx = i;
    }
  }
  if (lastIdx < 0) return false;
  if (lastIdx === lastLocIdx && route.length - 1 > lastLocIdx) {
    const removed = route[route.length - 1];
    mapRouteSet(route.slice(0, route.length - 1));
    toast(removed && removed.type === 'rest' ? 'Отдых отменён' : 'Перерыв отменён');
    return true;
  }
  const next = lastIdx === 0 ? [route[0]] : route.slice(0, lastIdx);
  if (next.length === route.length) return false;
  mapRouteSet(next);
  return true;
}

// Отмена шага по ПКМ или долгому нажатию на гекс.
function mapRouteLongPressCancel(hexId) {
  if (!hexId) return false;
  const route = mapRouteList();
  if (!route.length) return false;
  const inRoute = route.some((entry) => entry === hexId);
  if (!state.mapRouteMode && !inRoute) return false;
  const changed = mapRouteCancelToHex(hexId);
  if (!changed && state.mapRouteMode) toast('Этой локации нет в маршруте');
  return changed;
}

// Защита от двойного срабатывания: на Android долгое нажатие может прийти
// и таймером, и событием contextmenu.
function mapCancelFromHex(hexId, startedAt) {
  const now = Date.now();
  if (now < mapCancelGuardUntil) return false;
  mapCancelGuardUntil = now + 700;
  if (startedAt && now - mapLastTouchAt < 2000) suppressMapClickUntil = now + 900;
  return mapRouteLongPressCancel(hexId);
}

function mapRouteSlotsList() {
  return Array.isArray(state.mapRouteSlots) ? state.mapRouteSlots : [];
}

function mapRouteSlotMeta(slot) {
  const route = Array.isArray(slot.route) ? slot.route : [];
  const calc = CK.mapRouteCalc
    ? CK.mapRouteCalc(route, slot.attr, slot.fatigue)
    : mapRouteCalc(route);
  const ids = mapRouteLocationIds(route);
  const start = ids.length ? mapHexName(ids[0]) : '';
  const end = ids.length > 1 ? mapHexName(ids[ids.length - 1]) : '';
  const pathText = end && end !== start ? `${start} → ${end}` : start;
  const parts = [pathText];
  if (calc) {
    parts.push(`ДУ ${fmt(calc.startFatigue)} → ${fmt(calc.finalFatigue)} (${calc.attr.label})`);
    parts.push(`${fmt(calc.totalZS)} ЗС`);
    parts.push(`${fmt(calc.moves)} ${plural(calc.moves, 'переход', 'перехода', 'переходов')}`);
    if (calc.breaks) parts.push(`перерывов: ${fmt(calc.breaks)}`);
    if (calc.rests) parts.push(`отдых: ${fmt(calc.rests)}`);
    if (calc.impossible) parts.push(`невозможно: ${fmt(calc.impossible)}`);
  }
  return parts.filter(Boolean).join(' · ');
}

function mapRouteSlotMatches(slot, route) {
  if (!slot) return false;
  const current = Array.isArray(route) ? route : mapRouteList();
  return JSON.stringify(slot.route || []) === JSON.stringify(current) &&
    (slot.attr || 'body') === (state.mapRouteAttr || 'body') &&
    Number(slot.fatigue || 0) === Number(state.mapRouteFatigue || 0);
}

function mapRouteDefaultSlotName(route) {
  const ids = mapRouteLocationIds(route || mapRouteList());
  if (!ids.length) return '';
  const start = mapHexName(ids[0]);
  const end = mapHexName(ids[ids.length - 1]);
  const base = ids.length > 1 && end !== start ? `${start} → ${end}` : start;
  return base.slice(0, 60);
}

function mapRouteSlotsHTML(route) {
  const routeList = Array.isArray(route) ? route : mapRouteList();
  const slots = mapRouteSlotsList();
  if (!slots.length && !routeList.length && !state.mapRouteMode) return '';
  const rows = slots.length
    ? slots.map((slot) => {
        const active = mapRouteSlotMatches(slot, routeList);
        return `<div class="map-route-slot${active ? ' is-current' : ''}" data-slot-id="${esc(slot.id)}">
          <div class="map-route-slot-info">
            <b class="map-route-slot-name">${esc(slot.name)}</b>
            <span class="map-route-slot-meta">${esc(mapRouteSlotMeta(slot))}</span>
          </div>
          <div class="map-route-slot-actions">
            <button class="map-clear" type="button" data-act="maprouteslotload" data-slot-id="${esc(slot.id)}" title="Загрузить маршрут «${esc(slot.name)}»">Загрузить</button>
            <button class="map-clear map-route-slot-del" type="button" data-act="maprouteslotdelete" data-slot-id="${esc(slot.id)}" title="Удалить слот «${esc(slot.name)}»" aria-label="Удалить слот «${esc(slot.name)}»">✕</button>
          </div>
        </div>`;
      }).join('')
    : '<div class="map-route-empty">Слотов пока нет. Проложите маршрут и нажмите «Сохранить в слот».</div>';
  return `<section class="map-route-slots" data-map-route-slots aria-label="Сохранённые маршруты">
    <div class="map-route-slots-head">
      <h4>Сохранённые маршруты</h4>
      <span class="map-route-slots-count">${slots.length ? `${fmt(slots.length)} ${plural(slots.length, 'слот', 'слота', 'слотов')}` : 'пусто'}</span>
      <button class="map-clear" type="button" data-act="maproutesave"${routeList.length ? '' : ' disabled'} title="${routeList.length ? 'Сохранить текущий маршрут в слот с именем' : 'Сначала проложите маршрут'}">💾 Сохранить в слот</button>
    </div>
    ${slots.length ? `<div class="map-route-slots-list">${rows}</div>` : rows}
  </section>`;
}

function mapRouteSlotSave(rawName) {
  const name = String(rawName || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!name) return { error: 'Укажите имя слота.' };
  const route = CK.mapNormalizeRoute ? CK.mapNormalizeRoute(mapRouteList()) : mapRouteList().slice();
  if (!route.length) return { error: 'Сначала проложите маршрут.' };
  const slots = mapRouteSlotsList().slice();
  const key = name.toLowerCase();
  const idx = slots.findIndex((slot) => String(slot.name || '').trim().toLowerCase() === key);
  if (idx < 0 && slots.length >= 30) {
    return { error: 'Достигнут лимит 30 слотов — удалите лишние.' };
  }
  const attrIds = (CK.MAP_FATIGUE_ATTRS || []).map((attr) => attr.id);
  const attr = attrIds.includes(state.mapRouteAttr)
    ? state.mapRouteAttr
    : (attrIds[0] || 'body');
  const fatigue = CK.mapFatigueClamp
    ? CK.mapFatigueClamp(state.mapRouteFatigue)
    : Math.max(0, Math.min(100, Math.round(Number(state.mapRouteFatigue) || 0)));
  const entry = {
    id: idx >= 0 ? slots[idx].id : uid(),
    name,
    route,
    attr,
    fatigue,
    createdAt: Date.now()
  };
  if (idx >= 0) slots.splice(idx, 1);
  slots.unshift(entry);
  state.mapRouteSlots = slots;
  saveState();
  return { id: entry.id, name, updated: idx >= 0 };
}

function mapRouteSlotLoad(slotId) {
  const slot = mapRouteSlotsList().find((item) => item.id === slotId);
  if (!slot) {
    toast('Слот не найден');
    return;
  }
  const route = CK.mapNormalizeRoute ? CK.mapNormalizeRoute(slot.route) : (slot.route || []).slice();
  if (!route.length) {
    toast('В слоте нет маршрута');
    return;
  }
  state.mapRoute = route;
  const attrIds = (CK.MAP_FATIGUE_ATTRS || []).map((attr) => attr.id);
  state.mapRouteAttr = attrIds.includes(slot.attr)
    ? slot.attr
    : (attrIds.includes(state.mapRouteAttr) ? state.mapRouteAttr : (attrIds[0] || 'body'));
  state.mapRouteFatigue = CK.mapFatigueClamp
    ? CK.mapFatigueClamp(slot.fatigue)
    : Math.max(0, Math.min(100, Math.round(Number(slot.fatigue) || 0)));
  saveState();
  renderMap({ preserveScroll: true });
  toast(`Маршрут «${slot.name}» загружен`);
}

function mapRouteSlotDelete(slotId) {
  const slots = mapRouteSlotsList();
  const slot = slots.find((item) => item.id === slotId);
  if (!slot) return;
  if (!window.confirm(`Удалить сохранённый маршрут «${slot.name}»?`)) return;
  state.mapRouteSlots = slots.filter((item) => item.id !== slotId);
  saveState();
  renderMap({ preserveScroll: true });
  toast(`Слот «${slot.name}» удалён`);
}

function openMapRouteSlotSave() {
  const route = mapRouteList();
  if (!route.length) {
    toast('Сначала проложите маршрут');
    return;
  }
  const slots = mapRouteSlotsList();
  const activeSlot = slots.find((slot) => mapRouteSlotMatches(slot, route));
  const suggested = activeSlot ? activeSlot.name : mapRouteDefaultSlotName(route);
  openModal(`<form class="modal-card" id="mapRouteSlotForm">
    <div class="modal-head">
      <h2>Сохранить маршрут в слот</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">
      <p class="hint">Укажите имя слота. Маршрут сохранится вместе со старшим атрибутом и текущим ДУ. Если имя совпадёт с существующим слотом, он обновится.</p>
      <div id="mapRouteSlotError" class="pv-error" hidden></div>
      <label class="field">Имя слота
        <input id="mapRouteSlotName" list="mapRouteSlotNames" maxlength="60" value="${esc(suggested)}" placeholder="Например, «К Великой Башне»" autocomplete="off">
      </label>
      <datalist id="mapRouteSlotNames">${slots.map((slot) => `<option value="${esc(slot.name)}"></option>`).join('')}</datalist>
    </div>
    <div class="modal-foot">
      <span class="spacer"></span>
      <button class="btn ghost" type="button" data-close>Отмена</button>
      <button class="btn primary" type="submit">Сохранить</button>
    </div>
  </form>`, () => {
    const form = $('#mapRouteSlotForm', modal);
    const input = $('#mapRouteSlotName', modal);
    const errorBox = $('#mapRouteSlotError', modal);
    setTimeout(() => {
      if (!input) return;
      input.focus();
      input.select();
    }, 30);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const result = mapRouteSlotSave(input ? input.value : '');
      if (result.error) {
        if (errorBox) {
          errorBox.hidden = false;
          errorBox.textContent = result.error;
        }
        if (input) input.focus();
        return;
      }
      modal.close();
      renderMap({ preserveScroll: true });
      toast(result.updated
        ? `Слот «${result.name}» обновлён`
        : `Маршрут сохранён в слот «${result.name}»`);
    });
  });
}

function mapBadgesHTML(hits) {
  if (!hits.length) return '';
  const shown = hits.length > MAP_BADGE_LIMIT
    ? hits.slice(0, MAP_BADGE_LIMIT - 1).concat([{ plus: hits.length - (MAP_BADGE_LIMIT - 1) }])
    : hits;
  const cols = Math.min(3, shown.length);
  const rows = Math.ceil(shown.length / cols);
  return `<g class="map-hex-badges">${shown.map((item, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x = (col - (cols - 1) / 2) * 21;
    const y = (row - (rows - 1) / 2) * 21;
    if (item.plus) {
      return `<g class="map-badge map-badge-plus"><circle cx="${x}" cy="${y}" r="10"/><text x="${x}" y="${y + 3.6}">+${item.plus}</text></g>`;
    }
    return `<g class="map-badge"><circle cx="${x}" cy="${y}" r="10" fill="${item.color}"/><text x="${x}" y="${y + 3.6}">${item.num}</text></g>`;
  }).join('')}</g>`;
}

function mapSvgHTML(selected, route) {
  const geo = CK.MAP_GEOMETRY;
  const routeList = Array.isArray(route) ? route : [];
  const matches = mapMatchesByHex(selected);
  const defs = [];
  const lines = CK.MAP_LINKS.map((link) => {
    const from = geo.positions[link.from];
    const to = geo.positions[link.to];
    return `<line class="map-link" x1="${from.x.toFixed(1)}" y1="${from.y.toFixed(1)}" x2="${to.x.toFixed(1)}" y2="${to.y.toFixed(1)}"/>`;
  }).join('');
  const hexes = CK.MAP_LOCATIONS.map((hex) => {
    const pos = geo.positions[hex.id];
    const hits = matches.get(hex.id) || [];
    let fill = '';
    if (hits.length === 1) {
      fill = `<polygon class="map-hex-fill" points="${CK.MAP_HEX_POINTS}" fill="${hits[0].color}"/>`;
    } else if (hits.length > 1) {
      const gradientId = `map-grad-${hex.id}`;
      const stops = hits.map((item, index) => {
        const start = (index / hits.length) * 100;
        const end = ((index + 1) / hits.length) * 100;
        return `<stop offset="${start.toFixed(2)}%" stop-color="${item.color}"/><stop offset="${end.toFixed(2)}%" stop-color="${item.color}"/>`;
      }).join('');
      defs.push(`<linearGradient id="${gradientId}" x1="0" y1="0" x2="1" y2="1">${stops}</linearGradient>`);
      fill = `<polygon class="map-hex-fill" points="${CK.MAP_HEX_POINTS}" fill="url(#${gradientId})"/>`;
    }
    const stateClass = hits.length ? ' has-match' : (selected.length ? ' no-match' : '');
    const nums = hits.map((item) => item.num).join(', ');
    const aria = hits.length ? `${hex.name}: ресурсы № ${nums}` : hex.name;
    return `<g class="map-hex${stateClass}" transform="translate(${pos.x.toFixed(1)},${pos.y.toFixed(1)})" data-map-loc="${hex.id}" role="button" tabindex="0" aria-label="${esc(aria)}">
      <polygon class="map-hex-base" points="${CK.MAP_HEX_POINTS}"/>
      ${fill}
      <polygon class="map-hex-edge" points="${CK.MAP_HEX_POINTS}"/>
      ${mapBadgesHTML(hits)}
      <foreignObject x="-110" y="28" width="220" height="50" pointer-events="none"><div xmlns="http://www.w3.org/1999/xhtml" class="map-hex-label"><span>${esc(hex.name)}</span></div></foreignObject>
    </g>`;
  }).join('');
  const routeLines = mapRouteLinesHTML(routeList);
  const routeArrows = mapRouteArrowsHTML(routeList);
  const routeMarkers = mapRouteMarkersHTML(routeList);
  return `<svg class="map-svg" viewBox="${geo.viewBox}" role="group" aria-label="Локации мира"><defs>${defs.join('')}</defs>${lines}${routeLines}${hexes}${routeArrows}${routeMarkers}</svg>`;
}

function mapPickerState() {
  const selected = mapSelectedItems();
  const selectedMap = new Map(selected.map((item) => [item.key, item]));
  const terms = searchTerms(state.mapQuery);
  const filtered = mapSelectableAtlas().filter((entry) => {
    if (!terms.length) return true;
    const tag = CK.resourceTagInfo ? CK.resourceTagInfo(entry) : null;
    const haystack = [
      entry.name, entry.activity, entry.rarity, entry.rarityWord, entry.chance,
      tag ? tag.label : '', entry.cat ? `[${entry.cat}]` : '',
      (entry.locations || []).join(' ')
    ].join(' ');
    return textMatchesTerms(haystack, terms);
  });
  const rank = new Map((CK.ATLAS_RARITY_ORDER || []).map((code, index) => [code, index]));
  const activityOrder = (CK.ATLAS_ACTIVITIES || []).slice();
  filtered.forEach((entry) => {
    if (!activityOrder.includes(entry.activity)) activityOrder.push(entry.activity);
  });
  const groups = activityOrder.map((activity) => {
    const entries = filtered
      .filter((entry) => entry.activity === activity)
      .slice()
      .sort((a, b) => ((rank.get(a.rarity) ?? 99) - (rank.get(b.rarity) ?? 99)) || a.name.localeCompare(b.name, 'ru'));
    return { activity, entries };
  }).filter((group) => group.entries.length);
  return { selected, selectedMap, filtered, groups };
}

function mapPickerListHTML(data) {
  if (!data.filtered.length) return '<div class="map-picker-empty">Ничего не найдено. Измените запрос.</div>';
  return data.groups.map((group) => `<section class="map-pick-group">
    <h3>${esc(group.activity)}<span>${group.entries.length}</span></h3>
    <div class="map-pick-items">${group.entries.map((entry) => {
      const picked = data.selectedMap.get(entry.key);
      return `<label class="map-opt${picked ? ' on' : ''}">
        <input type="checkbox" data-map-res="${esc(entry.key)}"${picked ? ' checked' : ''}>
        <span class="map-opt-mark${picked ? ' on' : ''}"${picked ? ` style="--res:${picked.color}"` : ''}>${picked ? picked.num : ''}</span>
        <span class="map-opt-name">${esc(entry.name)}</span>
        <span class="map-opt-tags">${mapRarityHTML(entry.rarity)}${mapChanceHTML(entry)}</span>
      </label>`;
    }).join('')}</div>
  </section>`).join('');
}

function mapPickerCountText(data) {
  const picked = data.selected.length;
  return `Ресурсов: ${fmt(data.filtered.length)}${picked ? ` · выбрано ${picked}` : ''}`;
}

function refreshMapPicker() {
  if (state.view !== 'map') return;
  const data = mapPickerState();
  const list = detail.querySelector('[data-map-picker]');
  const scrollTop = list ? list.scrollTop : 0;
  if (list) {
    list.innerHTML = mapPickerListHTML(data);
    list.scrollTop = scrollTop;
  }
  const count = detail.querySelector('[data-map-count]');
  if (count) count.textContent = mapPickerCountText(data);
}

function mapLegendHTML(selected) {
  if (!selected.length) {
    return `<div class="map-legend-hint">
      <span class="map-hint-desktop">Выберите ресурсы в списке справа или отметьте их кнопками выше — на карте появятся номера и цвета. Ресурсы, доступные во всех локациях, на карте не отмечаются. Нажмите на гекс, чтобы посмотреть ресурсы локации.</span>
      <span class="map-hint-mobile">Отметьте ресурсы в списке ниже или нажмите на гекс. Масштаб — кнопками под картой или щипком.</span>
    </div>`;
  }
  return `<div class="map-legend-list">${selected.map((item) => {
    const places = item.entry.allLocations ? 'Все локации' : (item.entry.locations || []).join(', ');
    const rarity = mapRarityText(item.entry.rarity);
    const chance = mapChanceText(item.entry);
    const details = [
      rarity ? `редкость: ${rarity}` : '',
      chance ? `шанс: ${chance}` : '',
      places ? `где искать: ${places}` : ''
    ].filter(Boolean).join('; ');
    const title = `${item.entry.name}${details ? ` — ${details}` : ''}`;
    return `<button class="map-chip" type="button" data-map-remove="${esc(item.key)}" title="${esc(title)}. Нажмите, чтобы убрать.">
      <span class="map-chip-num" style="--res:${item.color}">${item.num}</span>
      <span class="map-chip-name">${esc(item.entry.name)}</span>
      ${resourceTagHTML(item.entry, 'res-tag-sm')}
      ${mapRarityHTML(item.entry.rarity, 'map-pill-sm')}
      ${mapChanceHTML(item.entry, 'map-pill-sm')}
      <span class="map-chip-x" aria-hidden="true">✕</span>
    </button>`;
  }).join('')}</div>`;
}

const MAP_EXPORT_FONT_SANS = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";
const MAP_EXPORT_FONT_SERIF = "Georgia, 'Times New Roman', serif";

function mapExportCssVar(name, fallback) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function mapExportColors() {
  return {
    bg: mapExportCssVar('--bg', '#f4f1ea'),
    panel: mapExportCssVar('--panel', '#ffffff'),
    elev: mapExportCssVar('--bg-elev', '#fbf9f4'),
    ink: mapExportCssVar('--ink', '#22201c'),
    muted: mapExportCssVar('--muted', '#6d675d'),
    line: mapExportCssVar('--line', '#e2dccf'),
    accent: mapExportCssVar('--accent', '#8a5a2b'),
    accentSoft: mapExportCssVar('--accent-soft', '#f0e3d2'),
    accentInk: mapExportCssVar('--accent-ink', '#6b431f'),
    good: mapExportCssVar('--good', '#3f7a4f'),
    danger: mapExportCssVar('--danger', '#a44235'),
    routeArrow: mapExportCssVar('--route-arrow', '#d62828')
  };
}

function mapExportParseColor(color) {
  const text = String(color || '').trim();
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    let value = hex[1];
    if (value.length === 3) value = value.split('').map((ch) => ch + ch).join('');
    return {
      r: parseInt(value.slice(0, 2), 16),
      g: parseInt(value.slice(2, 4), 16),
      b: parseInt(value.slice(4, 6), 16)
    };
  }
  const rgb = text.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgb) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
  return { r: 0, g: 0, b: 0 };
}

function mapExportMix(color, base, weight) {
  const first = mapExportParseColor(color);
  const second = mapExportParseColor(base);
  const w = Math.max(0, Math.min(1, Number(weight) || 0));
  const mix = (a, b) => Math.round(a * w + b * (1 - w));
  return `rgb(${mix(first.r, second.r)}, ${mix(first.g, second.g)}, ${mix(first.b, second.b)})`;
}

function mapExportRoundRect(ctx, x, y, w, h, radius) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

const MAP_EXPORT_PILL_H = 18;
const MAP_EXPORT_PILL_PAD = 7;
const MAP_EXPORT_PILL_GAP = 5;
const MAP_EXPORT_PILL_FONT_RARITY = `700 10px ${MAP_EXPORT_FONT_SANS}`;
const MAP_EXPORT_PILL_FONT_CHANCE = '700 10px ui-monospace, Consolas, monospace';
const MAP_EXPORT_PILL_FONT_TAG = `600 9.5px ${MAP_EXPORT_FONT_SANS}`;

function mapExportPillWidth(ctx, text, font) {
  ctx.font = font;
  return Math.ceil(ctx.measureText(String(text || '')).width) + MAP_EXPORT_PILL_PAD * 2;
}

function mapExportDrawPill(ctx, x, cy, width, text, style) {
  const height = MAP_EXPORT_PILL_H;
  mapExportRoundRect(ctx, x, cy - height / 2, width, height, height / 2);
  ctx.fillStyle = style.fill;
  ctx.fill();
  ctx.strokeStyle = style.stroke;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = style.text;
  ctx.font = style.font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(text || ''), x + width / 2, cy + 0.5);
}

function mapExportLabelLines(name) {
  const text = String(name || '').trim();
  const match = text.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  if (match) return [match[1].trim(), `(${match[2].trim()})`];
  return [text, ''];
}

function mapExportBadgesHTML(hits, colors) {
  if (!hits.length) return '';
  const shown = hits.length > MAP_BADGE_LIMIT
    ? hits.slice(0, MAP_BADGE_LIMIT - 1).concat([{ plus: hits.length - (MAP_BADGE_LIMIT - 1) }])
    : hits;
  const cols = Math.min(3, shown.length);
  const rows = Math.ceil(shown.length / cols);
  const font = 'ui-monospace, Consolas, monospace';
  return `<g>${shown.map((item, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x = (col - (cols - 1) / 2) * 21;
    const y = (row - (rows - 1) / 2) * 21;
    if (item.plus) {
      return `<g><circle cx="${x}" cy="${y}" r="10" fill="${colors.ink}" stroke="${colors.panel}" stroke-width="1.5"/>` +
        `<text x="${x}" y="${y + 3.4}" fill="${colors.bg}" font-family="${font}" font-size="9" font-weight="700" text-anchor="middle">+${item.plus}</text></g>`;
    }
    return `<g><circle cx="${x}" cy="${y}" r="10" fill="${item.color}" stroke="#ffffff" stroke-opacity=".88" stroke-width="1.5"/>` +
      `<text x="${x}" y="${y + 3.6}" fill="#ffffff" font-family="${font}" font-size="10" font-weight="700" text-anchor="middle">${item.num}</text></g>`;
  }).join('')}</g>`;
}

function mapExportRoutePill(pos, dx, label, fill, colors) {
  if (!pos) return '';
  const width = Math.max(20, String(label).length * 7 + 10);
  const x = pos.x + dx;
  return `<g transform="translate(${x.toFixed(1)},${pos.y.toFixed(1)})">` +
    `<rect x="${(-width / 2).toFixed(1)}" y="-9" width="${width.toFixed(1)}" height="18" rx="9" fill="${fill}" stroke="${colors.bg}" stroke-width="2"/>` +
    `<text y="3.5" fill="#fff" font-family="${MAP_EXPORT_FONT_SANS}" font-size="10" font-weight="700" text-anchor="middle">${esc(label)}</text></g>`;
}

function mapExportRouteEventsHTML(route, colors) {
  const geo = CK.MAP_GEOMETRY;
  const events = mapRouteEventsByHex(route);
  const groups = [];
  events.forEach((item, hexId) => {
    const pos = geo.positions[hexId];
    if (!pos) return;
    if (item.breaks) {
      groups.push(mapExportRoutePill(pos, -58, item.breaks > 1 ? `П×${item.breaks}` : 'П', colors.accent, colors));
    }
    if (item.rests) {
      groups.push(mapExportRoutePill(pos, 58, item.rests > 1 ? `О×${item.rests}` : 'О', colors.good, colors));
    }
  });
  return groups.length ? `<g>${groups.join('')}</g>` : '';
}

// Автономный SVG карты (без внешних CSS) для растрирования в canvas.
function mapExportSvg(selected, route) {
  const geo = CK.MAP_GEOMETRY;
  const colors = mapExportColors();
  const [vbX, vbY, vbW, vbH] = geo.viewBox.split(/\s+/).map(Number);
  const routeList = Array.isArray(route) ? route : [];
  const matches = mapMatchesByHex(selected);
  const defs = [];

  const lines = CK.MAP_LINKS.map((link) => {
    const from = geo.positions[link.from];
    const to = geo.positions[link.to];
    return `<line x1="${from.x.toFixed(1)}" y1="${from.y.toFixed(1)}" x2="${to.x.toFixed(1)}" y2="${to.y.toFixed(1)}" ` +
      `stroke="${colors.accent}" stroke-opacity=".45" stroke-width="3.5" stroke-linecap="round"/>`;
  }).join('');

  const routeSegments = mapRouteSegments(routeList);
  const routeLines = routeSegments.length
    ? `<g>${routeSegments.map(({ from, to }) => (
        `<line x1="${from.x.toFixed(1)}" y1="${from.y.toFixed(1)}" x2="${to.x.toFixed(1)}" y2="${to.y.toFixed(1)}" ` +
        `stroke="${colors.routeArrow}" stroke-opacity=".86" stroke-width="6" stroke-linecap="round"/>`
      )).join('')}</g>`
    : '';
  const routeEdges = mapRouteArrowEdges(routeList);
  const routeArrows = routeEdges.length
    ? `<g>${routeEdges.map((edge) => (
        `<polygon points="-12,-8 12,0 -12,8" transform="translate(${edge.arrowX.toFixed(1)},${edge.arrowY.toFixed(1)}) rotate(${edge.angle.toFixed(1)})" ` +
          `fill="${colors.routeArrow}" stroke="${colors.bg}" stroke-width="3" stroke-linejoin="round" paint-order="stroke"/>` +
        `<g transform="translate(${edge.badgeX.toFixed(1)},${edge.badgeY.toFixed(1)})">` +
          `<rect x="${(-edge.badgeW / 2).toFixed(1)}" y="-8" width="${edge.badgeW.toFixed(1)}" height="16" rx="8" ` +
            `fill="${colors.panel}" stroke="${colors.routeArrow}" stroke-width="1.5"/>` +
          `<text y="3.4" fill="${colors.routeArrow}" font-family="${MAP_EXPORT_FONT_SANS}" font-size="9.5" font-weight="700" text-anchor="middle">${esc(edge.label)}</text></g>`
      )).join('')}</g>`
    : '';
  const routeIds = mapRouteLocationIds(routeList);
  const routeMarkers = routeIds.length
    ? `<g>${[
        { pos: geo.positions[routeIds[0]], dx: -34, label: 'С' },
        ...(routeIds.length > 1 ? [{ pos: geo.positions[routeIds[routeIds.length - 1]], dx: 34, label: 'Ф' }] : [])
      ].filter((item) => item.pos).map(({ pos, dx, label }) => (
        `<g transform="translate(${(pos.x + dx).toFixed(1)},${(pos.y - 34).toFixed(1)})">` +
        `<circle r="11" fill="${colors.accent}" stroke="${colors.bg}" stroke-width="2"/>` +
        `<text y="3.5" fill="#fff" font-family="${MAP_EXPORT_FONT_SANS}" font-size="10" font-weight="700" text-anchor="middle">${esc(label)}</text></g>`
      )).join('')}</g>`
    : '';
  const routeEvents = mapExportRouteEventsHTML(routeList, colors);

  const hexes = CK.MAP_LOCATIONS.map((hex) => {
    const pos = geo.positions[hex.id];
    const hits = matches.get(hex.id) || [];
    let fill = '';
    if (hits.length === 1) {
      fill = `<polygon points="${CK.MAP_HEX_POINTS}" fill="${hits[0].color}" fill-opacity=".58"/>`;
    } else if (hits.length > 1) {
      const gradientId = `map-export-grad-${hex.id}`;
      const stops = hits.map((item, index) => {
        const start = (index / hits.length) * 100;
        const end = ((index + 1) / hits.length) * 100;
        return `<stop offset="${start.toFixed(2)}%" stop-color="${item.color}"/>` +
          `<stop offset="${end.toFixed(2)}%" stop-color="${item.color}"/>`;
      }).join('');
      defs.push(`<linearGradient id="${gradientId}" x1="0" y1="0" x2="1" y2="1">${stops}</linearGradient>`);
      fill = `<polygon points="${CK.MAP_HEX_POINTS}" fill="url(#${gradientId})" fill-opacity=".58"/>`;
    }

    const opacity = !hits.length && selected.length ? ' opacity="0.38"' : '';
    const edge = hits.length
      ? `stroke="${colors.accent}" stroke-opacity=".55"`
      : `stroke="${colors.muted}" stroke-opacity=".45"`;
    const lines2 = mapExportLabelLines(hex.name);
    const labelFont = `font-family="${MAP_EXPORT_FONT_SERIF}" text-anchor="middle" stroke="${colors.bg}" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke"`;
    const label = lines2[1]
      ? `<text x="0" y="56" fill="${colors.ink}" font-size="11.5" ${labelFont}>${esc(lines2[0])}</text>` +
        `<text x="0" y="69" fill="${colors.muted}" font-size="9.5" ${labelFont}>${esc(lines2[1])}</text>`
      : `<text x="0" y="58" fill="${colors.ink}" font-size="11.5" ${labelFont}>${esc(lines2[0])}</text>`;

    return `<g transform="translate(${pos.x.toFixed(1)},${pos.y.toFixed(1)})"${opacity}>` +
      `<polygon points="${CK.MAP_HEX_POINTS}" fill="${colors.elev}"/>` +
      fill +
      `<polygon points="${CK.MAP_HEX_POINTS}" fill="none" ${edge} stroke-width="4"/>` +
      mapExportBadgesHTML(hits, colors) +
      label +
      `</g>`;
  }).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(vbW)}" height="${Math.ceil(vbH)}" ` +
    `viewBox="${geo.viewBox}"><defs>${defs.join('')}</defs>` +
    `<rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="${colors.bg}"/>` +
    `${lines}${routeLines}${hexes}${routeArrows}${routeMarkers}${routeEvents}</svg>`;
}

function mapExportRouteSummary(calc, selected, route) {
  if (!Array.isArray(route) || !route.length || !calc) return null;
  const attr = calc.attr || { label: 'Тело', gain: 10 };
  const restHours = CK.MAP_REST_HOURS || 6;
  const parts = [
    `Требуется ЗС: ${fmt(calc.totalZS)}`,
    `Текущее ДУ: ${fmt(calc.startFatigue)} → итоговое: ${fmt(calc.finalFatigue)}`,
    `Атрибут: ${attr.label} (+${fmt(attr.gain)} к ДУ за переход)`
  ];
  const restLine = [
    `Переходов: ${fmt(calc.moves)}`,
    `Перерывов: ${fmt(calc.breaks)} ч`,
    `Использовано отдыхов: ${fmt(calc.rests)}`,
    calc.restReady ? `в запасе 1 отдых (КД ${fmt(restHours)} ч после использования)` : `КД отдыха: ещё ${fmt(calc.restWait)} ч из ${fmt(restHours)} ч`
  ];
  if (Array.isArray(selected) && selected.length) {
    const stats = mapRouteAffected(selected, route);
    const affected = stats.filter((entry) => entry.count > 0).length;
    restLine.push(`затронуто ресурсов: ${fmt(affected)} из ${fmt(stats.length)}`);
  }
  parts.push(restLine.join(' · '));
  const warnings = [];
  if (calc.impossible) warnings.push(`невозможных переходов: ${fmt(calc.impossible)}`);
  if (calc.invalidRests) warnings.push(`лишних меток отдыха: ${fmt(calc.invalidRests)} (в запасе только 1)`);
  return {
    lines: parts,
    warning: warnings.length ? `⚠ ${warnings.join(' · ')}` : ''
  };
}

function mapExportRouteSteps(calc) {
  if (!calc || !Array.isArray(calc.steps) || !calc.steps.length) return [];
  const rows = [];
  let locNum = 0;
  calc.steps.forEach((step) => {
    if (step.kind === 'start') {
      locNum += 1;
      rows.push({ text: `${locNum}. ${mapHexName(step.id)} — старт · ДУ ${fmt(step.fatigueBefore)}`, tone: 'ink' });
    } else if (step.kind === 'move') {
      locNum += 1;
      rows.push(step.impossible
        ? { text: `${locNum}. ${mapHexName(step.to)} — переход невозможен (ДУ 100)`, tone: 'danger' }
        : { text: `${locNum}. ${mapHexName(step.to)} — ${fmt(step.cost)} ЗС · ДУ ${fmt(step.fatigueBefore)} → ${fmt(step.fatigueAfter)}`, tone: 'ink' });
    } else if (step.kind === 'break') {
      rows.push({
        text: `• Перерыв в ${mapHexName(step.id)}: 1 ч · ДУ ${fmt(step.fatigueBefore)} → ${fmt(step.fatigueAfter)}`,
        tone: 'muted', indent: true
      });
    } else if (step.kind === 'rest') {
      rows.push(step.available
        ? { text: `• Отдых в ${mapHexName(step.id)}: ДУ ${fmt(step.fatigueBefore)} → 0`, tone: 'good', indent: true }
        : { text: `• Отдых в ${mapHexName(step.id)} недоступен: в запасе 1, КД ещё ${fmt(step.restWait)} ч`, tone: 'danger', indent: true });
    }
  });
  const limit = 80;
  if (rows.length > limit) {
    const rest = rows.length - limit;
    return rows.slice(0, limit).concat([{ text: `… и ещё ${fmt(rest)} шагов маршрута`, tone: 'muted', indent: true }]);
  }
  return rows;
}

function mapExportLayout(selected, route, routeCalc, withSteps) {
  const geo = CK.MAP_GEOMETRY;
  const width = Math.ceil(geo.width);
  const height = Math.ceil(geo.height);
  const padX = 26;
  const routeList = Array.isArray(route) ? route : [];
  const routeSummary = mapExportRouteSummary(routeCalc, selected, routeList);
  const summaryTop = 62;
  const summaryLineH = 18;
  const summaryLineCount = routeSummary ? routeSummary.lines.length + (routeSummary.warning ? 1 : 0) : 0;
  const summaryH = routeSummary ? 22 + summaryLineCount * summaryLineH : 0;
  const mapTop = routeSummary ? summaryTop + summaryH + 12 : 66;
  const headerH = mapTop;
  const count = selected.length;
  const cols = count === 0 ? 1 : (count <= 8 ? 1 : (count <= 24 ? 2 : 3));
  const rows = count ? Math.ceil(count / cols) : 0;
  const rowH = 28;
  const legendTop = mapTop + height + 16;
  const legendTitleH = count ? 26 : 0;
  const legendH = count ? legendTitleH + rows * rowH + 8 : 32;
  const steps = withSteps && routeSummary ? mapExportRouteSteps(routeCalc) : [];
  const stepTitleH = steps.length ? 26 : 0;
  const stepRowH = 18;
  const stepsTop = legendTop + legendH + (steps.length ? 10 : 0);
  const stepsH = steps.length ? stepTitleH + steps.length * stepRowH + 8 : 0;
  const contentBottom = steps.length ? stepsTop + stepsH : legendTop + legendH;
  return {
    width, height, headerH, mapTop, legendTop, legendTitleH, rowH,
    cols, rows, padX,
    routeSummary, summaryTop, summaryH, summaryLineH,
    steps, stepsTop, stepTitleH, stepRowH,
    totalHeight: contentBottom + 10
  };
}

function mapExportFitText(ctx, text, maxWidth) {
  const value = String(text || '');
  if (ctx.measureText(value).width <= maxWidth) return value;
  let cut = value;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
}

function mapExportSvgImage(svg) {
  return new Promise((resolve, reject) => {
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('svg image'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, type) {
  return new Promise((resolve) => canvas.toBlob(resolve, type));
}

async function mapExportImageBlob(canvas, preferWebp) {
  if (preferWebp) {
    const webp = await canvasToBlob(canvas, 'image/webp');
    if (webp) return webp;
  }
  return canvasToBlob(canvas, 'image/png');
}

async function mapExportCanvas(selected, route) {
  const colors = mapExportColors();
  const routeList = Array.isArray(route) ? route : [];
  const routeCalc = mapRouteCalc(routeList);
  const layout = mapExportLayout(selected, routeList, routeCalc, !!state.mapRouteSteps);
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(layout.width * scale);
  canvas.height = Math.ceil(layout.totalHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d');
  ctx.scale(scale, scale);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, layout.width, layout.totalHeight);

  const img = await mapExportSvgImage(mapExportSvg(selected, routeList));
  ctx.drawImage(img, 0, layout.mapTop, layout.width, layout.height);

  const now = new Date();
  const date = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = colors.ink;
  ctx.font = `700 21px ${MAP_EXPORT_FONT_SERIF}`;
  ctx.fillText('Карта мира · Эон Света', layout.padX, 31);
  ctx.fillStyle = colors.muted;
  ctx.font = `12px ${MAP_EXPORT_FONT_SANS}`;
  const routeNote = routeList.length
    ? ` · маршрут: ${fmt(routeCalc.totalZS)} ЗС${routeCalc.impossible ? ` (невозможных переходов: ${fmt(routeCalc.impossible)})` : ''}`
    : '';
  const subtitle = selected.length
    ? `Выбранные ресурсы: ${selected.length}${routeNote} · ${date}`
    : (routeList.length ? `Маршрут: ${fmt(routeCalc.totalZS)} ЗС${routeCalc.impossible ? ` (невозможно: ${fmt(routeCalc.impossible)})` : ''} · ${date}` : `Ресурсы не выбраны · ${date}`);
  ctx.fillText(subtitle, layout.padX, 50);

  if (layout.routeSummary) {
    const panelX = layout.padX;
    const panelY = layout.summaryTop;
    const panelW = layout.width - layout.padX * 2;
    const panelH = layout.summaryH;
    mapExportRoundRect(ctx, panelX, panelY, panelW, panelH, 10);
    ctx.fillStyle = colors.elev;
    ctx.fill();
    ctx.strokeStyle = colors.line;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = colors.accent;
    ctx.fillRect(panelX + 1, panelY + 9, 3.5, panelH - 18);
    const textX = panelX + 16;
    const maxTextW = panelW - 28;
    let textY = panelY + 11 + 13;
    layout.routeSummary.lines.forEach((line, index) => {
      ctx.font = index < 2 ? `600 12px ${MAP_EXPORT_FONT_SANS}` : `12px ${MAP_EXPORT_FONT_SANS}`;
      ctx.fillStyle = index < 2 ? colors.ink : colors.muted;
      ctx.fillText(mapExportFitText(ctx, line, maxTextW), textX, textY);
      textY += layout.summaryLineH;
    });
    if (layout.routeSummary.warning) {
      ctx.font = `600 12px ${MAP_EXPORT_FONT_SANS}`;
      ctx.fillStyle = colors.danger;
      ctx.fillText(mapExportFitText(ctx, layout.routeSummary.warning, maxTextW), textX, textY);
    }
  }

  const dividerY = layout.mapTop + layout.height + 8;
  ctx.strokeStyle = colors.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(layout.padX, dividerY);
  ctx.lineTo(layout.width - layout.padX, dividerY);
  ctx.stroke();

  if (!selected.length) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = colors.muted;
    ctx.font = `12px ${MAP_EXPORT_FONT_SANS}`;
    ctx.fillText(
      routeList.length
        ? 'Ресурсы не выбраны — на карте показан только маршрут. Отметьте ресурсы, чтобы добавить их в легенду.'
        : 'Отметьте ресурсы на карте — они появятся здесь с номерами, редкостью и шансом.',
      layout.padX,
      layout.legendTop + 19
    );
  } else {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = colors.ink;
    ctx.font = `600 13px ${MAP_EXPORT_FONT_SANS}`;
    ctx.fillText(
      routeList.length
        ? `Ресурсы на карте · сколько раз затронет маршрут (${fmt(routeCalc.totalZS)} ЗС${routeCalc.impossible ? `, невозможно: ${fmt(routeCalc.impossible)}` : ''})`
        : 'Ресурсы на карте · редкость и шанс',
      layout.padX,
      layout.legendTop + 18
    );

    const gap = 16;
    const colW = (layout.width - layout.padX * 2 - gap * (layout.cols - 1)) / layout.cols;
    const startY = layout.legendTop + layout.legendTitleH;
    const routeCounts = routeList.length
      ? new Map(mapRouteAffected(selected, routeList).map(({ item, count }) => [item.key, count]))
      : null;

    selected.forEach((item, index) => {
      const col = Math.floor(index / layout.rows);
      const row = index % layout.rows;
      const x = layout.padX + col * (colW + gap);
      const cy = startY + row * layout.rowH + layout.rowH / 2 - 1;

      ctx.beginPath();
      ctx.arc(x + 9, cy, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = item.color;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 9px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(item.num), x + 9, cy + 0.5);

      const rarityName = mapRarityText(item.entry.rarity);
      const chanceText = mapChanceText(item.entry);
      const tagInfo = CK.resourceTagInfo ? CK.resourceTagInfo(item.entry) : null;
      const tagText = tagInfo ? tagInfo.label : '';
      const tagW = tagText ? mapExportPillWidth(ctx, tagText, MAP_EXPORT_PILL_FONT_TAG) : 0;
      const rarityW = rarityName ? mapExportPillWidth(ctx, rarityName, MAP_EXPORT_PILL_FONT_RARITY) : 0;
      const chanceW = chanceText ? mapExportPillWidth(ctx, chanceText, MAP_EXPORT_PILL_FONT_CHANCE) : 0;
      const pillGaps = (tagW ? 1 : 0) + (rarityW ? 1 : 0) + (chanceW ? 1 : 0);
      const tagsW = tagW + rarityW + chanceW + Math.max(0, pillGaps - 1) * MAP_EXPORT_PILL_GAP;

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `600 12px ${MAP_EXPORT_FONT_SANS}`;
      const nameMax = Math.max(40, colW - 22 - (tagsW ? 8 : 0) - tagsW);
      const displayName = routeCounts
        ? `${item.entry.name} ×${routeCounts.get(item.key) || 0}`
        : item.entry.name;
      const name = mapExportFitText(ctx, displayName, nameMax);
      ctx.fillStyle = colors.ink;
      ctx.fillText(name, x + 22, cy + 0.5);

      let tagX = x + colW - tagsW;
      if (tagText) {
        mapExportDrawPill(ctx, tagX, cy, tagW, tagText, {
          fill: mapExportMix(tagInfo.color, colors.bg, 0.15),
          stroke: mapExportMix(tagInfo.color, colors.bg, 0.48),
          text: mapExportMix(tagInfo.color, colors.ink, 0.68),
          font: MAP_EXPORT_PILL_FONT_TAG
        });
        tagX += tagW + (rarityW || chanceW ? MAP_EXPORT_PILL_GAP : 0);
      }
      if (rarityName) {
        const color = mapRarityColor(item.entry.rarity) || colors.muted;
        mapExportDrawPill(ctx, tagX, cy, rarityW, rarityName, {
          fill: mapExportMix(color, colors.bg, 0.16),
          stroke: mapExportMix(color, colors.bg, 0.52),
          text: mapExportMix(color, colors.ink, 0.62),
          font: MAP_EXPORT_PILL_FONT_RARITY
        });
        tagX += rarityW + (chanceText ? MAP_EXPORT_PILL_GAP : 0);
      }
      if (chanceText) {
        mapExportDrawPill(ctx, tagX, cy, chanceW, chanceText, {
          fill: colors.accentSoft,
          stroke: mapExportMix(colors.accent, colors.bg, 0.45),
          text: colors.accentInk,
          font: MAP_EXPORT_PILL_FONT_CHANCE
        });
      }
    });
  }

  if (layout.steps.length) {
    const stepsTop = layout.stepsTop;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = colors.ink;
    ctx.font = `600 13px ${MAP_EXPORT_FONT_SANS}`;
    ctx.fillText('Шаги маршрута', layout.padX, stepsTop + 18);
    let stepY = stepsTop + layout.stepTitleH + 12;
    layout.steps.forEach((row) => {
      const x = layout.padX + (row.indent ? 16 : 0);
      ctx.font = row.tone === 'danger' ? `600 12px ${MAP_EXPORT_FONT_SANS}` : `12px ${MAP_EXPORT_FONT_SANS}`;
      ctx.fillStyle = row.tone === 'danger'
        ? colors.danger
        : (row.tone === 'good' ? colors.good : (row.tone === 'muted' ? colors.muted : colors.ink));
      ctx.fillText(mapExportFitText(ctx, row.text, layout.width - layout.padX * 2 - (row.indent ? 16 : 0)), x, stepY);
      stepY += layout.stepRowH;
    });
  }

  return canvas;
}

let mapExportBusy = false;

async function withMapExport(task) {
  if (mapExportBusy) return;
  mapExportBusy = true;
  try {
    await task();
  } catch (err) {
    console.warn('Карта: не удалось собрать изображение', err);
    toast('Не удалось собрать изображение карты');
  } finally {
    mapExportBusy = false;
  }
}

function mapExportFileStamp(date) {
  const pad2 = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}-${pad2(date.getHours())}-${pad2(date.getMinutes())}-${pad2(date.getSeconds())}`;
}

function downloadMapImage() {
  return withMapExport(async () => {
    const canvas = await mapExportCanvas(mapSelectedItems(), mapRouteList());
    const blob = await mapExportImageBlob(canvas, true);
    if (!blob) throw new Error('no blob');
    const ext = blob.type === 'image/webp' ? 'webp' : 'png';
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `eon-map-${mapExportFileStamp(new Date())}.${ext}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast(ext === 'webp' ? 'Карта сохранена в WebP' : 'Карта сохранена в PNG');
  });
}

function copyMapImage() {
  if (!navigator.clipboard || !window.ClipboardItem) {
    toast('Буфер обмена недоступен — скачайте картинку');
    return;
  }
  return withMapExport(async () => {
    const canvas = await mapExportCanvas(mapSelectedItems(), mapRouteList());
    const png = await canvasToBlob(canvas, 'image/png');
    if (!png) throw new Error('no blob');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    toast('Карта скопирована в буфер');
  });
}

function mapIsFullscreen() {
  return document.fullscreenElement === detail;
}

function syncMapFullscreenButton() {
  const btn = detail.querySelector('[data-act="mapfullscreen"]');
  if (!btn) return;
  const on = mapIsFullscreen();
  btn.textContent = on ? '✕ Выйти из фулскрина' : '⛶ Фулскрин';
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  btn.title = on ? 'Выйти из полноэкранного режима' : 'Развернуть карту на весь экран';
}

function mapZoomClamp(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return MAP_ZOOM_MIN;
  return Math.max(MAP_ZOOM_MIN, Math.min(MAP_ZOOM_MAX, Math.round(num * 100) / 100));
}

function applyMapZoom() {
  const scroll = detail.querySelector('.map-scroll');
  if (!scroll) return;
  const svg = scroll.querySelector('.map-svg');
  if (!svg) return;
  const zoomed = mapZoom > MAP_ZOOM_MIN + 0.001;
  const fullscreen = mapIsFullscreen();
  scroll.classList.toggle('zoomed', zoomed);
  scroll.classList.toggle('map-lowzoom', mapZoom < MAP_ZOOM_LOW);
  if (fullscreen) {
    svg.style.width = '';
    svg.style.height = zoomed ? `${(mapZoom * 100).toFixed(1)}%` : '';
  } else {
    svg.style.height = '';
    svg.style.width = zoomed ? `${(mapZoom * 100).toFixed(1)}%` : '';
  }
  const val = detail.querySelector('[data-map-zoom-val]');
  if (val) val.textContent = `${Math.round(mapZoom * 100)}%`;
  const out = detail.querySelector('[data-act="mapzoomout"]');
  const inb = detail.querySelector('[data-act="mapzoomin"]');
  const reset = detail.querySelector('[data-act="mapzoomreset"]');
  if (out) out.disabled = mapZoom <= MAP_ZOOM_MIN + 0.001;
  if (inb) inb.disabled = mapZoom >= MAP_ZOOM_MAX - 0.001;
  if (reset) reset.disabled = !zoomed;
}

function setMapZoom(next, anchor) {
  const target = mapZoomClamp(next);
  const scroll = detail.querySelector('.map-scroll');
  if (!scroll || Math.abs(target - mapZoom) < 0.001) return;
  const svg = scroll.querySelector('.map-svg');
  const oldZoom = mapZoom;
  let contentX = 0;
  let contentY = 0;
  let anchorX = 0;
  let anchorY = 0;
  if (svg) {
    anchorX = anchor && Number.isFinite(anchor.x)
      ? Math.max(0, Math.min(scroll.clientWidth, anchor.x))
      : scroll.clientWidth / 2;
    anchorY = anchor && Number.isFinite(anchor.y)
      ? Math.max(0, Math.min(scroll.clientHeight, anchor.y))
      : scroll.clientHeight / 2;
    contentX = (scroll.scrollLeft + anchorX) / oldZoom;
    contentY = (scroll.scrollTop + anchorY) / oldZoom;
  }
  mapZoom = target;
  applyMapZoom();
  if (svg) {
    const ratio = target / oldZoom;
    // Форсируем пересчёт размеров, чтобы прокрутка сразу встала по нужной точке.
    void svg.offsetWidth;
    scroll.scrollLeft = contentX * ratio - anchorX;
    scroll.scrollTop = contentY * ratio - anchorY;
  }
}

function stepMapZoom(direction, anchor) {
  setMapZoom(direction > 0 ? mapZoom * MAP_ZOOM_STEP : mapZoom / MAP_ZOOM_STEP, anchor);
}

function resetMapZoom() {
  mapZoom = MAP_ZOOM_MIN;
  applyMapZoom();
  const scroll = detail.querySelector('.map-scroll');
  if (scroll) {
    scroll.scrollLeft = 0;
    scroll.scrollTop = 0;
  }
}

function mapLocationsModalHTML(selected) {
  const matches = mapMatchesByHex(selected);
  const hexes = (CK.MAP_LOCATIONS || []).slice().sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const items = hexes.map((hex) => {
    const hits = matches.get(hex.id) || [];
    return `<button class="map-loc-list-btn${hits.length ? ' has-match' : ''}" type="button" data-maploc-open="${esc(hex.id)}">
      <span class="map-loc-list-name">${esc(hex.name)}</span>
      ${hits.length ? `<span class="map-loc-list-badge">${hits.length}</span>` : ''}
    </button>`;
  }).join('');
  return `<div class="modal-card map-loc-list-modal">
    <div class="modal-head">
      <h2>Локации мира</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">
      <p class="hint">Выберите локацию, чтобы открыть список её ресурсов. Число показывает, сколько выбранных ресурсов есть в этой локации.</p>
      <div class="map-loc-list">${items}</div>
    </div>
    <div class="modal-foot">
      <span class="spacer"></span>
      <button class="btn ghost" type="button" data-close>Закрыть</button>
    </div>
  </div>`;
}

function openMapLocations() {
  openModal(mapLocationsModalHTML(mapSelectedItems()));
}

function renderMap(options) {
  const preserveScroll = !!(options && options.preserveScroll);
  const active = document.activeElement;
  const activeRes = active && active.dataset ? (active.dataset.mapRes || '') : '';
  const keepFocus = !!(active && active.id === 'mapSearch');
  const keepFocusId = active && (active.id === 'mapRouteAttr' || active.id === 'mapRouteFatigue')
    ? active.id
    : '';
  const caret = keepFocus ? active.selectionStart : null;
  const prevList = detail.querySelector('.map-picker-list');
  const panelScroll = prevList ? prevList.scrollTop : 0;
  const prevMapScroll = detail.querySelector('.map-scroll');
  const mapScrollLeft = prevMapScroll ? prevMapScroll.scrollLeft : 0;
  const mapScrollTop = prevMapScroll ? prevMapScroll.scrollTop : 0;
  const pageScrollY = preserveScroll ? window.scrollY : null;

  detail.dataset.recipeId = '';
  document.title = 'Карта — Чек-лист';

  const data = mapPickerState();
  const selected = data.selected;
  const route = mapRouteList();
  const fatigueAttrs = CK.MAP_FATIGUE_ATTRS || [];
  const currentAttr = CK.mapFatigueAttr ? CK.mapFatigueAttr(state.mapRouteAttr) : { id: 'body', label: 'Тело', gain: 10 };
  const showRouteSettings = state.mapRouteMode || route.length > 0;
  const routeSettingsHTML = showRouteSettings
    ? `<div class="map-route-settings">
        <label class="map-route-field" for="mapRouteAttr">
          <span>Старший атрибут</span>
          <select id="mapRouteAttr" title="Старший открытый атрибут ветви: он задаёт прибавку (+) (Reverse Stamina) за переход">${fatigueAttrs.map((attr) => (
            `<option value="${esc(attr.id)}"${attr.id === currentAttr.id ? ' selected' : ''}>${esc(attr.label)} (+${fmt(attr.gain)})</option>`
          )).join('')}</select>
        </label>
        <label class="map-route-field" for="mapRouteFatigue">
          <span>Текущее ДУ</span>
          <input id="mapRouteFatigue" type="number" inputmode="numeric" min="0" max="${CK.MAP_FATIGUE_MAX || 100}" step="1" value="${fmt(state.mapRouteFatigue || 0)}" title="Текущее накопление Reverse Stamina (+) перед началом маршрута; при 100 переход невозможен">
        </label>
        <label class="map-route-opt" for="mapRouteSteps" title="Добавлять пошаговую транскрипцию маршрута («Шаги маршрута») в скачиваемое изображение карты">
          <input type="checkbox" id="mapRouteSteps"${state.mapRouteSteps ? ' checked' : ''}>
          <span>Шаги маршрута на картинке</span>
        </label>
      </div>`
    : '';
  const fullscreen = mapIsFullscreen();
  const selectableAtlas = mapSelectableAtlas();
  const metaText = `${(CK.MAP_LOCATIONS || []).length} локаций · ${fmt(selectableAtlas.length)} ресурсов с локациями в атласе`;
  const selectedKeys = new Set(selected.map((item) => item.key));
  const viewKeys = mapResourceKeysForRecipes(countedRecipes().filter((recipe) => recipe.inSummary));
  const countedKeys = mapResourceKeysForRecipes(countedRecipes());
  const hasUnselected = (keys) => keys.some((key) => !selectedKeys.has(key));
  const canMarkView = hasUnselected(viewKeys);
  const canMarkAll = hasUnselected(countedKeys);

  detail.innerHTML = `<div class="map-page${state.mapRouteMode ? ' route-mode' : ''}">
    <div class="detail-head">
      <div class="kicker"><span>Карта мира</span></div>
      <div class="title-row"><h1>Локации и ресурсы</h1></div>
      <div class="meta">
        <span class="map-meta-desktop">${esc(metaText)}. Расположение и связи гексов как на eonsveta.com/map; нажмите на гекс, чтобы открыть список ресурсов локации, или включите «Рисовать маршрут».</span>
        <span class="map-meta-mobile">${esc(metaText)}. Нажмите на гекс, чтобы открыть ресурсы локации, или включите «Рисовать маршрут».</span>
      </div>
    </div>
    <div class="map-layout">
      <section class="map-board-card" aria-label="Карта мира">
        <div class="map-selection">
          <div class="map-selection-head">
            <b>${selected.length ? `На карте: ${selected.length} ${plural(selected.length, 'ресурс', 'ресурса', 'ресурсов')}` : 'Ресурсы не выбраны'}</b>
            <div class="map-selection-actions">
              <button class="map-clear map-jump-btn" type="button" data-act="mapresources" title="Перейти к выбору ресурсов">＋ Ресурсы</button>
              <button class="map-clear" type="button" data-act="maplocations" title="Показать список всех локаций">☰ Локации</button>
              ${selected.length ? '<button class="map-clear" type="button" data-act="mapclear">Снять выбор</button>' : ''}
              <button class="map-clear" type="button" data-act="mapsave" title="Сохранить выбранные ресурсы и маршрут локально в этом браузере">💾 Сохранить локально</button>
              <button class="map-clear" type="button" data-act="mapexport" title="Скачать карту с выбранными ресурсами и маршрутом в WebP или PNG на устройство">⬇ Картинка</button>
              <button class="map-clear" type="button" data-act="mapcopy" title="Скопировать карту с выбранными ресурсами в буфер обмена">Копировать</button>
              <button class="map-clear map-full-btn" type="button" data-act="mapfullscreen" aria-pressed="${fullscreen ? 'true' : 'false'}" title="${fullscreen ? 'Выйти из полноэкранного режима' : 'Развернуть карту на весь экран'}">${fullscreen ? '✕ Выйти из фулскрина' : '⛶ Фулскрин'}</button>
            </div>
          </div>
          <div class="map-route-controls${state.mapRouteMode ? ' on' : ''}">
            <label class="map-route-check" for="mapRouteMode">
              <input type="checkbox" id="mapRouteMode"${state.mapRouteMode ? ' checked' : ''}>
              <span>Рисовать маршрут</span>
            </label>
            ${routeSettingsHTML}
            <span class="map-route-tip">${state.mapRouteMode
              ? `Клик по гексу продолжает маршрут; повторный клик по текущей локации — перерыв на 1 час (−${fmt(CK.MAP_FATIGUE_HOUR || 10)} (+)). ПКМ или долгое нажатие по гексу — отменить ход к нему или убрать привал. Отдых доступен с начала пути (в запасе только 1), после использования — КД ${fmt(CK.MAP_REST_HOURS || 6)} ч; сбрасывает (+). Список ресурсов локации — кнопкой «☰ Локации».`
              : 'Отдельный режим: включите галочку и кликайте по гексам, чтобы проложить путь. Стоимость перехода зависит от накопления (+); повторный клик по текущей локации ставит перерыв, ПКМ или долгое нажатие по гексу отменяет ход к нему или привал. Отдых: в запасе максимум 1, после использования КД 6 ч.'}</span>
          </div>
          <div class="map-bulk">
            <button class="btn ghost small" type="button" data-act="mapmarkview"${canMarkView ? '' : ' disabled'} title="Отметить на карте ресурсы рецептов, отмеченных «★ В сводке». Ресурсы, доступные везде, не отмечаются.">Отметить всё в выборке</button>
            <button class="btn ghost small" type="button" data-act="mapmarkall"${canMarkAll ? '' : ' disabled'} title="Отметить на карте ресурсы всех рецептов, кроме исключённых из расчётов. Ресурсы, доступные везде, не отмечаются.">Отметить всё подсчитанное</button>
          </div>
          <div class="map-bulk-note">«Выборка» — рецепты с отметкой «★ В сводке». Ресурсы, доступные во всех локациях, на карте не отмечаются.</div>
          ${mapLegendHTML(selected)}
        </div>
        <div class="map-viewport">
          <div class="map-scroll">${mapSvgHTML(selected, route)}</div>
          <div class="map-zoom" role="group" aria-label="Масштаб карты">
            <button class="map-zoom-btn" type="button" data-act="mapzoomout" aria-label="Уменьшить масштаб" title="Уменьшить">−</button>
            <span class="map-zoom-val" data-map-zoom-val>100%</span>
            <button class="map-zoom-btn" type="button" data-act="mapzoomin" aria-label="Увеличить масштаб" title="Увеличить">＋</button>
            <button class="map-zoom-btn map-zoom-reset" type="button" data-act="mapzoomreset" aria-label="Показать всю карту" title="Показать всю карту">↺</button>
          </div>
        </div>
        ${mapRouteSummaryHTML(selected, route)}
        ${mapRouteSlotsHTML(route)}
      </section>
      <aside class="map-side" aria-label="Выбор ресурсов">
        <div class="map-picker-head">
          <input id="mapSearch" type="search" placeholder="Поиск ресурса…" value="${esc(state.mapQuery || '')}" aria-label="Поиск ресурса на карте" autocomplete="off" spellcheck="false">
          <div class="map-picker-meta">
            <span data-map-count>${esc(mapPickerCountText(data))}</span>
            <button class="map-jump-up" type="button" data-act="maptop">↑ К карте</button>
          </div>
        </div>
        <div class="map-picker-list" data-map-picker>${mapPickerListHTML(data)}</div>
      </aside>
    </div>
  </div>`;

  const nextList = detail.querySelector('.map-picker-list');
  if (nextList) nextList.scrollTop = panelScroll;
  applyMapZoom();
  const nextMapScroll = detail.querySelector('.map-scroll');
  if (nextMapScroll) {
    nextMapScroll.scrollLeft = mapScrollLeft;
    nextMapScroll.scrollTop = mapScrollTop;
  }
  if (pageScrollY != null) {
    try { window.scrollTo({ top: pageScrollY, left: window.scrollX, behavior: 'instant' }); }
    catch (err) { window.scrollTo(0, pageScrollY); }
  }
  if (keepFocus) {
    const input = $('#mapSearch', detail);
    if (input) {
      input.focus();
      if (caret != null) {
        try { input.setSelectionRange(caret, caret); } catch (err) { /* ignore */ }
      }
    }
  } else if (keepFocusId) {
    const field = document.getElementById(keepFocusId);
    if (field && detail.contains(field)) {
      try { field.focus({ preventScroll: true }); } catch (err) { field.focus(); }
    }
  } else if (activeRes) {
    const target = Array.prototype.slice.call(detail.querySelectorAll('[data-map-res]'))
      .find((el) => el.dataset.mapRes === activeRes);
    if (target) {
      try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
    }
  }
}

function mapEntriesByActivity(entries) {
  const rank = new Map((CK.ATLAS_RARITY_ORDER || []).map((code, index) => [code, index]));
  const order = CK.ATLAS_ACTIVITIES || [];
  const groups = new Map();
  entries.forEach((entry) => {
    if (!groups.has(entry.activity)) groups.set(entry.activity, []);
    groups.get(entry.activity).push(entry);
  });
  return [...groups.keys()]
    .sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b, 'ru');
    })
    .map((activity) => ({
      activity,
      entries: groups.get(activity).slice().sort((a, b) => (
        ((rank.get(a.rarity) ?? 99) - (rank.get(b.rarity) ?? 99)) || a.name.localeCompare(b.name, 'ru')
      ))
    }));
}

function mapLocationRowHTML(entry, selectable) {
  const canPick = selectable !== false && CK.mapEntrySelectable(entry);
  const selected = canPick && mapSelectedList().includes(entry.key);
  const meta = [
    entry.upto ? `до: ${entry.upto}` : '',
    entry.stock ? `запас: ${entry.stock}` : ''
  ].filter(Boolean).join(' · ');
  const actionHTML = canPick
    ? `<button class="map-loc-pick${selected ? ' on' : ''}" type="button" data-map-pick="${esc(entry.key)}" title="${selected ? 'Ресурс уже выбран на карте' : 'Показать ресурс на карте'}">${selected ? '✓ На карте' : '＋ На карту'}</button>`
    : '<span class="map-loc-everywhere" title="Ресурс доступен во всех локациях и не отмечается на карте">Везде</span>';
  return `<div class="map-loc-row">
    <span class="map-loc-name">${esc(entry.name)}</span>${resourceTagHTML(entry, 'res-tag-sm')}${mapRarityHTML(entry.rarity)}${mapChanceHTML(entry)}
    ${meta ? `<span class="map-loc-meta">${esc(meta)}</span>` : ''}
    ${actionHTML}
  </div>`;
}

function mapLocationGroupsHTML(entries, selectable) {
  return mapEntriesByActivity(entries).map((group) => `<section class="map-loc-group">
    <h3>${esc(group.activity)}<span>${group.entries.length}</span></h3>
    <div class="map-loc-items">${group.entries.map((entry) => mapLocationRowHTML(entry, selectable)).join('')}</div>
  </section>`).join('');
}

function openResourceOnMap(key) {
  const entry = (CK.ATLAS || []).find((item) => item.key === key);
  if (!entry) {
    toast('Ресурс не найден в атласе');
    return false;
  }
  if (!CK.mapEntrySelectable(entry)) {
    toast(entry.allLocations
      ? `«${entry.name}» доступен во всех локациях — на карте не отмечается`
      : `У ресурса «${entry.name}» нет привязанных локаций на карте`);
    return false;
  }
  const list = mapSelectedList().slice();
  const already = list.includes(key);
  if (!already) {
    list.push(key);
    state.mapSelected = list;
    saveState();
  }
  if (modal.open) modal.close();
  if (state.view !== 'map') setView('map');
  else renderMap({ preserveScroll: true });
  toast(already ? `Ресурс «${entry.name}» уже выбран на карте` : `Ресурс «${entry.name}» показан на карте`);
  return true;
}

function openMapLocation(hexId) {
  const hex = (CK.MAP_LOCATIONS || []).find((item) => item.id === hexId);
  if (!hex) return;
  const entries = CK.mapLocationEntries(hex);
  const specific = entries.filter((entry) => !entry.allLocations);
  const common = entries.filter((entry) => entry.allLocations);
  openModal(`<div class="modal-card map-loc-modal">
    <div class="modal-head">
      <h2>${esc(hex.name)}</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">
      <p class="hint">Ресурсы атласа для этой локации. Кнопка «На карту» добавит ресурс в выбор и подсветит его на карте. Ресурсы, доступные во всех локациях, на карте не отмечаются.</p>
      ${specific.length ? mapLocationGroupsHTML(specific, true) : '<p class="where-meta">В этой локации нет ресурсов, привязанных только к ней.</p>'}
      ${common.length ? `<details class="map-loc-common"><summary>Доступно во всех локациях <span>${common.length}</span></summary>${mapLocationGroupsHTML(common, false)}</details>` : ''}
    </div>
    <div class="modal-foot">
      <button class="btn ghost small" type="button" data-maplocations>← Все локации</button>
      <span class="spacer"></span>
      <button class="btn ghost" type="button" data-close>Закрыть</button>
    </div>
  </div>`);
}

/* ---------- Опции и очередь редактора ---------- */
function readSavedEditorToken() {
  try {
    return localStorage.getItem(EDITOR_TOKEN_KEY) || '';
  } catch (err) {
    return '';
  }
}

function saveEditorToken(token) {
  try {
    if (token) localStorage.setItem(EDITOR_TOKEN_KEY, token);
    else localStorage.removeItem(EDITOR_TOKEN_KEY);
  } catch (err) { /* localStorage может быть недоступен */ }
  try {
    document.dispatchEvent(new CustomEvent('eon-editor-token-change'));
  } catch (err) { /* ignore */ }
}

function syncOptionsTokenState() {
  if (optionsTokenLoaded) return;
  optionsTokenLoaded = true;
  const saved = readSavedEditorToken();
  if (saved) {
    optionsToken = saved;
    optionsRemember = true;
  }
}

function sanitizeEditorQueue(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry) => {
    if (!entry || typeof entry !== 'object') return null;
    const text = String(entry.text || '').trim();
    if (!text) return null;
    return {
      id: String(entry.id || '').trim(),
      num: Math.max(0, Math.floor(Number(entry.num) || 0)),
      type: String(entry.type || '').trim(),
      rarity: String(entry.rarity || '').trim(),
      title: String(entry.title || '').trim() || 'Без названия',
      displayTitle: String(entry.displayTitle || '').trim(),
      modified: !!entry.modified,
      text,
      queuedAt: Number(entry.queuedAt) || 0
    };
  }).filter(Boolean).slice(0, 200);
}

function readEditorQueue() {
  try {
    const raw = localStorage.getItem(EDITOR_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return sanitizeEditorQueue(Array.isArray(parsed) ? parsed : (parsed && parsed.items));
  } catch (err) {
    return [];
  }
}

function writeEditorQueue(queue) {
  try {
    localStorage.setItem(EDITOR_QUEUE_KEY, JSON.stringify(sanitizeEditorQueue(queue)));
    return true;
  } catch (err) {
    console.warn('Не удалось сохранить очередь редактора', err);
    toast('Не удалось сохранить очередь редактора в браузере');
    return false;
  }
}

function queueRecipesForEditor(recipes, navigate) {
  const targets = (Array.isArray(recipes) ? recipes : [recipes]).filter(Boolean);
  if (!targets.length) return 0;
  const queue = readEditorQueue();
  const now = Date.now();
  targets.forEach((recipe) => {
    const original = String(recipe.originalTitle || '').trim();
    const displayTitle = String(recipe.title || '').trim();
    const title = displayTitle === EDITED_TITLE && original ? original : (displayTitle || 'Без названия');
    const entry = {
      id: String(recipe.id || ''),
      num: Math.max(0, Math.floor(Number(recipe.num) || 0)),
      type: String(recipe.type || '').trim(),
      rarity: String(recipe.rarity || '').trim(),
      title,
      displayTitle,
      modified: !!recipe.modified || displayTitle === EDITED_TITLE,
      text: recipeToText(Object.assign({}, recipe, { title })),
      queuedAt: now
    };
    const index = queue.findIndex((item) => (
      entry.id ? item.id === entry.id : (item.num === entry.num && item.title === entry.title)
    ));
    if (index >= 0) queue[index] = entry;
    else queue.push(entry);
  });
  if (!writeEditorQueue(queue)) return 0;
  toast(`В очередь редактора: ${fmt(targets.length)} ${plural(targets.length, 'рецепт', 'рецепта', 'рецептов')}`);
  if (navigate) {
    window.location.href = 'editor.html?queue=1';
  }
  return targets.length;
}

async function githubApi(path, token) {
  const response = await fetch(`https://api.github.com${path}`, {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28'
    },
    cache: 'no-store'
  });
  const raw = await response.text();
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch (err) { /* ответ может быть не JSON */ }
  if (!response.ok) {
    if (response.status === 401) throw new Error('GitHub отклонил токен (401). Проверьте, что он не истёк.');
    if (response.status === 403) throw new Error('У токена нет доступа к репозиторию (403).');
    throw new Error((data && data.message) || `GitHub API: HTTP ${response.status}`);
  }
  return data;
}

async function verifyOptionsToken() {
  if (optionsBusy) return;
  const token = String(optionsToken || '').trim();
  if (!token) {
    optionsStatus = { kind: 'error', text: 'Введите GitHub token.' };
    renderOptions();
    return;
  }
  optionsBusy = true;
  optionsStatus = { kind: 'work', text: 'Проверяем токен через GitHub API…' };
  renderOptions();
  try {
    const user = await githubApi('/user', token);
    const login = String((user && user.login) || '');
    if (login.toLowerCase() !== GH_OWNER.toLowerCase()) {
      throw new Error(`Токен принадлежит «${login || 'неизвестно'}», а редактирование разрешено только владельцу «${GH_OWNER}».`);
    }
    const repo = await githubApi(`/repos/${GH_OWNER}/${GH_REPO}`, token);
    const permissions = (repo && repo.permissions) || {};
    if (!permissions.push && !permissions.admin && !permissions.maintain) {
      throw new Error(`У токена нет права push в ${GH_OWNER}/${GH_REPO}.`);
    }
    if (optionsRemember) {
      optionsToken = token;
      saveEditorToken(token);
    }
    optionsStatus = {
      kind: 'ok',
      text: `Владелец ${login} подтверждён. Публикация в ${GH_OWNER}/${GH_REPO} разрешена.`
    };
  } catch (err) {
    optionsStatus = {
      kind: 'error',
      text: err && err.message ? err.message : 'Не удалось проверить токен.'
    };
  } finally {
    optionsBusy = false;
    if (state.view === 'options') renderOptions();
  }
}

function renderOptions() {
  syncOptionsTokenState();
  const queue = readEditorQueue();
  const modified = state.recipes.filter((recipe) => recipe.modified || recipe.title === EDITED_TITLE);
  const prevOwner = detail.querySelector('details.options-owner');
  const hasOwnerData = !!(readSavedEditorToken() || String(optionsToken || '').trim() || optionsStatus.text || optionsRemember || queue.length || modified.length);
  const ownerOpen = prevOwner ? prevOwner.open : hasOwnerData;
  const statusHTML = optionsStatus.text
    ? `<div class="options-status${optionsStatus.kind ? ` ${optionsStatus.kind}` : ''}" role="status">${esc(optionsStatus.text)}</div>`
    : '';
  const queueHTML = queue.length
    ? queue.map((entry, index) => {
        const color = RARITY && RARITY[entry.rarity] ? (CK.RARITY_COLORS[entry.rarity] || 'var(--muted)') : 'var(--muted)';
        const rarityText = entry.rarity ? (rarityLabel(entry.rarity) || entry.rarity) : 'редкость не указана';
        const marker = entry.displayTitle === EDITED_TITLE && entry.title !== EDITED_TITLE
          ? ` · в чек-листе: ${EDITED_TITLE}`
          : '';
        return `<div class="queue-row">
          <span class="rarity" style="--rar:${esc(color)}" title="${esc(rarityText)}">${esc(entry.rarity || '?')}</span>
          <div class="queue-main">
            <div class="queue-title">${esc(entry.title || 'Без названия')}</div>
            <div class="queue-meta">${entry.num ? `№${esc(entry.num)} · ` : ''}${esc(rarityText)}${esc(marker)}</div>
          </div>
          <button class="btn ghost small" type="button" data-act="queue-remove" data-queue-idx="${index}" aria-label="Убрать «${esc(entry.title)}» из очереди">Убрать</button>
        </div>`;
      }).join('')
    : '<div class="options-empty">Очередь пуста. Откройте рецепт и нажмите «⋯ Ещё → В редактор» или добавьте все изменённые рецепты.</div>';

  const settings = normalizeSettings(state.settings);
  detail.innerHTML = `<div class="detail-head options-head">
      <div class="kicker"><span>Чек-лист</span></div>
      <div class="title-row"><h1>Опции</h1></div>
      <p class="meta">Настройки чек-листа, горячие клавиши, проверка владельца по GitHub-токену и очередь изменений для редактора каталога.</p>
    </div>
    <section class="options-card">
      <h2>Настройки чек-листа</h2>
      <p class="hint">Сохраняются в этом браузере вместе с рецептами и инвентарём.</p>
      <div class="options-settings">
        <label class="options-setting">
          <input type="checkbox" data-setting="confirmDelete"${settings.confirmDelete ? ' checked' : ''}>
          <span class="options-setting-text">
            <b>Спрашивать перед удалением рецепта</b>
            <span>Подтверждение при удалении одного рецепта. Массовое удаление и так спрашивает подтверждение.</span>
          </span>
        </label>
        <label class="options-setting">
          <input type="checkbox" data-setting="compactList"${settings.compactList ? ' checked' : ''}>
          <span class="options-setting-text">
            <b>Компактный список рецептов</b>
            <span>Уменьшает отступы и скрывает полосу прогресса — на экран помещается больше рецептов.</span>
          </span>
        </label>
      </div>
      <div class="options-actions">
        <button class="btn ghost" type="button" data-act="hotkeys-help">Горячие клавиши</button>
        <button class="btn ghost" type="button" data-act="settings-reset-filters">Сбросить поиск и фильтры</button>
      </div>
    </section>
    <details class="options-card options-owner"${ownerOpen ? ' open' : ''}>
      <summary class="options-owner-summary">
        <span class="options-owner-title">Для владельца</span>
        <span class="options-owner-hint">GitHub-токен и очередь редактора</span>
      </summary>
      <div class="options-owner-body">
        <section class="options-sub">
          <h3>Доступ владельца <span class="count">GitHub</span></h3>
          <p class="hint">Токен проверяется только через <code>api.github.com</code>: владелец <code>${esc(GH_OWNER)}</code> и право push в <code>${esc(GH_REPO)}</code>. Токен не отправляется никуда, кроме GitHub, и не попадает в репозиторий.</p>
          <div class="options-token-row">
            <label class="options-token-field" for="optionsToken">
              <span>GitHub token (fine-grained PAT или classic с правом repo)</span>
              <input id="optionsToken" type="${optionsTokenVisible ? 'text' : 'password'}" value="${esc(optionsToken)}" autocomplete="off" spellcheck="false" placeholder="github_pat_… / ghp_…">
            </label>
            <button class="btn ghost" type="button" data-act="options-token-toggle">${optionsTokenVisible ? 'Скрыть' : 'Показать'}</button>
            <button class="btn primary" type="button" data-act="options-token-check"${optionsBusy ? ' disabled' : ''}>${optionsBusy ? 'Проверка…' : 'Проверить токен'}</button>
          </div>
          <label class="sum-check options-remember"><input type="checkbox" id="optionsRemember"${optionsRemember ? ' checked' : ''}> Запомнить токен в этом браузере (localStorage)</label>
          ${statusHTML}
        </section>
        <section class="options-sub">
          <h3>Очередь редактора <span class="count">${fmt(queue.length)}</span></h3>
          <p class="hint">Ручные изменения складываются в очередь, а в редакторе подставляются в текст с исходными названиями — так сверка находит существующие записи каталога. Публикация и коммит запускаются только вручную в редакторе. Редактирование доступно всем: меняются только локальные данные чек-листа.</p>
          <div class="options-actions">
            <button class="btn primary" type="button" data-act="queue-open"${queue.length ? '' : ' disabled'}>Открыть редактор</button>
            <button class="btn ghost" type="button" data-act="queue-add-modified"${modified.length ? '' : ' disabled'}>Добавить все изменённые${modified.length ? ` (${fmt(modified.length)})` : ''}</button>
            <button class="btn ghost" type="button" data-act="queue-clear"${queue.length ? '' : ' disabled'}>Очистить очередь</button>
          </div>
          <div class="queue-list">${queueHTML}</div>
        </section>
      </div>
    </details>`;
}

function ensureQuickCatalog() {
  if (catalogState.loaded || catalogState.error || !quickSearchState) return;
  if (quickSearchState.catalogWaiting) return;
  quickSearchState.catalogWaiting = true;
  loadCatalog()
    .then(() => {
      if (!quickSearchState) return;
      quickSearchState.catalogWaiting = false;
      renderQuickResults();
    })
    .catch(() => {
      if (!quickSearchState) return;
      quickSearchState.catalogWaiting = false;
      renderQuickResults();
    });
}

function quickSearchResults(query) {
  const raw = String(query || '').trim();
  const terms = searchTerms(raw);
  const results = [];
  if (!terms.length) {
    QUICK_SECTIONS.forEach((section) => {
      results.push({
        type: 'section',
        view: section.view,
        title: section.title,
        subtitle: section.hint,
        icon: section.icon,
        kind: 'Раздел'
      });
    });
    return results;
  }

  state.recipes.filter((recipe) => matchesQuery(recipe, raw)).slice(0, 8).forEach((recipe) => {
    const ready = stats(recipe).ready;
    const meta = [
      rarityLabel(recipe.rarity) || '',
      recipe.type ? `[${recipe.type}]` : '',
      ready ? 'готов' : ''
    ].filter(Boolean).join(' · ');
    results.push({
      type: 'checklist',
      recipeId: recipe.id,
      title: recipe.title,
      subtitle: meta || 'Рецепт чек-листа',
      icon: '📋',
      kind: ready ? 'Готов' : 'Открыть'
    });
  });

  if (catalogState.loaded) {
    const existingKeys = new Set(state.recipes.map(checklistRecipeKey));
    let added = 0;
    for (const recipe of catalogState.recipes) {
      if (added >= 8) break;
      if (existingKeys.has(checklistRecipeKey(recipe))) continue;
      if (!catalogMatchesQuery(recipe, raw)) continue;
      const meta = [
        rarityLabel(recipe.rarity) || '',
        recipe.type ? `[${recipe.type}]` : '',
        `${recipe.items.length} ${plural(recipe.items.length, 'позиция', 'позиции', 'позиций')}`
      ].filter(Boolean).join(' · ');
      results.push({
        type: 'catalog',
        key: recipe.key,
        title: recipe.title,
        subtitle: meta || 'Рецепт каталога',
        icon: '📚',
        kind: 'Добавить'
      });
      added += 1;
    }
  }

  const atlasMatches = (CK.ATLAS || []).filter((entry) => {
    const haystack = [
      entry.name, entry.rarity, entry.rarityWord || '', entry.activity,
      catInfo(entry.cat).label,
      entry.allLocations ? 'все локации' : (entry.locations || []).join(' '),
      entry.chance || '', entry.stock || ''
    ].join(' ');
    return textMatchesTerms(haystack, terms);
  }).slice(0, 8);
  atlasMatches.forEach((entry) => {
    const selectable = !!(CK.mapEntrySelectable && CK.mapEntrySelectable(entry));
    const where = entry.allLocations
      ? 'Все локации'
      : ((entry.locations || []).slice(0, 2).join(', ') || 'Нет локаций');
    results.push({
      type: 'atlas',
      key: entry.key,
      title: entry.name,
      subtitle: [entry.activity, rarityLabel(entry.rarity) || entry.rarity, where].filter(Boolean).join(' · '),
      icon: '⛏',
      kind: selectable ? 'На карту' : 'Везде'
    });
  });

  (CK.MAP_LOCATIONS || []).filter((hex) => textMatchesTerms(hex.name, terms)).slice(0, 8).forEach((hex) => {
    results.push({
      type: 'location',
      hexId: hex.id,
      title: hex.name,
      subtitle: 'Локация на карте',
      icon: '🗺',
      kind: 'Карта'
    });
  });

  return results;
}

function renderQuickResults() {
  if (!quickSearchState) return;
  const box = $('#quickSearchResults', modal);
  if (!box) return;
  const query = quickSearchState.query || '';
  const trimmed = query.trim();
  const results = quickSearchResults(query);
  quickSearchState.results = results;
  if (!results.length || quickSearchState.active < 0 || quickSearchState.active >= results.length) {
    quickSearchState.active = 0;
  }
  const groupLabels = {
    section: 'Разделы',
    checklist: 'Рецепты в чек-листе',
    catalog: 'Каталог рецептов',
    atlas: 'Ресурсы атласа',
    location: 'Локации карты'
  };
  let html = '';
  let lastType = '';
  results.forEach((result, index) => {
    if (result.type !== lastType) {
      lastType = result.type;
      html += `<div class="qs-group">${esc(groupLabels[result.type] || '')}</div>`;
    }
    const active = index === quickSearchState.active;
    html += `<button class="qs-item${active ? ' active' : ''}" type="button" role="option" aria-selected="${active}" data-qs-index="${index}">
      <span class="qs-icon" aria-hidden="true">${result.icon || '•'}</span>
      <span class="qs-main">
        <span class="qs-title">${trimmed ? highlightText(result.title, trimmed) : esc(result.title)}</span>
        <span class="qs-sub">${esc(result.subtitle || '')}</span>
      </span>
      <span class="qs-kind">${esc(result.kind || '')}</span>
    </button>`;
  });
  if (!results.length) {
    const loadingCatalog = !catalogState.loaded && !catalogState.error && trimmed;
    html = `<div class="qs-empty">
      <div class="qs-empty-title">Ничего не найдено</div>
      <p>${loadingCatalog
        ? 'Каталог ещё загружается — попробуйте через пару секунд.'
        : 'Попробуйте название рецепта, ресурса, локации или раздела.'}</p>
    </div>`;
  }
  box.innerHTML = html;
  const note = $('#qsCatalogNote', modal);
  if (note) {
    if (!trimmed) note.textContent = 'Введите запрос или выберите раздел';
    else if (!catalogState.loaded && !catalogState.error) note.textContent = 'Загружаем каталог рецептов…';
    else if (catalogState.error) note.textContent = 'Каталог недоступен';
    else note.textContent = `Найдено: ${fmt(results.length)}`;
  }
  const activeEl = box.querySelector('.qs-item.active');
  if (activeEl && typeof activeEl.scrollIntoView === 'function') {
    try { activeEl.scrollIntoView({ block: 'nearest' }); } catch (err) { /* ignore */ }
  }
}

function openQuickSearch() {
  usageState = null;
  craftPreviewState = null;
  planState = null;
  quickSearchState = { query: '', active: 0, results: [], catalogWaiting: false };
  openModal(`<div class="modal-card qs-modal">
    <div class="qs-head">
      <span class="qs-search-icon" aria-hidden="true">🔍</span>
      <input class="qs-input" id="quickSearchInput" type="search" placeholder="Рецепт, ресурс, локация или раздел…" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="quickSearchResults" aria-autocomplete="list">
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="qs-results" id="quickSearchResults" role="listbox" aria-label="Результаты поиска"></div>
    <div class="qs-foot">
      <span><kbd>↑</kbd> <kbd>↓</kbd> выбрать</span>
      <span><kbd>Enter</kbd> открыть</span>
      <span><kbd>Esc</kbd> закрыть</span>
      <span class="spacer"></span>
      <span class="qs-note" id="qsCatalogNote"></span>
    </div>
  </div>`);
  renderQuickResults();
  ensureQuickCatalog();
  const input = $('#quickSearchInput', modal);
  if (input) {
    setTimeout(() => {
      try { input.focus(); } catch (err) { /* ignore */ }
    }, 20);
  }
}

function runQuickResult(result) {
  if (!result) return;
  if (result.type === 'section') {
    modal.close();
    setView(result.view);
    return;
  }
  if (result.type === 'checklist') {
    modal.close();
    state.filter = 'all';
    state.query = '';
    if (searchInput) searchInput.value = '';
    saveState();
    selectRecipe(result.recipeId);
    return;
  }
  if (result.type === 'catalog') {
    const recipe = catalogState.byKey.get(result.key || '');
    if (!recipe) return;
    const existing = findRecipeMatch(recipe);
    modal.close();
    if (existing) {
      state.filter = 'all';
      state.query = '';
      if (searchInput) searchInput.value = '';
      saveState();
      selectRecipe(existing.id);
      return;
    }
    const undo = captureUndo(['recipes']);
    const added = addCatalogToChecklist([recipe]);
    if (!added) {
      toast('Рецепт уже в чек-листе');
      return;
    }
    const addedRecipe = findRecipeMatch(recipe);
    state.filter = 'all';
    state.query = '';
    if (searchInput) searchInput.value = '';
    saveState();
    if (addedRecipe) selectRecipe(addedRecipe.id);
    else renderAll();
    const entry = recordUndo(undo, { label: 'Добавление рецепта из каталога' });
    toast('Рецепт из каталога добавлен в чек-лист', {
      label: 'Отменить',
      onClick: () => undoEntry(entry)
    });
    return;
  }
  if (result.type === 'atlas') {
    modal.close();
    openResourceOnMap(result.key);
    return;
  }
  if (result.type === 'location') {
    modal.close();
    setView('map');
    openMapLocation(result.hexId);
  }
}

function openHotkeysHelp() {
  const mac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
  const mod = mac ? '⌘' : 'Ctrl';
  const rows = [
    ['Alt + 1…5', 'Переключить раздел: рецепты, каталог, сводка, инвентарь, карта'],
    [`${mod} + K`, 'Быстрый поиск по чек-листу, каталогу, ресурсам и карте'],
    ['J / K', 'Следующий / предыдущий рецепт в списке (в русской раскладке — О / Л)'],
    ['N', 'Добавить рецепты (в русской раскладке — Т)'],
    ['/', 'Перейти к поиску текущего раздела'],
    [`${mod} + Z`, 'Отменить последнее действие'],
    [`${mod} + Shift + Z или ${mod} + Y`, 'Повторить отменённое действие'],
    [`${mod} + Shift + E`, 'Экспортировать чек-лист в JSON'],
    ['?', 'Открыть эту справку'],
    ['Esc', 'Закрыть окно или меню, выйти из поиска'],
    ['Shift + − / +', 'Изменить запас ресурса на 10'],
    ['ПКМ или долгое нажатие на гексе', 'На карте: отменить ход к локации или убрать привал']
  ];
  const rowsHTML = rows.map(([keys, label]) => `<div class="hotkey-row">
      <span class="hotkey-keys">${keys.split(' + ').map((part) => `<kbd>${esc(part)}</kbd>`).join(' + ')}</span>
      <span class="hotkey-label">${esc(label)}</span>
    </div>`).join('');
  openModal(`<div class="modal-card hotkeys-modal">
    <div class="modal-head">
      <h2>Горячие клавиши</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">
      <p class="hint">Клавиши работают в чек-листе, когда фокус не в поле ввода и не открыто другое окно. Быстрый поиск по ${mod} + K работает всегда.</p>
      <div class="hotkeys-list">${rowsHTML}</div>
    </div>
    <div class="modal-foot">
      <span class="spacer"></span>
      <button class="btn ghost" type="button" data-close>Закрыть</button>
    </div>
  </div>`);
}

function resetAllViewFilters() {
  state.filter = 'all';
  state.query = '';
  if (searchInput) searchInput.value = '';
  state.summaryScope = 'all';
  state.summaryHideDone = false;
  state.sumQuery = '';
  state.invQuery = '';
  state.invHideEnough = false;
  state.invActivity = '';
  state.invRarity = [];
  state.invLocation = [];
  state.catalogQuery = '';
  state.catalogRarity = [];
  state.catalogTags = [];
  catalogLimit = CATALOG_PAGE;
  state.mapQuery = '';
  invLocOpen = false;
  catalogTagsOpen = false;
  saveState();
  renderAll();
  toast('Поиск и фильтры сброшены');
}

function selectRelativeRecipe(delta) {
  if (state.view !== 'recipes') return;
  const list = visibleRecipes();
  if (!list.length) return;
  let index = list.findIndex((recipe) => recipe.id === state.selectedId);
  if (index < 0) index = delta > 0 ? -1 : list.length;
  const nextIdx = Math.max(0, Math.min(list.length - 1, index + delta));
  const next = list[nextIdx];
  if (!next || next.id === state.selectedId) return;
  state.selectedId = next.id;
  saveState();
  renderList();
  renderDetail();
  syncHash();
  closeSidebar();
  const row = Array.from(listEl.querySelectorAll('.ri[data-id]')).find((el) => el.dataset.id === next.id);
  if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
}

function renderAll() {
  ensureSelection();
  updateViewUI();
  updateBackupUI();
  renderList();
  renderCurrent();
  syncHash();
}

function fallbackCopy(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  try { document.execCommand('copy'); } catch (err) { console.warn(err); }
  area.remove();
}

async function copyRecipe(recipe) {
  const text = recipeToText(recipe);
  try {
    await navigator.clipboard.writeText(text);
  } catch (err) {
    fallbackCopy(text);
  }
  toast('Текст рецепта скопирован');
}

function summaryCopyText(entries) {
  const groups = [];
  entries.forEach((entry) => {
    const group = groups.find((item) => item.cat === entry.cat);
    if (group) group.items.push(entry);
    else groups.push({ cat: entry.cat, items: [entry] });
  });
  return groups.map((group) => {
    const lines = [`${catInfo(group.cat).label}:`];
    group.items.forEach((entry) => {
      const rarity = entry.rarity ? ` [${entry.rarity}]` : '';
      const remaining = Math.max(0, entry.need - entry.got);
      let amount;
      if (remaining <= 0) amount = `собрано (${entry.need})`;
      else if (entry.got > 0) amount = `${remaining} из ${entry.need} (осталось)`;
      else amount = String(entry.need);
      lines.push(`${entry.name}${rarity} — ${amount}`);
    });
    return lines.join('\n');
  }).join('\n\n');
}

function summaryEntryCopyText(entry) {
  const lines = [];
  if (entry.name) lines.push('Название: ' + entry.name);
  let atlasEntry = null;
  if (CK.ATLAS) atlasEntry = CK.ATLAS.find((item) => item.key === entry.key) || null;
  if (atlasEntry) {
    if (atlasEntry.allLocations) lines.push('Локации: все локации');
    else if (atlasEntry.locations && atlasEntry.locations.length) lines.push('Локации: ' + atlasEntry.locations.join(', '));
    else lines.push('Локации: нет данных');
  }
  if (entry.recipes && entry.recipes.length) {
    lines.push('Рецепты: ' + entry.recipes.map(function (part) { return part.recipe.num + ' ' + part.recipe.title; }).join(', '));
  }
  return lines.join('\n');
}

async function copySummaryEntry(entry) {
  const text = summaryEntryCopyText(entry);
  try {
    await navigator.clipboard.writeText(text);
  } catch (err) {
    fallbackCopy(text);
  }
  toast('Данные ресурса скопированы');
}

async function copySummaryResources() {
  if (state.view !== 'summary') return;
  const entries = filterSummaryEntries(aggregateResources(summaryRecipes()), state.sumQuery, state.summaryHideDone);
  if (!entries.length) {
    toast('В сводке нет ресурсов для копирования');
    return;
  }
  const text = summaryCopyText(entries);
  try {
    await navigator.clipboard.writeText(text);
  } catch (err) {
    fallbackCopy(text);
  }
  toast(`Скопировано ${entries.length} ${plural(entries.length, 'ресурс', 'ресурса', 'ресурсов')}`);
}

function inventoryCopyText(entries) {
  const groups = [];
  sortInventoryEntries(entries).forEach((entry) => {
    let group = groups.find((item) => item.activity === entry.activity);
    if (!group) {
      group = { activity: entry.activity, items: [] };
      groups.push(group);
    }
    group.items.push(entry);
  });
  return groups.map((group) => {
    const lines = [`# ${group.activity}`];
    group.items.forEach((entry) => {
      const rarity = entry.rarity ? ` [${entry.rarity}]` : '';
      const have = fmt(invAmount(entry.key));
      const amount = entry.need > 0 ? `${have} / ${fmt(entry.need)}` : have;
      lines.push(`${entry.name}${rarity} — ${amount}`);
    });
    return lines.join('\n');
  }).join('\n\n');
}

async function copyInventorySummary() {
  if (state.view !== 'inventory') return;
  const entries = filterInventoryEntries(inventoryEntries(countedRecipes()));
  if (!entries.length) {
    toast('В инвентаре нет ресурсов для копирования');
    return;
  }
  const text = inventoryCopyText(entries);
  try {
    await navigator.clipboard.writeText(text);
  } catch (err) {
    fallbackCopy(text);
  }
  toast(`Скопировано ${entries.length} ${plural(entries.length, 'ресурс', 'ресурса', 'ресурсов')}`);
}

function deleteRecipes(recipes) {
  const targets = (Array.isArray(recipes) ? recipes : [recipes]).filter(Boolean);
  if (!targets.length) return { removed: 0, undo: null };
  const undo = captureUndo(['recipes', 'deleted']);
  const ids = new Set(targets.map((recipe) => recipe.id));
  state.deleted = todayDeleted();
  const now = Date.now();
  let removed = 0;
  targets.forEach((recipe, index) => {
    const idx = state.recipes.findIndex((item) => item.id === recipe.id);
    if (idx < 0) return;
    const [entry] = state.recipes.splice(idx, 1);
    state.deleted.push({
      archiveId: uid(),
      deletedAt: now + index,
      recipe: normalizeRecipe(entry)
    });
    removed += 1;
  });
  if (!removed) return { removed: 0, undo: null };
  if (state.selectedId && ids.has(state.selectedId)) state.selectedId = null;
  saveState();
  renderAll();
  if (!state.recipes.length) {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (err) { /* ignore */ }
  }
  return { removed, undo };
}

function deleteRecipe(recipe) {
  if (!recipe) return;
  if (state.settings && state.settings.confirmDelete &&
      !window.confirm(`Удалить рецепт «${recipe.title}»? Вернуть его можно до конца дня.`)) return;
  const result = deleteRecipes([recipe]);
  if (!result.removed) return;
  showUndoToast('Рецепт удалён — можно вернуть до конца дня', result.undo);
}

function deletedTimeText(timestamp) {
  try {
    return new Date(timestamp).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  } catch (err) {
    return '';
  }
}

function restoreDeleted(archiveId) {
  const list = todayDeleted();
  const idx = list.findIndex((entry) => entry.archiveId === archiveId);
  if (idx < 0) {
    renderList();
    modal.close();
    return;
  }
  const undo = captureUndo(['recipes', 'deleted']);
  const [entry] = list.splice(idx, 1);
  const recipe = normalizeRecipe(entry.recipe);
  if (state.recipes.some((item) => item.id === recipe.id)) recipe.id = uid();
  syncRecipeFromInventory(recipe);
  state.recipes.push(recipe);
  state.selectedId = recipe.id;
  state.view = 'recipes';
  state.filter = 'all';
  state.query = '';
  searchInput.value = '';
  saveState();
  renderAll();
  modal.close();
  showUndoToast('Рецепт возвращён', undo);
}

function restoreAllDeleted() {
  const list = todayDeleted();
  if (!list.length) {
    modal.close();
    return;
  }
  const undo = captureUndo(['recipes', 'deleted']);
  const entries = list.splice(0, list.length);
  const existingIds = new Set(state.recipes.map((recipe) => recipe.id));
  entries.forEach((entry) => {
    const recipe = normalizeRecipe(entry.recipe);
    if (existingIds.has(recipe.id)) recipe.id = uid();
    existingIds.add(recipe.id);
    syncRecipeFromInventory(recipe);
    state.recipes.push(recipe);
  });
  const last = state.recipes[state.recipes.length - 1];
  if (last) state.selectedId = last.id;
  state.view = 'recipes';
  state.filter = 'all';
  state.query = '';
  searchInput.value = '';
  saveState();
  renderAll();
  modal.close();
  showUndoToast(`Возвращено рецептов: ${fmt(entries.length)}`, undo);
}

function openDeleted() {
  const list = todayDeleted().slice().sort((a, b) => b.deletedAt - a.deletedAt);
  const rows = list.length
    ? list.map((entry) => {
        const r = entry.recipe;
        const items = `${r.items.length} ${plural(r.items.length, 'позиция', 'позиции', 'позиций')}`;
        const time = deletedTimeText(entry.deletedAt);
        return `<div class="del-row">
          <span class="del-num">${esc(r.num)}</span>
          <div class="del-main">
            <div class="del-title">${esc(r.title)}</div>
            <div class="del-meta">${esc(r.type || 'рецепт')} · ${items}${time ? ` · удалён в ${esc(time)}` : ''}</div>
          </div>
          <button class="btn ghost small" type="button" data-restore="${esc(entry.archiveId)}">Вернуть</button>
        </div>`;
      }).join('')
    : '<div class="del-empty">Сегодня удалённых рецептов нет.</div>';

  openModal(`<div class="modal-card" id="deletedModal">
    <div class="modal-head">
      <h2>Удалённые за сегодня</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">
      <p class="hint">Здесь хранятся рецепты, удалённые в течение сегодняшнего дня. После полуночи список очищается.</p>
      <div class="del-list">${rows}</div>
    </div>
    <div class="modal-foot">
      ${list.length ? `<button class="btn ghost small" type="button" data-restore-all>Вернуть все (${fmt(list.length)})</button>` : ''}
      <span class="spacer"></span>
      <button class="btn ghost" type="button" data-close>Закрыть</button>
    </div>
  </div>`, () => {
    $$('[data-restore]', modal).forEach((button) => {
      button.addEventListener('click', () => restoreDeleted(button.dataset.restore));
    });
    const restoreAllBtn = $('[data-restore-all]', modal);
    if (restoreAllBtn) restoreAllBtn.addEventListener('click', restoreAllDeleted);
  });
}

function addDemo() {
  const parsed = parseRecipes(DEMO_TEXT).recipes;
  const undo = captureUndo(['recipes']);
  let first = null;
  parsed.forEach((item) => {
    const result = mergeParsed(item);
    if (!first) first = result.recipe;
  });
  if (first) state.selectedId = first.id;
  state.view = 'recipes';
  state.filter = 'all';
  state.query = '';
  searchInput.value = '';
  saveState();
  renderAll();
  showUndoToast('Пример добавлен', undo);
}

/* ---------- Модальное окно добавления ---------- */
function openModal(html, setup) {
  modal.innerHTML = html;
  if (!modal.open) {
    if (typeof modal.showModal === 'function') modal.showModal();
    else modal.setAttribute('open', '');
  }
  if (typeof setup === 'function') setup();
}

modal.addEventListener('close', () => {
  if (modal.open) return;
  modal.innerHTML = '';
  usageState = null;
  craftPreviewState = null;
  planState = null;
  quickSearchState = null;
});
modal.addEventListener('input', (event) => {
  if (event.target.id === 'quickSearchInput') {
    if (!quickSearchState) return;
    quickSearchState.query = event.target.value;
    quickSearchState.active = 0;
    renderQuickResults();
    ensureQuickCatalog();
    return;
  }
  if (event.target.id !== 'chestText') return;
  const text = event.target.value;
  const undo = captureUndo(['recipes', 'inventory', 'chestText']);
  state.chestText = text;
  const result = CK.applyChestTextToInventory(text);
  saveState();
  recordUndo(undo, { label: 'Изменение текста сундука', coalesceKey: 'chest:text', windowMs: 1500 });
  if (result.applied) {
    renderList();
    if (state.view === 'inventory') {
      if (state.invHideEnough) renderInventory();
      else refreshInventory();
    }
  }
  if (CK.updateChestStatus) CK.updateChestStatus(result.parsed);
});
modal.addEventListener('keydown', (event) => {
  if (!quickSearchState || event.target.id !== 'quickSearchInput') return;
  if (event.isComposing) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const total = quickSearchState.results.length;
    if (!total) return;
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    quickSearchState.active = (quickSearchState.active + delta + total) % total;
    renderQuickResults();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    const result = quickSearchState.results[quickSearchState.active];
    if (result) runQuickResult(result);
  }
});
modal.addEventListener('change', (event) => {
  if (event.target.matches('[data-usage-tag]') && usageState) {
    const tag = event.target.dataset.usageTag || '';
    const allowed = resourceUsageTags(resourceUsageList(usageState.target));
    if (allowed.includes(tag)) {
      const current = (usageState.tagFilter || []).filter((item) => allowed.includes(item));
      usageState.tagFilter = toggleFilterList(current, tag, allowed);
      usageState.tagsOpen = true;
      renderUsageModal({ keepScroll: true, focusKey: event.target.dataset.usageFocus || '' });
    }
  }
});
modal.addEventListener('click', (event) => {
  const quickResult = event.target.closest('[data-qs-index]');
  if (quickResult && quickSearchState) {
    const index = Number(quickResult.dataset.qsIndex);
    const result = quickSearchState.results[index];
    if (result) runQuickResult(result);
    return;
  }
  const chestApply = event.target.closest('[data-act="chestapply"]');
  if (chestApply) {
    const area = $('#chestText', modal);
    const text = area ? area.value : (state.chestText || '');
    let undo = null;
    if (text !== (state.chestText || '')) {
      undo = captureUndo(['recipes', 'inventory', 'chestText']);
      state.chestText = text;
    }
    const result = CK.applyChestTextToInventory(text);
    saveState();
    if (undo) recordUndo(undo, { label: 'Изменение текста сундука', coalesceKey: 'chest:text', windowMs: 1500 });
    renderList();
    if (state.view === 'inventory') {
      if (state.invHideEnough) renderInventory();
      else refreshInventory();
    }
    if (result.applied > 0) {
      modal.close();
      toast(`В инвентарь загружено ресурсов: ${fmt(result.applied)}`);
    } else {
      toast('В тексте не найдено подходящих строк');
      if (CK.updateChestStatus) CK.updateChestStatus(result.parsed);
    }
    return;
  }
  const chestClear = event.target.closest('[data-act="chestclear"]');
  if (chestClear) {
    const area = $('#chestText', modal);
    if (!state.chestText && (!area || !area.value)) {
      toast('Текст уже пуст');
      return;
    }
    const undo = captureUndo(['chestText']);
    state.chestText = '';
    saveState();
    if (area) {
      area.value = '';
      try { area.focus(); } catch (err) { /* ignore */ }
    }
    if (CK.updateChestStatus) CK.updateChestStatus();
    showUndoToast('Текст сундука очищен — запас в инвентаре сохранён', undo);
    return;
  }
  const planMap = event.target.closest('[data-plan-map]');
  if (planMap) {
    if (!planState) return;
    const keys = planState.entries.filter((entry) => entry.selectable).map((entry) => entry.key);
    if (!keys.length) {
      toast('В плане нет ресурсов с локациями на карте');
      return;
    }
    const added = addMapResources(keys);
    modal.close();
    setView('map');
    toast(added ? `На карте отмечено ресурсов: ${fmt(added)}` : 'Все ресурсы плана уже отмечены на карте');
    return;
  }
  if (usageState) {
    const usageRarity = event.target.closest('[data-usage-rarity]');
    if (usageRarity) {
      const code = usageRarity.dataset.usageRarity || '';
      const allowed = catalogRarityOrder();
      if (allowed.includes(code)) {
        usageState.rarityFilter = toggleFilterList(usageState.rarityFilter, code, allowed);
        renderUsageModal({ keepScroll: true, focusKey: usageRarity.dataset.usageFocus || '' });
      }
      return;
    }
    const usageTagToggle = event.target.closest('[data-usage-tag-toggle]');
    if (usageTagToggle) {
      usageState.tagsOpen = !usageState.tagsOpen;
      renderUsageModal({ keepScroll: true, focusKey: 'tag-toggle' });
      return;
    }
    const usageTagClear = event.target.closest('[data-usage-tag-clear]');
    if (usageTagClear) {
      usageState.tagFilter = [];
      usageState.tagsOpen = true;
      renderUsageModal({ keepScroll: true, focusKey: 'tag-toggle' });
      return;
    }
    const usageReset = event.target.closest('[data-usage-reset]');
    if (usageReset) {
      usageState.rarityFilter = [];
      usageState.tagFilter = [];
      usageState.tagsOpen = false;
      renderUsageModal({ keepScroll: true, focusKey: 'reset' });
      return;
    }
    const usageExpand = event.target.closest('[data-usage-expand]');
    if (usageExpand) {
      const key = usageExpand.dataset.usageExpand || '';
      if (key) {
        if (usageState.expanded.has(key)) usageState.expanded.delete(key);
        else usageState.expanded.add(key);
        renderUsageModal({ keepScroll: true, focusKey: usageExpand.dataset.usageFocus || '' });
      }
      return;
    }
    const usageOpen = event.target.closest('[data-usage-open]');
    if (usageOpen) {
      const id = usageOpen.dataset.usageOpen || '';
      modal.close();
      if (id) selectRecipe(id);
      return;
    }
    const usageAdd = event.target.closest('[data-usage-add]');
    if (usageAdd) {
      const recipe = catalogState.byKey.get(usageAdd.dataset.usageAdd || '');
      if (recipe && addCatalogToChecklist([recipe])) renderUsageModal({ keepScroll: true });
      return;
    }
    const usageReload = event.target.closest('[data-usage-reload]');
    if (usageReload) {
      const key = usageState.target.key;
      catalogState.error = '';
      catalogState.loaded = false;
      catalogState.loadPromise = null;
      usageState.loading = true;
      renderUsageModal({ keepScroll: true });
      loadUsageCatalog(key);
      return;
    }
    const usageCatalog = event.target.closest('[data-usage-catalog]');
    if (usageCatalog) {
      const target = usageState.target;
      const query = (splitName(target.name).base || target.name || '').trim();
      modal.close();
      state.catalogQuery = query;
      state.catalogRarity = target.rarity && catalogRarityOrder().includes(target.rarity) ? [target.rarity] : [];
      state.catalogTags = [];
      catalogTagsOpen = false;
      catalogLimit = CATALOG_PAGE;
      saveState();
      setView('catalog');
      return;
    }
  }
  if (craftPreviewState) {
    const craftExpand = event.target.closest('[data-craft-expand]');
    if (craftExpand) {
      const id = craftExpand.dataset.craftExpand || '';
      if (id) {
        if (craftPreviewState.expanded.has(id)) craftPreviewState.expanded.delete(id);
        else craftPreviewState.expanded.add(id);
        renderCraftPreviewModal({ keepScroll: true, focusExpand: id });
      }
      return;
    }
    const craftOpen = event.target.closest('[data-craft-open]');
    if (craftOpen) {
      const id = craftOpen.dataset.craftOpen || '';
      modal.close();
      if (id && state.recipes.some((recipe) => recipe.id === id)) selectRecipe(id);
      return;
    }
    const craftAdd = event.target.closest('[data-craft-add]');
    if (craftAdd) {
      const recipe = catalogState.byKey.get(craftAdd.dataset.craftAdd || '');
      if (!recipe) return;
      const undo = captureUndo(['recipes']);
      const added = addCatalogToChecklist([recipe]);
      if (added) {
        showUndoToast('Рецепт добавлен в чек-лист', undo);
        renderCraftPreviewModal({ keepScroll: true });
      } else {
        toast('Рецепт уже в чек-листе');
        renderCraftPreviewModal({ keepScroll: true });
      }
      return;
    }
    if (event.target.closest('[data-craft-inventory]')) {
      modal.close();
      setView('inventory');
      return;
    }
  }
  const mapLocOpen = event.target.closest('[data-maploc-open]');
  if (mapLocOpen) {
    openMapLocation(mapLocOpen.dataset.maplocOpen);
    return;
  }
  if (event.target.closest('[data-maplocations]')) {
    openMapLocations();
    return;
  }
  const catalogItemRecipes = event.target.closest('[data-catalog-item-recipes]');
  if (catalogItemRecipes) {
    const resourceName = catalogItemRecipes.dataset.catalogItemRecipes || '';
    if (!resourceName) return;
    state.catalogQuery = resourceName;
    state.catalogRarity = [];
    state.catalogTags = [];
    catalogTagsOpen = false;
    catalogLimit = CATALOG_PAGE;
    saveState();
    modal.close();
    if (state.view !== 'catalog') setView('catalog');
    else {
      renderCatalog();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    toast(`Рецепты с ресурсом «${resourceName}»`);
    return;
  }
  const mapPick = event.target.closest('[data-map-pick]');
  if (mapPick) {
    openResourceOnMap(mapPick.dataset.mapPick || '');
    return;
  }
  if (event.target.closest('[data-close]')) {
    modal.close();
    return;
  }
  if (event.target === modal) modal.close();
});

function renderPastePreview(text, container) {
  if (!String(text).trim()) {
    container.innerHTML = '';
    return;
  }
  const { recipes, errors } = parseRecipes(text);
  let html = '';
  if (recipes.length) {
    html += `<div class="pv-head">Распознано: <b>${recipes.length}</b> ${plural(recipes.length, 'рецепт', 'рецепта', 'рецептов')}</div>`;
    html += recipes.slice(0, 8).map((recipe) => {
      const existing = findRecipeMatch(recipe);
      const sameNum = !existing && state.recipes.some((item) => item.num === recipe.num);
      const items = `${recipe.items.length} ${plural(recipe.items.length, 'позиция', 'позиции', 'позиций')}`;
      return `<div class="pv-item">
        <span class="pv-num">${esc(recipe.num)}</span>
        <span class="pv-title">${esc(recipe.title || 'Без названия')}</span>
        <span class="pv-tag">${esc(recipe.type || '—')}</span>
        <span class="pv-cnt">${items}${existing ? ' · обновится' : sameNum ? ' · новый, № занят' : ''}</span>
      </div>`;
    }).join('');
    if (recipes.length > 8) html += `<div class="pv-more">…и ещё ${recipes.length - 8}</div>`;
  } else {
    html += '<div class="pv-empty">Пока не вижу рецептов. Нужен заголовок вида «Рецепт 484. [Inst] Название [Д]».</div>';
  }
  if (errors.length) {
    html += `<div class="pv-errors">${errors.slice(0, 6).map((err) => `<div>${esc(err)}</div>`).join('')}${errors.length > 6 ? `<div>…и ещё ${errors.length - 6}</div>` : ''}</div>`;
  }
  container.innerHTML = html;
}

function openAdd() {
  openModal(`<form class="modal-card" id="addForm">
    <div class="modal-head">
      <h2>Добавить рецепты</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">
      <p class="hint">Вставьте один или несколько рецептов в формате игры: заголовок с «Рецепт N.», строка эфира и ингредиенты. Иконки и эмодзи вида <code>:text:</code> или <code>&lt;:text:id&gt;</code> необязательны — они отбрасываются автоматически.</p>
      <textarea class="paste-area" id="pasteArea" spellcheck="false" placeholder="Рецепт 484. [Inst] Набор земледельца I [Д]&#10;:efir: Эфир: 0&#10;:Leaf_Coin:[Res] Эссенция эфира (Дерево) (30)"></textarea>
      <div class="paste-preview" id="pastePreview"></div>
    </div>
    <div class="modal-foot">
      <button class="btn ghost small" type="button" id="sampleBtn">Вставить пример</button>
      <span class="spacer"></span>
      <button class="btn ghost" type="button" data-close>Отмена</button>
      <button class="btn primary" type="submit">Добавить</button>
    </div>
  </form>`, () => {
    const area = $('#pasteArea', modal);
    const preview = $('#pastePreview', modal);
    const refresh = () => renderPastePreview(area.value, preview);

    area.addEventListener('input', refresh);
    area.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        $('#addForm', modal).requestSubmit();
      }
    });
    refresh();
    setTimeout(() => area.focus(), 30);

    $('#sampleBtn', modal).addEventListener('click', () => {
      area.value = DEMO_TEXT;
      refresh();
      area.focus();
      area.scrollTop = 0;
    });

    $('#addForm', modal).addEventListener('submit', (event) => {
      event.preventDefault();
      const { recipes } = parseRecipes(area.value);
      if (!recipes.length) {
        const box = document.createElement('div');
        box.className = 'pv-error';
        box.textContent = 'Не удалось распознать ни одного рецепта. Проверьте, что блок начинается с «Рецепт N. …».';
        preview.prepend(box);
        area.focus();
        return;
      }

      let added = 0, updated = 0, first = null;
      const undo = captureUndo(['recipes']);
      recipes.forEach((item) => {
        const result = mergeParsed(item);
        if (result.updated) updated += 1;
        else added += 1;
        if (!first) first = result.recipe;
      });

      if (first) state.selectedId = first.id;
      state.view = 'recipes';
      state.filter = 'all';
      state.query = '';
      searchInput.value = '';
      saveState();
      renderAll();
      modal.close();

      const parts = [];
      if (added) parts.push(`добавлено ${added}`);
      if (updated) parts.push(`обновлено ${updated}`);
      showUndoToast(parts.join(', ') || 'Готово', undo);
    });
  });
}

/* ---------- Редактирование ---------- */
function catOptions(selected) {
  return Object.keys(CATS)
    .filter((cat) => cat !== 'Ether')
    .map((cat) => `<option value="${cat}"${cat === selected ? ' selected' : ''}>${CATS[cat].label}</option>`)
    .join('');
}

function editRowHTML(item) {
  return `<div class="edit-row" data-got="${Number(item.got) || 0}" data-icon="${esc(item.icon || '')}">
    <input class="e-name" value="${esc(item.name)}" placeholder="Название ресурса" aria-label="Название">
    <select class="e-cat" aria-label="Категория">${catOptions(item.cat)}</select>
    <input class="e-need" type="number" min="0" step="1" value="${Number(item.need) || 0}" aria-label="Количество">
    <button class="mini del" type="button" data-act="delRow" title="Удалить строку" aria-label="Удалить строку">✕</button>
  </div>`;
}

function recipeEditSnapshot(recipe) {
  return {
    num: Math.max(0, Math.floor(Number(recipe.num) || 0)),
    type: String(recipe.type || '').trim(),
    title: String(recipe.title || '').trim(),
    rarity: String(recipe.rarity || '').trim(),
    qty: normalizeQty(recipe.qty),
    bonus: normalizeBonus(recipe.bonus),
    ether: Math.max(0, Math.floor(Number(recipe.ether) || 0)),
    items: (recipe.items || []).map((item) => ({
      name: String(item.name || '').trim(),
      cat: normalizeCat(item.cat),
      icon: String(item.icon || ''),
      need: Math.max(0, Math.floor(Number(item.need) || 0))
    }))
  };
}

function sameRecipeEditState(a, b) {
  if (!a || !b) return false;
  if (a.num !== b.num || a.type !== b.type || a.title !== b.title || a.rarity !== b.rarity ||
      a.qty !== b.qty || a.bonus !== b.bonus || a.ether !== b.ether) return false;
  if (a.items.length !== b.items.length) return false;
  return a.items.every((item, index) => {
    const other = b.items[index];
    return other && item.name === other.name && item.cat === other.cat &&
      item.icon === other.icon && item.need === other.need;
  });
}

function openEdit(recipe) {
  openModal(`<form class="modal-card" id="editForm">
    <div class="modal-head">
      <h2>Редактировать рецепт</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">
      <div id="editError" class="pv-error" hidden></div>
      <div class="field-grid">
        <label class="field">№ рецепта<input id="e-num" type="number" min="0" step="1" value="${recipe.num}"></label>
        <label class="field">Тип<input id="e-type" value="${esc(recipe.type)}" placeholder="Inst"></label>
        <label class="field wide">Название<input id="e-title" value="${esc(recipe.title)}" placeholder="Название рецепта"></label>
        <div class="edit-title-hint">При любом ручном изменении полей название рецепта станет «${esc(EDITED_TITLE)}», а исходное сохранится для поиска и очереди редактора.</div>
        <label class="field">Редкость<input id="e-rarity" maxlength="4" value="${esc(recipe.rarity)}" placeholder="Д"></label>
        <label class="field">Эфир<input id="e-ether" type="number" min="0" step="1" value="${recipe.ether}"></label>
        <label class="field">Количество, шт.<input id="e-qty" type="number" inputmode="numeric" min="1" max="9999" step="1" value="${normalizeQty(recipe.qty)}"></label>
        <label class="field">Бонус создания, %<input id="e-bonus" type="number" inputmode="numeric" min="${CRAFT_BONUS_MIN}" max="${CRAFT_BONUS_MAX}" step="5" value="${normalizeBonus(recipe.bonus)}"></label>
      </div>
      <div class="edit-title">Ингредиенты</div>
      <div id="editRows">${recipe.items.map(editRowHTML).join('')}</div>
      <button class="btn ghost small edit-add" type="button" data-act="addRow">＋ Добавить ингредиент</button>
    </div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" data-close>Отмена</button>
      <span class="spacer"></span>
      <button class="btn primary" type="submit">Сохранить</button>
    </div>
  </form>`, () => {
    const form = $('#editForm', modal);
    const rows = $('#editRows', modal);
    const errorBox = $('#editError', modal);
    setTimeout(() => {
      const titleInput = $('#e-title', modal);
      if (titleInput) titleInput.focus();
    }, 30);

    form.addEventListener('click', (event) => {
      const button = event.target.closest('[data-act]');
      if (!button) return;
      if (button.dataset.act === 'addRow') {
        rows.insertAdjacentHTML('beforeend', editRowHTML({ name: '', cat: 'Res', need: 1, got: 0 }));
        const inputs = $$('.e-name', rows);
        if (inputs.length) inputs[inputs.length - 1].focus();
      } else if (button.dataset.act === 'delRow') {
        const row = button.closest('.edit-row');
        if (row) row.remove();
      }
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const num = Math.max(0, Math.floor(Number($('#e-num', modal).value) || 0));
      const title = $('#e-title', modal).value.trim();
      errorBox.hidden = true;

      if (!title) {
        errorBox.textContent = 'Укажите название рецепта.';
        errorBox.hidden = false;
        $('#e-title', modal).focus();
        return;
      }

      const items = $$('.edit-row', rows).map((row) => {
        const name = $('.e-name', row).value.trim();
        if (!name) return null;
        const need = Math.max(0, Math.floor(Number($('.e-need', row).value) || 0));
        const got = Math.max(0, Math.floor(Number(row.dataset.got) || 0));
        const cat = $('.e-cat', row).value;
        const icon = row.dataset.icon || ICON_DEFAULT[cat] || 'Leaf_Coin';
        return { name, cat, icon, need, got };
      }).filter(Boolean);

      const ether = Math.max(0, Math.floor(Number($('#e-ether', modal).value) || 0));
      const nextState = {
        num,
        type: $('#e-type', modal).value.trim(),
        title,
        rarity: $('#e-rarity', modal).value.trim(),
        qty: normalizeQty($('#e-qty', modal).value),
        bonus: normalizeBonus($('#e-bonus', modal).value),
        ether,
        items: items.map((item) => ({
          name: item.name,
          cat: normalizeCat(item.cat),
          icon: item.icon,
          need: item.need
        }))
      };
      const changed = !sameRecipeEditState(recipeEditSnapshot(recipe), nextState);

      if (!changed && state.recipes.some((item) => item.id !== recipe.id && item.num === num && recipeTitleKey(item.title) === recipeTitleKey(title))) {
        errorBox.textContent = `Рецепт с №${num} и таким названием уже есть в списке.`;
        errorBox.hidden = false;
        $('#e-num', modal).focus();
        return;
      }

      const undo = captureUndo(['recipes']);
      recipe.num = num;
      recipe.type = nextState.type;
      if (changed) {
        const previousTitle = String(recipe.title || '').trim();
        const original = recipe.originalTitle || (previousTitle && previousTitle !== EDITED_TITLE ? previousTitle : '') ||
          (title !== EDITED_TITLE ? title : '') || EDITED_TITLE;
        recipe.originalTitle = original;
        recipe.modified = true;
        recipe.title = EDITED_TITLE;
      } else {
        recipe.title = title;
      }
      recipe.rarity = nextState.rarity;
      recipe.qty = nextState.qty;
      recipe.bonus = nextState.bonus;
      recipe.ether = ether;
      recipe.items = items;
      applyCraftSettings(recipe);

      saveState();
      renderAll();
      modal.close();
      try { history.replaceState(null, '', recipeHash(recipe)); } catch (err) { /* ignore */ }
      showUndoToast(changed ? `Рецепт изменён и помечен «${EDITED_TITLE}»` : 'Рецепт сохранён', undo);
    });
  });
}

/* ---------- Экспорт и импорт ---------- */
function exportData() {
  if (!state.recipes.length) {
    toast('Пока нечего экспортировать');
    return;
  }
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    recipes: state.recipes,
    inventory: state.inventory,
    chestText: state.chestText || ''
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  link.href = url;
  link.download = `eon-recipes-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  state.lastExportAt = Date.now();
  saveState();
  updateBackupUI();
  toast('Резервная копия сохранена');
}

$('#importFile').addEventListener('change', (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result));
      const list = Array.isArray(data) ? data : (data && Array.isArray(data.recipes) ? data.recipes : null);
      if (!list) throw new Error('В файле нет массива recipes');

      const incoming = [];
      list.forEach((raw) => {
        const parsed = normalizeIncoming(raw);
        if (parsed) incoming.push(parsed);
      });
      if (!incoming.length) {
        toast('В файле не нашлось рецептов');
        return;
      }

      const undo = captureUndo(['recipes', 'inventory', 'chestText']);
      const overwrite = $('#importOverwrite') && $('#importOverwrite').checked;

      if (overwrite) {
        state.recipes = incoming;
        if (data && data.inventory && typeof data.inventory === 'object' && !Array.isArray(data.inventory)) {
          const migrated = CK.migrateInventory
            ? CK.migrateInventory(data.inventory, state.recipes)
            : data.inventory;
          const newInv = {};
          Object.keys(migrated).forEach((key) => {
            const amount = Math.floor(Number(migrated[key]));
            if (Number.isFinite(amount) && amount > 0) newInv[key] = amount;
          });
          state.inventory = newInv;
        } else {
          state.inventory = {};
        }
        state.chestText = typeof data.chestText === 'string' ? data.chestText : '';
        syncAllFromInventory();
        if (CK.syncChestTextWithInventory) CK.syncChestTextWithInventory();
        const first = incoming.length ? incoming[0] : null;
        if (first) state.selectedId = first.id;
        state.view = 'recipes';
        state.filter = 'all';
        state.query = '';
        searchInput.value = '';
        saveState();
        renderAll();
        showUndoToast(`Импорт: перезаписано ${incoming.length} ${plural(incoming.length, 'рецепт', 'рецепта', 'рецептов')}`, undo);
        return;
      }

      if (data && data.inventory && typeof data.inventory === 'object' && !Array.isArray(data.inventory)) {
        const migrated = CK.migrateInventory
          ? CK.migrateInventory(data.inventory, incoming.concat(state.recipes))
          : data.inventory;
        Object.keys(migrated).forEach((key) => {
          const amount = Math.floor(Number(migrated[key]));
          if (Number.isFinite(amount) && amount > 0) {
            setInvAmount(key, Math.max(invAmount(key), amount));
          }
        });
      }
      if (typeof data.chestText === 'string' && data.chestText.trim() && !String(state.chestText || '').trim()) {
        state.chestText = data.chestText;
      }

      let added = 0, updated = 0, first = null;
      incoming.forEach((parsed) => {
        const result = mergeImported(parsed);
        if (result.updated) updated += 1;
        else added += 1;
        if (!first) first = result.recipe;
      });
      syncAllFromInventory();
      if (CK.syncChestTextWithInventory) CK.syncChestTextWithInventory();

      if (!added && !updated) {
        toast('В файле не нашлось рецептов');
        return;
      }
      if (first) state.selectedId = first.id;
      state.view = 'recipes';
      state.filter = 'all';
      state.query = '';
      searchInput.value = '';
      saveState();
      renderAll();

      const parts = [];
      if (added) parts.push(`добавлено ${added}`);
      if (updated) parts.push(`обновлено ${updated}`);
      showUndoToast(`Импорт: ${parts.join(', ')}`, undo);
    } catch (err) {
      console.error(err);
      window.alert('Не удалось прочитать файл. Нужен JSON, созданный кнопкой «Экспорт».');
    } finally {
      event.target.value = '';
    }
  };
  reader.readAsText(file);
});

/* ---------- Ссылка на список ---------- */
// В ссылку попадают только рецепты и текст инвентаря (сундуков). Сам инвентарь,
// выбранные ресурсы и маршрут карты не кодируем: они сильно раздувают ссылку.
// Названия ресурсов вынесены в общий словарь, строки — в короткие массивы (v: 2).
function sharePayload() {
  const names = [];
  const nameIndex = new Map();
  const nameId = (name) => {
    let idx = nameIndex.get(name);
    if (idx == null) {
      idx = names.length;
      nameIndex.set(name, idx);
      names.push(name);
    }
    return idx;
  };
  const rows = state.recipes.map((recipe) => {
    const items = (recipe.items || []).map((item) => (
      [nameId(String(item.name || '')), item.cat, item.icon, item.need]
    ));
    let flags = 0;
    if (recipe.inSummary) flags |= 1;
    if (recipe.excluded) flags |= 2;
    if (recipe.modified) flags |= 4;
    return [
      recipe.num,
      recipe.title,
      recipe.type,
      recipe.rarity,
      flags,
      recipe.qty == null ? 1 : recipe.qty,
      recipe.bonus == null ? 0 : recipe.bonus,
      Math.max(0, Math.floor(Number(recipe.ether) || 0)),
      items,
      recipe.originalTitle || ''
    ];
  });
  const payload = { v: 2, d: names, r: rows };
  const chestText = typeof state.chestText === 'string' ? state.chestText : '';
  if (chestText.trim()) {
    // Текст инвентаря храним построчно: строки-позиции, которые точно
    // раскладываются обратно в тот же текст, кодируем короткими массивами.
    const sources = [];
    const sourceIndex = new Map();
    const encodeSource = (source) => {
      let idx = sourceIndex.get(source);
      if (idx == null) {
        idx = sources.length;
        sourceIndex.set(source, idx);
        sources.push(source);
      }
      return idx;
    };
    payload.c = chestText.split('\n').map((line) => {
      const item = CK.parseChestItem ? CK.parseChestItem(line) : null;
      if (!item || chestItemLine(item, item.amount) !== line) return line;
      return [item.num, encodeSource(item.source), item.catRaw, nameId(item.name), item.rarity, item.amount];
    });
    if (sources.length) payload.s = sources;
  }
  return payload;
}

function decodeShareChestText(payload) {
  if (!payload) return '';
  if (typeof payload.c === 'string') return payload.c;
  if (!Array.isArray(payload.c)) return '';
  const dict = Array.isArray(payload.d) ? payload.d : [];
  const sources = Array.isArray(payload.s) ? payload.s : [];
  return payload.c.map((entry) => {
    if (typeof entry === 'string') return entry;
    if (!Array.isArray(entry)) return '';
    const name = dict[Math.floor(Number(entry[3]))];
    if (typeof name !== 'string' || !name) return '';
    const amount = Math.max(0, Math.floor(Number(entry[5]) || 0));
    return chestItemLine({
      num: entry[0] == null ? '' : String(entry[0]),
      source: sources[Math.floor(Number(entry[1]))] || '',
      catRaw: String(entry[2] || ''),
      name,
      rarity: String(entry[4] || '')
    }, amount);
  }).join('\n');
}

function bytesToBase64Url(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(text) {
  const normalized = String(text || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function encodeSharePayload(payload) {
  const json = JSON.stringify(payload);
  if (typeof CompressionStream === 'function') {
    try {
      const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
      const buffer = await new Response(stream).arrayBuffer();
      return `gz.${bytesToBase64Url(new Uint8Array(buffer))}`;
    } catch (err) { /* ниже — без сжатия */ }
  }
  return `raw.${bytesToBase64Url(new TextEncoder().encode(json))}`;
}

async function decodeSharePayload(token) {
  const dot = token.indexOf('.');
  if (dot < 0) throw new Error('bad format');
  const kind = token.slice(0, dot);
  const bytes = base64UrlToBytes(token.slice(dot + 1));
  if (kind === 'gz') {
    if (typeof DecompressionStream !== 'function') throw new Error('no decompressor');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const buffer = await new Response(stream).arrayBuffer();
    return JSON.parse(new TextDecoder().decode(buffer));
  }
  if (kind === 'raw') return JSON.parse(new TextDecoder().decode(bytes));
  throw new Error('unknown format');
}

function expandSharePayload(payload) {
  if (!payload || typeof payload !== 'object') return [];
  if (payload.v === 2 && Array.isArray(payload.r)) {
    const dict = Array.isArray(payload.d) ? payload.d : [];
    return payload.r.map((row) => {
      if (!Array.isArray(row)) return null;
      const [num, title, type, rarity, flags, qty, bonus, ether, items, originalTitle] = row;
      const flagBits = Math.floor(Number(flags) || 0);
      const raw = {
        num,
        title,
        originalTitle: typeof originalTitle === 'string' ? originalTitle : '',
        type,
        rarity,
        inSummary: (flagBits & 1) !== 0,
        excluded: (flagBits & 2) !== 0,
        modified: (flagBits & 4) !== 0,
        qty: qty == null ? 1 : qty,
        bonus: bonus == null ? 0 : bonus,
        ether: Math.max(0, Math.floor(Number(ether) || 0)),
        items: (Array.isArray(items) ? items : []).reduce((list, item) => {
          if (!Array.isArray(item)) return list;
          const name = dict[Math.floor(Number(item[0]))];
          if (typeof name !== 'string' || !name) return list;
          list.push({ name, cat: item[1], icon: item[2], need: item[3] });
          return list;
        }, [])
      };
      return normalizeIncoming(raw);
    }).filter(Boolean);
  }
  // Старые ссылки (v: 1) с полным списком и инвентарём.
  if (Array.isArray(payload.recipes)) {
    return payload.recipes.map((raw) => normalizeIncoming(raw)).filter(Boolean);
  }
  return [];
}

function shareInventory(raw) {
  const inv = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return inv;
  Object.keys(raw).forEach((key) => {
    const amount = Math.floor(Number(raw[key]));
    if (Number.isFinite(amount) && amount > 0) inv[key] = Math.min(amount, MAX_RESOURCE);
  });
  return inv;
}

function shareMapSelected(raw) {
  const allowed = new Map((CK.ATLAS || []).map((entry) => [entry.key, entry]));
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).filter((key) => {
    const entry = typeof key === 'string' ? allowed.get(key) : null;
    if (!entry || seen.has(key)) return false;
    if (CK.mapEntrySelectable && !CK.mapEntrySelectable(entry)) return false;
    seen.add(key);
    return true;
  });
}

function shareMapRoute(raw) {
  if (CK.mapNormalizeRoute) return CK.mapNormalizeRoute(raw);
  const allowed = new Set((CK.MAP_LOCATIONS || []).map((hex) => hex.id));
  return (Array.isArray(raw) ? raw : [])
    .filter((id) => typeof id === 'string' && allowed.has(id))
    .slice(0, 500);
}

function cleanShareUrl() {
  try {
    const url = new URL(location.href);
    url.searchParams.delete('share');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch (err) { /* ignore */ }
}

function buildShareUrl(token) {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('share', token);
  return url.toString();
}

function openShareLinkModal(url) {
  openModal(`<div class="modal-card">
    <div class="modal-head">
      <h2>Ссылка на список</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">
      <p class="hint">Скопируйте ссылку и отправьте её. Получатель сможет заменить свой список или добавить рецепты к текущему. Ссылка передаёт рецепты и текст инвентаря (если он заполнен).</p>
      <input class="share-url" id="shareUrl" type="text" readonly value="${esc(url)}" aria-label="Ссылка на список">
    </div>
    <div class="modal-foot">
      <span class="spacer"></span>
      <button class="btn primary" type="button" data-share-copy>Копировать</button>
      <button class="btn ghost" type="button" data-close>Закрыть</button>
    </div>
  </div>`, () => {
    const input = $('#shareUrl', modal);
    const copyBtn = $('[data-share-copy]', modal);
    if (input) {
      input.focus();
      input.select();
    }
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(url);
        } catch (err) {
          if (input) {
            input.select();
            fallbackCopy(url);
          }
        }
        toast('Ссылка скопирована');
      });
    }
  });
}

async function shareList() {
  if (!state.recipes.length) {
    toast('Список пуст — нечем делиться');
    return;
  }
  if (location.protocol !== 'http:' && location.protocol !== 'https:') {
    toast('Ссылка работает только с сайта по http(s), не из локального файла');
    return;
  }
  let token;
  try {
    token = await encodeSharePayload(sharePayload());
  } catch (err) {
    toast('Не удалось собрать ссылку');
    return;
  }
  const url = buildShareUrl(token);
  if (url.length > 30000) {
    toast('Список слишком большой для ссылки — используйте «Экспорт»');
    return;
  }
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(url);
      toast(`Ссылка на список скопирована: ${fmt(state.recipes.length)} ${plural(state.recipes.length, 'рецепт', 'рецепта', 'рецептов')}`);
      return;
    } catch (err) { /* покажем окно со ссылкой */ }
  }
  openShareLinkModal(url);
}

function chestItemLine(item, amount) {
  let prefix = '';
  if (item.num) prefix += `${item.num}. `;
  if (item.source) prefix += `${item.source} · `;
  return `${prefix}[${item.catRaw || item.cat}] ${item.name} [${item.rarity}] x${amount}`;
}

// Добавляет ресурсы из чужого текста инвентаря: количества берём по максимуму,
// а строки для ресурсов, которых нет в текущем тексте, дописываем в конец.
function mergeChestText(text) {
  if (!String(text || '').trim()) return;
  if (!String(state.chestText || '').trim()) {
    state.chestText = text;
    if (CK.applyChestTextToInventory) CK.applyChestTextToInventory(text);
    return;
  }
  if (!CK.parseChestText || !CK.chestTotals) return;
  const incoming = CK.parseChestText(text);
  const current = CK.parseChestText(state.chestText);
  const haveKeys = new Set((current.items || []).map((item) => item.key).filter(Boolean));
  const totals = CK.chestTotals(incoming);
  totals.forEach((amount, key) => {
    if (amount > invAmount(key)) setInvAmount(key, amount);
  });
  const extraLines = [];
  const seen = new Set();
  (incoming.items || []).forEach((item) => {
    if (!item.key || haveKeys.has(item.key) || seen.has(item.key)) return;
    seen.add(item.key);
    const amount = invAmount(item.key) || item.amount;
    extraLines.push(chestItemLine(item, amount));
  });
  if (!extraLines.length) return;
  const base = String(state.chestText).replace(/\s+$/, '');
  state.chestText = `${base ? `${base}\n` : ''}${extraLines.join('\n')}`;
}

function applyShareReplace(payload, incoming) {
  const undo = captureUndo(['recipes', 'inventory', 'chestText', 'mapSelected', 'mapRoute']);
  const recipes = incoming.map((recipe) => normalizeRecipe({ ...recipe, id: uid() }));
  state.recipes = recipes;
  if (payload.v === 2) {
    const chestText = decodeShareChestText(payload);
    state.inventory = {};
    state.chestText = '';
    if (chestText.trim()) {
      state.chestText = chestText;
      if (CK.applyChestTextToInventory) CK.applyChestTextToInventory(chestText);
    }
  } else {
    state.inventory = shareInventory(payload.inventory);
    state.mapSelected = shareMapSelected(payload.mapSelected);
    state.mapRoute = shareMapRoute(payload.mapRoute);
  }
  syncAllFromInventory();
  if (CK.syncChestTextWithInventory) CK.syncChestTextWithInventory();
  state.selectedId = recipes[0] ? recipes[0].id : null;
  state.view = 'recipes';
  state.filter = 'all';
  state.query = '';
  searchInput.value = '';
  saveState();
  modal.close();
  renderAll();
  showUndoToast(`Список из ссылки: ${fmt(recipes.length)} ${plural(recipes.length, 'рецепт', 'рецепта', 'рецептов')}`, undo);
}

function applyShareMerge(payload, incoming) {
  const undo = captureUndo(['recipes', 'inventory', 'chestText', 'mapSelected', 'mapRoute']);
  if (payload.v === 2) {
    mergeChestText(decodeShareChestText(payload));
  } else {
    const sharedInv = shareInventory(payload.inventory);
    Object.keys(sharedInv).forEach((key) => {
      if (sharedInv[key] > invAmount(key)) setInvAmount(key, sharedInv[key]);
    });
    const selected = shareMapSelected(payload.mapSelected);
    if (selected.length) {
      const list = mapSelectedList().slice();
      selected.forEach((key) => {
        if (!list.includes(key)) list.push(key);
      });
      state.mapSelected = list;
    }
    const route = shareMapRoute(payload.mapRoute);
    if (route.length && !mapRouteList().length) state.mapRoute = route;
  }
  let added = 0, updated = 0, first = null;
  incoming.forEach((parsed) => {
    const result = mergeImported(parsed);
    if (result.updated) updated += 1;
    else added += 1;
    if (!first) first = result.recipe;
  });
  syncAllFromInventory();
  if (CK.syncChestTextWithInventory) CK.syncChestTextWithInventory();
  if (first) state.selectedId = first.id;
  state.view = 'recipes';
  state.filter = 'all';
  state.query = '';
  searchInput.value = '';
  saveState();
  modal.close();
  renderAll();
  const parts = [];
  if (added) parts.push(`добавлено ${added}`);
  if (updated) parts.push(`обновлено ${updated}`);
  showUndoToast(`Из ссылки: ${parts.join(', ') || 'список не изменился'}`, undo);
}

function openShareImportModal(payload, incoming) {
  const count = incoming.length;
  const chestText = decodeShareChestText(payload);
  const chestItems = chestText.trim() && CK.parseChestText ? CK.parseChestText(chestText).items.length : 0;
  const invCount = Object.keys(shareInventory(payload.inventory)).length;
  const current = state.recipes.length;
  const extras = [];
  if (chestItems) extras.push(`текст инвентаря (${fmt(chestItems)} ${plural(chestItems, 'позиция', 'позиции', 'позиций')})`);
  if (invCount) extras.push(`инвентарь (${fmt(invCount)} ${plural(invCount, 'позиция', 'позиции', 'позиций')})`);
  const notes = [
    `В ссылке ${fmt(count)} ${plural(count, 'рецепт', 'рецепта', 'рецептов')}${extras.length ? ` и ${extras.join(', ')}` : ''}.`
  ];
  if (current) {
    notes.push(`В вашем чек-листе сейчас ${fmt(current)} ${plural(current, 'рецепт', 'рецепта', 'рецептов')}. Замена уберёт текущий список, добавление — объединит рецепты и инвентарь.`);
  } else {
    notes.push('Ваш чек-лист пуст — список можно сразу загрузить.');
  }
  const mergeBtn = current
    ? '<button class="btn ghost" type="button" data-share-merge>Добавить к текущему</button>'
    : '';
  openModal(`<div class="modal-card">
    <div class="modal-head">
      <h2>Список по ссылке</h2>
      <button class="icon-btn" type="button" data-close aria-label="Закрыть">✕</button>
    </div>
    <div class="modal-body">
      ${notes.map((line) => `<p class="hint">${esc(line)}</p>`).join('')}
    </div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" data-close>Отмена</button>
      <span class="spacer"></span>
      ${mergeBtn}
      <button class="btn primary" type="button" data-share-replace>${current ? 'Заменить текущий' : 'Загрузить список'}</button>
    </div>
  </div>`, () => {
    const replaceBtn = $('[data-share-replace]', modal);
    if (replaceBtn) replaceBtn.addEventListener('click', () => applyShareReplace(payload, incoming));
    const mergeEl = $('[data-share-merge]', modal);
    if (mergeEl) mergeEl.addEventListener('click', () => applyShareMerge(payload, incoming));
  });
}

async function importShareFromUrl() {
  let token = '';
  try {
    token = new URLSearchParams(location.search).get('share') || '';
  } catch (err) {
    return;
  }
  if (!token) return;
  cleanShareUrl();
  if (token.length > 400000) {
    toast('Ссылка со списком слишком длинная');
    return;
  }
  let payload;
  try {
    payload = await decodeSharePayload(token);
  } catch (err) {
    toast('Не удалось прочитать ссылку со списком');
    return;
  }
  if (!payload || (payload.v !== 1 && payload.v !== 2)) {
    toast('Ссылка со списком повреждена');
    return;
  }
  const incoming = expandSharePayload(payload);
  if (!incoming.length) {
    toast('В ссылке нет рецептов');
    return;
  }
  openShareImportModal(payload, incoming);
}

/* ---------- Меню и клавиши ---------- */
function openSidebar() {
  sidebar.classList.add('open');
  scrim.classList.add('show');
}

function closeSidebar() {
  sidebar.classList.remove('open');
  scrim.classList.remove('show');
}

function applyHashSelection() {
  const hash = String(location.hash || '').replace(/^#/, '');
  if (!hash) return;
  if (hash.toLowerCase() === 'summary' || hash.toLowerCase() === 'inventory' || hash.toLowerCase() === 'map' || hash.toLowerCase() === 'catalog' || hash.toLowerCase() === 'options') {
    state.view = hash.toLowerCase();
    return;
  }
  const exact = hash.match(/^(\d+)[~-]([A-Za-z0-9_-]+)$/);
  if (exact) {
    const recipe = state.recipes.find((item) => item.num === Number(exact[1]) && item.id === exact[2]);
    if (recipe) {
      state.view = 'recipes';
      state.selectedId = recipe.id;
      return;
    }
  }
  const match = hash.match(/(\d+)/);
  if (!match) return;
  const num = Number(match[1]);
  const matches = state.recipes.filter((item) => item.num === num);
  if (!matches.length) return;
  const recipe = matches.find((item) => item.id === state.selectedId) || matches[0];
  state.view = 'recipes';
  state.selectedId = recipe.id;
}

/* ---------- События ---------- */
$('#addBtn').addEventListener('click', openAdd);
$('#deletedBtn').addEventListener('click', openDeleted);
$('#menuBtn').addEventListener('click', openSidebar);
const undoBtn = $('#undoBtn');
if (undoBtn) undoBtn.addEventListener('click', undoLast);
const redoBtn = $('#redoBtn');
if (redoBtn) redoBtn.addEventListener('click', redoLast);
$('#exportBtn').addEventListener('click', exportData);
const backupBtn = $('#backupBtn');
if (backupBtn) backupBtn.addEventListener('click', exportData);
$('#importBtn').addEventListener('click', () => $('#importFile').click());
const shareBtn = $('#shareBtn');
if (shareBtn) shareBtn.addEventListener('click', shareList);
const moreBtn = $('#moreBtn');
const sidebarMore = $('#sidebarMore');
if (moreBtn && sidebarMore) {
  moreBtn.addEventListener('click', () => {
    const open = sidebarMore.hidden;
    sidebarMore.hidden = !open;
    moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    moreBtn.classList.toggle('open', open);
  });
}
const fabAdd = $('#fabAdd');
if (fabAdd) fabAdd.addEventListener('click', openAdd);
const settingsBtn = $('#settingsBtn');
if (settingsBtn) {
  settingsBtn.addEventListener('click', () => {
    setView(state.view === 'options' ? lastMainView : 'options');
  });
}
const quickSearchBtn = $('#quickSearchBtn');
if (quickSearchBtn) quickSearchBtn.addEventListener('click', openQuickSearch);
const installBtn = $('#installBtn');
if (installBtn) {
  installBtn.addEventListener('click', async () => {
    if (!window.EonPwa || typeof window.EonPwa.promptInstall !== 'function') return;
    installBtn.disabled = true;
    try { await window.EonPwa.promptInstall(); } catch (err) { /* ignore */ }
    installBtn.disabled = false;
    updateInstallButton();
  });
}
document.addEventListener('eon-install-available', updateInstallButton);
document.addEventListener('eon-install-unavailable', updateInstallButton);
scrim.addEventListener('click', closeSidebar);

$$('.view-tab').forEach((tab) => {
  tab.addEventListener('click', () => setView(tab.dataset.view));
});

$('.view-switch').addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const tabs = $$('.view-tab');
  const index = tabs.findIndex((tab) => tab.dataset.view === state.view);
  const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
  if (next) {
    setView(next.dataset.view);
    next.focus();
  }
});

$$('.chip-btn').forEach((button) => {
  button.addEventListener('click', () => {
    state.filter = button.dataset.filter;
    const changed = selectFirstVisible();
    saveState();
    renderList();
    if (changed && state.view === 'recipes') renderDetail();
    closeSidebar();
  });
});

const selectToggleBtn = $('#selectToggle');
if (selectToggleBtn) {
  selectToggleBtn.addEventListener('click', () => {
    selectMode = !selectMode;
    if (selectMode) {
      clearDragState();
    } else {
      selectedIds.clear();
    }
    renderList();
    if (selectMode) toast('Режим выбора: отметьте рецепты, затем выберите действие');
  });
}

const selectAllBtn = $('#selectAllVisible');
if (selectAllBtn) {
  selectAllBtn.addEventListener('click', () => {
    const list = visibleRecipes();
    if (!list.length) return;
    const allVisible = list.every((recipe) => selectedIds.has(recipe.id));
    list.forEach((recipe) => {
      if (allVisible) selectedIds.delete(recipe.id);
      else selectedIds.add(recipe.id);
    });
    renderList();
  });
}

const selectClearBtn = $('#selectClear');
if (selectClearBtn) {
  selectClearBtn.addEventListener('click', () => {
    if (!selectedIds.size) return;
    selectedIds.clear();
    renderList();
  });
}

const selSummaryBtn = $('#selSummary');
if (selSummaryBtn) {
  selSummaryBtn.addEventListener('click', () => {
    const targets = checkedRecipes();
    if (!targets.length) return;
    const turnOn = !targets.every((recipe) => recipe.inSummary);
    const undo = captureUndo(['recipes']);
    targets.forEach((recipe) => { recipe.inSummary = turnOn; });
    saveState();
    renderAll();
    showUndoToast(turnOn
      ? `Добавлено в сводку: ${fmt(targets.length)}`
      : `Убрано из сводки: ${fmt(targets.length)}`, undo);
  });
}

const selCopyBtn = $('#selCopy');
if (selCopyBtn) {
  selCopyBtn.addEventListener('click', async () => {
    const targets = checkedRecipes();
    if (!targets.length) return;
    const text = targets.map((recipe) => recipeToText(recipe)).join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      fallbackCopy(text);
    }
    toast(`Скопировано рецептов: ${fmt(targets.length)}`);
  });
}

const selDeleteBtn = $('#selDelete');
if (selDeleteBtn) {
  selDeleteBtn.addEventListener('click', () => {
    const targets = checkedRecipes();
    if (!targets.length) return;
    const question = `Удалить выбранные рецепты (${fmt(targets.length)})? Они попадут в «Удалённые за сегодня» — вернуть можно будет до конца дня.`;
    if (!window.confirm(question)) return;
    selectMode = false;
    selectedIds.clear();
    const result = deleteRecipes(targets);
    if (result.removed) {
      showUndoToast(`Удалено рецептов: ${fmt(result.removed)} — можно вернуть до конца дня`, result.undo);
    }
  });
}

searchInput.addEventListener('input', () => {
  state.query = searchInput.value;
  const changed = selectFirstVisible();
  saveState();
  renderList();
  if (changed && state.view === 'recipes') renderDetail();
});

listEl.addEventListener('click', (event) => {
  const moveBtn = event.target.closest('[data-move-id]');
  if (moveBtn) {
    if (moveBtn.disabled) return;
    moveRecipeByOne(moveBtn.dataset.moveId, Number(moveBtn.dataset.dir) || 0);
    return;
  }
  const item = event.target.closest('.ri');
  if (!item) return;
  if (selectMode) {
    const id = item.dataset.id;
    if (selectedIds.has(id)) selectedIds.delete(id);
    else selectedIds.add(id);
    renderList();
    return;
  }
  if (state.view === 'recipes' && item.dataset.id === state.selectedId) {
    closeSidebar();
    return;
  }
  selectRecipe(item.dataset.id);
});

function clearDropMarks() {
  $$('.ri-wrap.drop-before, .ri-wrap.drop-after', listEl).forEach((el) => {
    el.classList.remove('drop-before', 'drop-after');
  });
}

function clearDragState() {
  dragRecipeId = null;
  dropTarget = null;
  $$('.ri-wrap.dragging', listEl).forEach((el) => el.classList.remove('dragging'));
  clearDropMarks();
}

listEl.addEventListener('dragstart', (event) => {
  if (selectMode) {
    event.preventDefault();
    return;
  }
  const wrap = event.target.closest ? event.target.closest('.ri-wrap') : null;
  if (!wrap || !wrap.dataset.orderId) return;
  dragRecipeId = wrap.dataset.orderId;
  dropTarget = null;
  wrap.classList.add('dragging');
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    try { event.dataTransfer.setData('text/plain', dragRecipeId); } catch (err) { /* ignore */ }
  }
});

listEl.addEventListener('dragover', (event) => {
  if (!dragRecipeId) return;
  const wrap = event.target.closest ? event.target.closest('.ri-wrap') : null;
  if (!wrap || !wrap.dataset.orderId || wrap.dataset.orderId === dragRecipeId) {
    clearDropMarks();
    dropTarget = null;
    return;
  }
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  const rect = wrap.getBoundingClientRect();
  const after = event.clientY > rect.top + rect.height / 2;
  clearDropMarks();
  wrap.classList.add(after ? 'drop-after' : 'drop-before');
  dropTarget = { id: wrap.dataset.orderId, after };
});

listEl.addEventListener('drop', (event) => {
  if (!dragRecipeId) return;
  event.preventDefault();
  const dragId = dragRecipeId;
  const target = dropTarget;
  clearDragState();
  if (target) reorderRecipe(dragId, target.id, target.after);
});

listEl.addEventListener('dragend', clearDragState);

detail.addEventListener('click', (event) => {
  const invResourceEl = event.target.closest('[data-inv-resource]');
  if (invResourceEl) {
    openResourceUsage(invResourceEl.dataset.invResource || '');
    return;
  }

  const invStepEl = event.target.closest('[data-inv-step]');
  if (invStepEl) {
    const key = invStepEl.dataset.key || '';
    const step = Number(invStepEl.dataset.invStep) || 0;
    if (key && step) applyInventoryAmount(key, invAmount(key) + step);
    return;
  }

  const invMapEl = event.target.closest('[data-map-resource]');
  if (invMapEl) {
    openResourceOnMap(invMapEl.dataset.mapResource || '');
    return;
  }

  const mapLocEl = event.target.closest('[data-map-loc]');
  if (mapLocEl) {
    if (Date.now() < suppressMapClickUntil) {
      event.preventDefault();
      return;
    }
    if (state.mapRouteMode) mapRouteAddHex(mapLocEl.dataset.mapLoc);
    else openMapLocation(mapLocEl.dataset.mapLoc);
    return;
  }

  const mapRemoveEl = event.target.closest('[data-map-remove]');
  if (mapRemoveEl) {
    const key = mapRemoveEl.dataset.mapRemove || '';
    state.mapSelected = mapSelectedList().filter((item) => item !== key);
    saveState();
    renderMap({ preserveScroll: true });
    return;
  }

  const whereEl = event.target.closest('[data-act="where"]');
  if (whereEl) {
    const row = whereEl.closest('[data-key]');
    if (row && row.dataset.key) openWhereToGet(row.dataset.key);
    return;
  }

  const recipeLink = event.target.closest('[data-recipe]');
  if (recipeLink) {
    const target = state.recipes.find((item) => item.id === recipeLink.dataset.recipe);
    if (target) selectRecipe(target.id);
    return;
  }

  const scopeBtn = event.target.closest('[data-scope]');
  if (scopeBtn) {
    state.summaryScope = ['all', 'active', 'selected'].includes(scopeBtn.dataset.scope)
      ? scopeBtn.dataset.scope
      : 'all';
    saveState();
    renderSummary();
    return;
  }

  const rarityBtn = event.target.closest('[data-inv-rarity]');
  if (rarityBtn) {
    const code = rarityBtn.dataset.invRarity || '';
    const allowed = invRarityOrder();
    if (allowed.includes(code)) {
      state.invRarity = toggleFilterList(state.invRarity, code, allowed);
      saveState();
      renderInventory();
    }
    return;
  }

  const locToggle = event.target.closest('[data-inv-loc-toggle]');
  if (locToggle) {
    invLocOpen = !invLocOpen;
    renderInventory();
    return;
  }

  const locClear = event.target.closest('[data-inv-loc-clear]');
  if (locClear) {
    if (state.invLocation.length) {
      state.invLocation = [];
      saveState();
    }
    invLocOpen = true;
    renderInventory();
    return;
  }

  const catalogCraftBtn = event.target.closest('[data-catalog-craft]');
  if (catalogCraftBtn) {
    openCraftPreview(catalogCraftBtn.dataset.catalogCraft || '', { source: 'catalog' });
    return;
  }

  const catalogItemEl = event.target.closest('[data-catalog-item]');
  if (catalogItemEl) {
    openCatalogItem(catalogItemEl.dataset.catalogItem, Number(catalogItemEl.dataset.itemIdx));
    return;
  }

  const catalogRarityBtn = event.target.closest('[data-catalog-rarity]');
  if (catalogRarityBtn) {
    const code = catalogRarityBtn.dataset.catalogRarity || '';
    const allowed = catalogRarityOrder();
    if (allowed.includes(code)) {
      state.catalogRarity = toggleFilterList(state.catalogRarity, code, allowed);
      catalogLimit = CATALOG_PAGE;
      saveState();
      renderCatalog();
    }
    return;
  }

  const catalogTagToggle = event.target.closest('[data-catalog-tag-toggle]');
  if (catalogTagToggle) {
    catalogTagsOpen = !catalogTagsOpen;
    renderCatalog();
    return;
  }

  const catalogTagClear = event.target.closest('[data-catalog-tag-clear]');
  if (catalogTagClear) {
    if (state.catalogTags.length) {
      state.catalogTags = [];
      saveState();
    }
    catalogTagsOpen = true;
    catalogLimit = CATALOG_PAGE;
    renderCatalog();
    return;
  }

  const actionEl = event.target.closest('[data-act]');
  const bonusBtn = event.target.closest('[data-bonus]');
  if (bonusBtn) {
    const recipe = selectedRecipe();
    if (!recipe) return;
    recipe.bonus = normalizeBonus(bonusBtn.dataset.bonus);
    applyCraftSettings(recipe);
    saveState();
    const field = detail.querySelector('#craftBonus');
    if (field) field.value = recipe.bonus;
    refreshProgress(recipe);
    renderList();
    return;
  }
  if (!actionEl) return;
  const action = actionEl.dataset.act;
  if (action === 'moremenu') {
    toggleRecipeMenu();
    return;
  }
  closeRecipeMenu();

  if (action === 'add') { openAdd(); return; }
  if (action === 'demo') { addDemo(); return; }
  if (action === 'opencatalog') { setView('catalog'); return; }
  if (action === 'sumplan') { openPlan(); return; }
  if (action === 'sumdone') {
    const key = actionEl.dataset.key || '';
    const item = actionEl.closest('.sum-item');
    const need = Number(item && item.dataset.need) || 0;
    if (!key || !(need > 0)) return;
    if (invAmount(key) >= need) {
      toast('Ресурс уже собран');
      return;
    }
    if (applyInventoryAmount(key, need)) toast('Ресурс отмечен собранным');
    return;
  }
  if (action === 'chestopen') { openChestModal(); return; }

  if (action === 'options-token-toggle') {
    optionsTokenVisible = !optionsTokenVisible;
    const input = $('#optionsToken', detail);
    if (input) {
      input.type = optionsTokenVisible ? 'text' : 'password';
      input.focus();
    }
    actionEl.textContent = optionsTokenVisible ? 'Скрыть' : 'Показать';
    return;
  }
  if (action === 'options-token-check') {
    verifyOptionsToken();
    return;
  }
  if (action === 'hotkeys-help') {
    openHotkeysHelp();
    return;
  }
  if (action === 'settings-reset-filters') {
    resetAllViewFilters();
    return;
  }
  if (action === 'queue-open') {
    if (!readEditorQueue().length) {
      toast('Очередь редактора пуста');
      return;
    }
    window.location.href = 'editor.html?queue=1';
    return;
  }
  if (action === 'queue-add-modified') {
    const targets = state.recipes.filter((item) => item.modified || item.title === EDITED_TITLE);
    if (!targets.length) {
      toast('Нет изменённых рецептов');
      return;
    }
    if (queueRecipesForEditor(targets, false)) renderOptions();
    return;
  }
  if (action === 'queue-clear') {
    if (!readEditorQueue().length) return;
    if (!window.confirm('Очистить очередь редактора?')) return;
    if (writeEditorQueue([])) {
      renderOptions();
      toast('Очередь редактора очищена');
    }
    return;
  }
  if (action === 'queue-remove') {
    const index = Number(actionEl.dataset.queueIdx);
    const queue = readEditorQueue();
    if (!Number.isInteger(index) || index < 0 || index >= queue.length) return;
    queue.splice(index, 1);
    if (writeEditorQueue(queue)) renderOptions();
    return;
  }

  if (action === 'sumcopy') {
    const key = actionEl.dataset.key;
    let entry = null;
    try {
      const entries = filterSummaryEntries(aggregateResources(summaryRecipes()), state.sumQuery, state.summaryHideDone);
      entry = entries.find((e) => e.key === key) || null;
    } catch (err) { /* ignore */ }
    if (!entry) return;
    copySummaryEntry(entry);
    return;
  }
  if (action === 'sumexp') {
    const key = actionEl.dataset.key;
    if (summaryExpanded.has(key)) summaryExpanded.delete(key);
    else summaryExpanded.add(key);
    const scrollY = window.scrollY;
    renderSummary();
    window.scrollTo(0, scrollY);
    return;
  }
  if (action === 'sumshowall') {
    state.summaryScope = 'all';
    saveState();
    renderSummary();
    return;
  }
  if (action === 'sumresetfilters') {
    state.sumQuery = '';
    state.summaryHideDone = false;
    saveState();
    renderSummary();
    return;
  }
  if (action === 'sumpickall') {
    const undo = captureUndo(['recipes']);
    state.recipes.forEach((item) => { item.inSummary = true; });
    saveState();
    renderList();
    renderSummary();
    showUndoToast('Все рецепты добавлены в сводку', undo);
    return;
  }
  if (action === 'sumpicknone') {
    const undo = captureUndo(['recipes']);
    state.recipes.forEach((item) => { item.inSummary = false; });
    saveState();
    renderList();
    renderSummary();
    showUndoToast('Выбор для сводки очищен', undo);
    return;
  }
  if (action === 'copyres') {
    copySummaryResources();
    return;
  }
  if (action === 'invcraft') {
    openCraftPreview();
    return;
  }
  if (action === 'catalogcraft') {
    openCraftPreview('', { source: 'catalog' });
    return;
  }
  if (action === 'invcopy') {
    copyInventorySummary();
    return;
  }
  if (action === 'invresetfilters') {
    state.invQuery = '';
    state.invHideEnough = false;
    state.invActivity = '';
    state.invRarity = [];
    state.invLocation = [];
    invLocOpen = false;
    saveState();
    renderInventory();
    return;
  }
  if (action === 'catalogresetfilters') {
    state.catalogQuery = '';
    state.catalogRarity = [];
    state.catalogTags = [];
    catalogTagsOpen = false;
    catalogLimit = CATALOG_PAGE;
    saveState();
    renderCatalog();
    return;
  }
  if (action === 'catalogadd') {
    const recipe = catalogState.byKey.get(actionEl.dataset.catalogAdd || '');
    if (!recipe) return;
    const undo = captureUndo(['recipes']);
    const added = addCatalogToChecklist([recipe]);
    if (!added) {
      toast('Рецепт уже в чек-листе');
      return;
    }
    const entry = recordUndo(undo, { label: 'Добавление рецепта' });
    toast('Рецепт добавлен в чек-лист', [
      {
        label: 'Открыть',
        onClick: () => {
          const addedRecipe = findRecipeMatch(recipe);
          if (addedRecipe) selectRecipe(addedRecipe.id);
        }
      },
      { label: 'Отменить', onClick: () => undoEntry(entry) }
    ]);
    return;
  }
  if (action === 'catalogaddgroup') {
    const rarity = actionEl.dataset.rarity || '';
    const targets = filteredCatalogRecipes().filter((recipe) => recipe.rarity === rarity);
    const missingCount = targets.filter((recipe) => !findRecipeMatch(recipe)).length;
    if (!missingCount) {
      toast('Все рецепты этой редкости уже в чек-листе');
      return;
    }
    if (missingCount > 10) {
      const question = `Добавить в чек-лист ${fmt(missingCount)} ${plural(missingCount, 'рецепт', 'рецепта', 'рецептов')} редкости «${rarityLabel(rarity) || rarity}»?`;
      if (!window.confirm(question)) return;
    }
    const undo = captureUndo(['recipes']);
    const added = addCatalogToChecklist(targets);
    if (added) {
      showUndoToast(`Добавлено в чек-лист: ${fmt(added)} ${plural(added, 'рецепт', 'рецепта', 'рецептов')}`, undo);
    } else {
      toast('Все рецепты этой редкости уже в чек-листе');
    }
    return;
  }
  if (action === 'catalogaddall') {
    const found = filteredCatalogRecipes();
    if (!found.length) return;
    if (found.length > 10) {
      const question = `Добавить в чек-лист ${fmt(found.length)} ${plural(found.length, 'рецепт', 'рецепта', 'рецептов')}?`;
      if (!window.confirm(question)) return;
    }
    const undo = captureUndo(['recipes']);
    const added = addCatalogToChecklist(found);
    if (added) {
      showUndoToast(`Добавлено в чек-лист: ${fmt(added)} ${plural(added, 'рецепт', 'рецепта', 'рецептов')}`, undo);
    } else {
      toast('Все найденные рецепты уже в чек-листе');
    }
    return;
  }
  if (action === 'catalogmore') {
    catalogLimit += CATALOG_PAGE;
    renderCatalog();
    return;
  }
  if (action === 'catalogreload') {
    catalogState.error = '';
    catalogState.loaded = false;
    catalogState.loadPromise = null;
    renderCatalog();
    return;
  }
  if (action === 'inclall') {
    const undo = captureUndo(['recipes']);
    state.recipes.forEach((item) => { item.excluded = false; });
    saveState();
    renderList();
    renderCurrent();
    showUndoToast('Все рецепты снова учитываются', undo);
    return;
  }
  if (action === 'invclear') {
    if (!window.confirm('Обнулить весь запас в инвентаре?')) return;
    const undo = captureUndo(['recipes', 'inventory', 'chestText']);
    state.inventory = {};
    if (CK.syncChestTextWithInventory) CK.syncChestTextWithInventory();
    syncAllFromInventory();
    saveState();
    renderList();
    renderInventory();
    showUndoToast('Запас очищен', undo);
    return;
  }
  if (action === 'chestapply') {
    const area = $('#chestText', detail);
    const text = area ? area.value : (state.chestText || '');
    const undo = captureUndo(['recipes', 'inventory', 'chestText']);
    state.chestText = text;
    const result = CK.applyChestTextToInventory(text);
    saveState();
    renderList();
    renderInventory();
    showUndoToast(result.applied
      ? `В инвентарь загружено ресурсов: ${fmt(result.applied)}`
      : 'В тексте не найдено подходящих строк', undo);
    return;
  }
  if (action === 'chestclear') {
    if (!state.chestText) {
      toast('Текст уже пуст');
      return;
    }
    const undo = captureUndo(['chestText']);
    state.chestText = '';
    saveState();
    const area = $('#chestText', detail);
    if (area) area.value = '';
    if (CK.updateChestStatus) CK.updateChestStatus();
    showUndoToast('Текст сундука очищен — запас в инвентаре сохранён', undo);
    return;
  }
  if (action === 'mapclear') {
    state.mapSelected = [];
    saveState();
    renderMap({ preserveScroll: true });
    return;
  }
  if (action === 'mapsave') {
    if (saveState()) toast('Карта сохранена локально в этом браузере');
    else toast('Не удалось сохранить карту в браузере');
    return;
  }
  if (action === 'mapexport') {
    downloadMapImage();
    return;
  }
  if (action === 'mapcopy') {
    copyMapImage();
    return;
  }
  if (action === 'maplocations') {
    openMapLocations();
    return;
  }
  if (action === 'mapresources') {
    const side = detail.querySelector('.map-side');
    if (side) side.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (action === 'maptop') {
    const board = detail.querySelector('.map-board-card');
    if (board) board.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (action === 'mapzoomin') { stepMapZoom(1); return; }
  if (action === 'mapzoomout') { stepMapZoom(-1); return; }
  if (action === 'mapzoomreset') { resetMapZoom(); return; }
  if (action === 'maproutecopy') {
    copyMapRoute();
    return;
  }
  if (action === 'maprouterest') {
    mapRouteAddRest();
    return;
  }
  if (action === 'maprouteundo') {
    const route = mapRouteList();
    if (route.length) {
      route.pop();
      mapRouteSet(route);
    }
    return;
  }
  if (action === 'maprouteclear') {
    if (mapRouteList().length) mapRouteSet([]);
    return;
  }
  if (action === 'maproutesave') {
    openMapRouteSlotSave();
    return;
  }
  if (action === 'maprouteslotload') {
    mapRouteSlotLoad(actionEl.dataset.slotId || '');
    return;
  }
  if (action === 'maprouteslotdelete') {
    mapRouteSlotDelete(actionEl.dataset.slotId || '');
    return;
  }
  if (action === 'mapfullscreen') {
    if (mapIsFullscreen()) {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
    } else if (typeof detail.requestFullscreen === 'function') {
      detail.requestFullscreen().catch(() => toast('Не удалось включить полноэкранный режим'));
    } else {
      toast('Полноэкранный режим недоступен в этом браузере');
    }
    return;
  }
  if (action === 'mapmarkview') {
    const recipes = countedRecipes().filter((recipe) => recipe.inSummary);
    if (!recipes.length) {
      toast('Нет рецептов, отмеченных «★ В сводке»');
      return;
    }
    const keys = mapResourceKeysForRecipes(recipes);
    if (!keys.length) {
      toast('В выборке нет ресурсов с локациями на карте');
      return;
    }
    const added = addMapResources(keys);
    toast(added ? `Отмечено на карте ресурсов: ${added}` : 'Все ресурсы выборки уже отмечены на карте');
    return;
  }
  if (action === 'mapmarkall') {
    const recipes = countedRecipes();
    if (!recipes.length) {
      toast('Нет рецептов для расчёта');
      return;
    }
    const keys = mapResourceKeysForRecipes(recipes);
    if (!keys.length) {
      toast('В подсчитанных рецептах нет ресурсов с локациями на карте');
      return;
    }
    const added = addMapResources(keys);
    toast(added ? `Отмечено на карте ресурсов: ${added}` : 'Все подсчитанные ресурсы уже отмечены на карте');
    return;
  }

  const recipe = selectedRecipe();
  if (!recipe) return;

  const row = actionEl.closest('.row');
  if (row && (action === 'inc' || action === 'dec' || action === 'allrow')) {
    const kind = row.dataset.kind;
    const idx = Number(row.dataset.idx);
    const item = kind === 'ether'
      ? { cat: 'Ether', name: 'Эфир', need: recipe.ether }
      : recipe.items[idx];
    if (!item) return;
    const need = effectiveNeed(recipe, item.need);
    const have = invAmount(itemKey(item));
    const step = event.shiftKey ? 10 : 1;
    let next;
    if (action === 'inc') next = have + step;
    else if (action === 'dec') next = Math.max(0, have - step);
    else next = have >= need ? 0 : need;
    setGot(recipe, kind, idx, next);
    return;
  }

  switch (action) {
    case 'all': {
      const undo = captureUndo(['recipes', 'inventory']);
      [].concat(
        recipe.ether > 0 ? [{ cat: 'Ether', name: 'Эфир', need: recipe.ether }] : [],
        recipe.items
      ).forEach((item) => {
        const key = itemKey(item);
        setInvAmount(key, Math.max(invAmount(key), effectiveNeed(recipe, item.need)));
      });
      syncAllFromInventory();
      afterInventoryChange();
      showUndoToast('Все ресурсы отмечены', undo);
      break;
    }
    case 'consume': {
      const plan = recipeConsumePlan(recipe);
      if (!plan.length) {
        toast('В инвентаре нет ресурсов для списания');
        break;
      }
      const undo = captureUndo(['recipes', 'inventory', 'chestText']);
      plan.forEach((row) => setInvAmount(row.key, Math.max(0, invAmount(row.key) - row.take)));
      if (CK.syncChestTextWithInventory) CK.syncChestTextWithInventory();
      syncAllFromInventory();
      afterInventoryChange();
      showUndoToast('Состав списан из инвентаря', undo);
      break;
    }
    case 'reset': {
      if (!window.confirm('Убрать ресурсы этого рецепта из инвентаря? Это затронет другие рецепты, где они используются.')) break;
      const undo = captureUndo(['recipes', 'inventory']);
      [].concat(
        recipe.ether > 0 ? [{ cat: 'Ether', name: 'Эфир', need: recipe.ether }] : [],
        recipe.items
      ).forEach((item) => setInvAmount(itemKey(item), 0));
      syncAllFromInventory();
      afterInventoryChange();
      showUndoToast('Ресурсы убраны из инвентаря', undo);
      break;
    }
    case 'copy':
      copyRecipe(recipe);
      break;
    case 'craftpreview':
      openCraftPreview(recipe.id);
      break;
    case 'sumtoggle': {
      const undo = captureUndo(['recipes']);
      recipe.inSummary = !recipe.inSummary;
      saveState();
      renderDetail();
      renderList();
      showUndoToast(recipe.inSummary ? 'Рецепт добавлен в сводку' : 'Рецепт убран из сводки', undo);
      break;
    }
    case 'excltoggle': {
      const undo = captureUndo(['recipes']);
      recipe.excluded = !recipe.excluded;
      saveState();
      renderDetail();
      renderList();
      showUndoToast(recipe.excluded ? 'Рецепт исключён из расчётов' : 'Рецепт снова учитывается', undo);
      break;
    }
    case 'edit':
      openEdit(recipe);
      break;
    case 'queue':
      queueRecipesForEditor(recipe, true);
      break;
    case 'del':
      deleteRecipe(recipe);
      break;
    default:
      break;
  }
});

detail.addEventListener('input', (event) => {
  if (event.target.id === 'optionsToken') {
    optionsToken = event.target.value.trim();
    optionsStatus = { kind: '', text: '' };
    const statusEl = detail.querySelector('.options-status');
    if (statusEl) statusEl.remove();
    if (optionsRemember) saveEditorToken(optionsToken);
    return;
  }
  if (event.target.id === 'sumSearch') {
    state.sumQuery = event.target.value;
    saveState();
    if (!sumComposing) renderSummary();
    return;
  }
  if (event.target.id === 'invSearch') {
    state.invQuery = event.target.value;
    saveState();
    if (!invComposing) renderInventory();
    return;
  }
  if (event.target.id === 'catalogSearch') {
    state.catalogQuery = event.target.value;
    catalogLimit = CATALOG_PAGE;
    saveState();
    if (!catalogComposing) renderCatalog();
    return;
  }
  if (event.target.id === 'mapSearch') {
    state.mapQuery = event.target.value;
    saveState();
    if (!mapComposing) refreshMapPicker();
    return;
  }
  const sumInput = event.target.closest('.sum-got');
  if (sumInput) {
    const raw = sumInput.value.trim();
    applyInventoryAmount(sumInput.dataset.key, raw === '' ? 0 : Number(raw));
    return;
  }
  const invInput = event.target.closest('.inv-got');
  if (invInput) {
    const raw = invInput.value.trim();
    applyInventoryAmount(invInput.dataset.key, raw === '' ? 0 : Number(raw));
    return;
  }
  if (event.target.id === 'craftQty' || event.target.id === 'craftBonus') {
    const recipe = selectedRecipe();
    if (!recipe) return;
    if (event.target.id === 'craftQty') recipe.qty = normalizeQty(event.target.value);
    else recipe.bonus = normalizeBonus(event.target.value);
    saveState();
    refreshProgress(recipe);
    renderList();
    return;
  }
  const input = event.target.closest('.got');
  if (!input) return;
  const recipe = selectedRecipe();
  const row = input.closest('.row');
  if (!recipe || !row) return;
  const value = input.value.trim() === '' ? 0 : Number(input.value);
  setGot(recipe, row.dataset.kind, Number(row.dataset.idx), Number.isFinite(value) ? value : 0);
});

detail.addEventListener('change', (event) => {
  if (event.target.id === 'invQuick') {
    jumpToInventoryResource(event.target.value);
    return;
  }
  if (event.target.matches && event.target.matches('[data-setting]')) {
    const key = event.target.dataset.setting;
    if (key === 'confirmDelete' || key === 'compactList') {
      state.settings = normalizeSettings(Object.assign({}, state.settings, { [key]: event.target.checked }));
      saveState();
      if (key === 'compactList') renderList();
      toast(key === 'confirmDelete'
        ? (state.settings.confirmDelete ? 'Подтверждение удаления включено' : 'Подтверждение удаления выключено')
        : (state.settings.compactList ? 'Компактный список включён' : 'Компактный список выключен'));
    }
    return;
  }
  if (event.target.id === 'optionsRemember') {
    optionsRemember = event.target.checked;
    if (optionsRemember) {
      if (optionsToken) saveEditorToken(optionsToken);
      toast(optionsToken ? 'Токен сохранён в этом браузере' : 'Введите токен — он сохранится после ввода');
    } else {
      saveEditorToken('');
      toast('Сохранённый токен удалён');
    }
    return;
  }
  if (event.target.id === 'optionsToken') {
    if (optionsRemember) saveEditorToken(optionsToken);
    return;
  }
  if (event.target.id === 'mapRouteAttr') {
    const attrs = CK.MAP_FATIGUE_ATTRS || [];
    const attrId = event.target.value;
    state.mapRouteAttr = attrs.some((attr) => attr.id === attrId)
      ? attrId
      : (attrs[0] ? attrs[0].id : 'body');
    saveState();
    renderMap({ preserveScroll: true });
    return;
  }
  if (event.target.id === 'mapRouteFatigue') {
    state.mapRouteFatigue = CK.mapFatigueClamp
      ? CK.mapFatigueClamp(event.target.value)
      : Math.max(0, Math.min(100, Math.round(Number(event.target.value) || 0)));
    saveState();
    renderMap({ preserveScroll: true });
    return;
  }
  if (event.target.id === 'mapRouteSteps') {
    state.mapRouteSteps = event.target.checked;
    saveState();
    return;
  }
  if (event.target.id === 'mapRouteMode') {
    state.mapRouteMode = event.target.checked;
    saveState();
    renderMap({ preserveScroll: true });
    const toggle = detail.querySelector('#mapRouteMode');
    if (toggle) {
      try { toggle.focus({ preventScroll: true }); } catch (err) { toggle.focus(); }
    }
    return;
  }
  if (event.target.matches('[data-map-res]')) {
    const key = event.target.dataset.mapRes || '';
    const entry = (CK.ATLAS || []).find((item) => item.key === key);
    if (entry && CK.mapEntrySelectable(entry)) {
      const list = mapSelectedList().slice();
      const index = list.indexOf(key);
      if (index >= 0) list.splice(index, 1);
      else list.push(key);
      state.mapSelected = list;
      saveState();
      renderMap({ preserveScroll: true });
      const target = Array.prototype.slice.call(detail.querySelectorAll('[data-map-res]'))
        .find((el) => el.dataset.mapRes === key);
      if (target) {
        try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
      }
    }
    return;
  }
  if (event.target.id === 'sumHideDone') {
    state.summaryHideDone = event.target.checked;
    saveState();
    renderSummary();
    return;
  }
  if (event.target.id === 'invHideEnough') {
    state.invHideEnough = event.target.checked;
    saveState();
    renderInventory();
    return;
  }
  if (event.target.id === 'invActivity') {
    const value = event.target.value;
    state.invActivity = (CK.ATLAS_ACTIVITIES || []).includes(value) ? value : '';
    saveState();
    renderInventory();
    return;
  }
  if (event.target.matches('[data-inv-loc]')) {
    const place = event.target.dataset.invLoc || '';
    const allowed = CK.ATLAS_LOCATIONS || [];
    if (allowed.includes(place)) {
      state.invLocation = toggleFilterList(state.invLocation, place, allowed);
      invLocOpen = true;
      saveState();
      renderInventory();
    }
    return;
  }
  if (event.target.matches('[data-catalog-tag]')) {
    const tag = event.target.dataset.catalogTag || '';
    const allowed = catalogState.tags || [];
    if (allowed.includes(tag)) {
      state.catalogTags = toggleFilterList(state.catalogTags, tag, allowed);
      catalogTagsOpen = true;
      catalogLimit = CATALOG_PAGE;
      saveState();
      renderCatalog();
    }
    return;
  }
  if (event.target.matches('.sum-got')) {
    const raw = event.target.value.trim();
    setInvAmount(event.target.dataset.key, raw === '' ? 0 : Number(raw));
    syncAllFromInventory();
    saveState();
    renderList();
    renderSummary();
    return;
  }
  if (event.target.matches('.inv-got')) {
    const raw = event.target.value.trim();
    setInvAmount(event.target.dataset.key, raw === '' ? 0 : Number(raw));
    syncAllFromInventory();
    saveState();
    renderList();
    renderInventory();
    return;
  }
  if (event.target.id === 'craftQty' || event.target.id === 'craftBonus') {
    const recipe = selectedRecipe();
    if (!recipe) return;
    if (event.target.id === 'craftQty') {
      recipe.qty = normalizeQty(event.target.value);
      event.target.value = recipe.qty;
    } else {
      recipe.bonus = normalizeBonus(event.target.value);
      event.target.value = recipe.bonus;
    }
    applyCraftSettings(recipe);
    saveState();
    refreshProgress(recipe);
    renderList();
  }
});

detail.addEventListener('compositionstart', (event) => {
  if (event.target.id === 'sumSearch') sumComposing = true;
  if (event.target.id === 'invSearch') invComposing = true;
  if (event.target.id === 'catalogSearch') catalogComposing = true;
  if (event.target.id === 'mapSearch') mapComposing = true;
});

detail.addEventListener('compositionend', (event) => {
  if (event.target.id === 'sumSearch') {
    sumComposing = false;
    state.sumQuery = event.target.value;
    saveState();
    renderSummary();
    return;
  }
  if (event.target.id === 'invSearch') {
    invComposing = false;
    state.invQuery = event.target.value;
    saveState();
    renderInventory();
    return;
  }
  if (event.target.id === 'catalogSearch') {
    catalogComposing = false;
    state.catalogQuery = event.target.value;
    catalogLimit = CATALOG_PAGE;
    saveState();
    renderCatalog();
    return;
  }
  if (event.target.id === 'mapSearch') {
    mapComposing = false;
    state.mapQuery = event.target.value;
    saveState();
    refreshMapPicker();
  }
});

detail.addEventListener('contextmenu', (event) => {
  const locEl = event.target.closest ? event.target.closest('[data-map-loc]') : null;
  if (!locEl) return;
  const route = mapRouteList();
  const hexId = locEl.dataset.mapLoc || '';
  const inRoute = route.some((entry) => entry === hexId);
  if (!state.mapRouteMode && !inRoute) return;
  event.preventDefault();
  if (!route.length) return;
  mapCancelFromHex(hexId, true);
});

// Долгое нажатие на гекс (мобильные): то же, что ПКМ — отменить шаг или привал.
detail.addEventListener('touchstart', (event) => {
  mapLastTouchAt = Date.now();
  if (!event.touches || event.touches.length !== 1) {
    if (mapLongPress) {
      clearTimeout(mapLongPress.timer);
      mapLongPress = null;
    }
    return;
  }
  const locEl = event.target.closest ? event.target.closest('[data-map-loc]') : null;
  if (!locEl) return;
  const hexId = locEl.dataset.mapLoc || '';
  const route = mapRouteList();
  const inRoute = route.some((entry) => entry === hexId);
  if (!route.length || (!state.mapRouteMode && !inRoute)) return;
  const touch = event.touches[0];
  if (mapLongPress) clearTimeout(mapLongPress.timer);
  const press = { x: touch.clientX, y: touch.clientY, hexId, fired: false, timer: 0 };
  press.timer = setTimeout(() => {
    if (mapLongPress !== press) return;
    press.fired = true;
    if (mapCancelFromHex(hexId, true)) {
      if (navigator.vibrate) {
        try { navigator.vibrate(15); } catch (err) { /* ignore */ }
      }
    }
  }, MAP_LONG_PRESS_MS);
  mapLongPress = press;
}, { passive: true });

detail.addEventListener('touchmove', (event) => {
  if (!mapLongPress) return;
  const touch = event.touches && event.touches[0];
  if (!touch || Math.hypot(touch.clientX - mapLongPress.x, touch.clientY - mapLongPress.y) > MAP_LONG_PRESS_MOVE) {
    clearTimeout(mapLongPress.timer);
    mapLongPress = null;
  }
}, { passive: true });

const endMapLongPress = () => {
  if (!mapLongPress) return;
  clearTimeout(mapLongPress.timer);
  const fired = mapLongPress.fired;
  mapLongPress = null;
  if (fired) suppressMapClickUntil = Math.max(suppressMapClickUntil, Date.now() + 500);
};
detail.addEventListener('touchend', endMapLongPress, { passive: true });
detail.addEventListener('touchcancel', () => {
  if (mapLongPress) {
    clearTimeout(mapLongPress.timer);
    mapLongPress = null;
  }
}, { passive: true });

detail.addEventListener('keydown', (event) => {
  if (event.target.id === 'invQuick' && event.key === 'Enter') {
    event.preventDefault();
    jumpToInventoryResource(event.target.value);
    return;
  }
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const mapLocEl = event.target.closest ? event.target.closest('[data-map-loc]') : null;
  if (!mapLocEl) return;
  event.preventDefault();
  if (state.mapRouteMode) mapRouteAddHex(mapLocEl.dataset.mapLoc);
  else openMapLocation(mapLocEl.dataset.mapLoc);
});

// Масштабирование карты: щипок двумя пальцами и Ctrl/⌘ + колесо мыши.
detail.addEventListener('touchstart', (event) => {
  if (event.touches.length !== 2) return;
  const scroll = event.target.closest ? event.target.closest('.map-scroll') : null;
  if (!scroll) return;
  const a = event.touches[0];
  const b = event.touches[1];
  mapPinch = {
    scroll,
    startDist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
    startZoom: mapZoom
  };
}, { passive: true });

detail.addEventListener('touchmove', (event) => {
  if (!mapPinch || event.touches.length !== 2) return;
  if (!mapPinch.scroll.isConnected) {
    mapPinch = null;
    return;
  }
  event.preventDefault();
  const a = event.touches[0];
  const b = event.touches[1];
  const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
  const rect = mapPinch.scroll.getBoundingClientRect();
  setMapZoom(mapPinch.startZoom * (dist / mapPinch.startDist), {
    x: (a.clientX + b.clientX) / 2 - rect.left,
    y: (a.clientY + b.clientY) / 2 - rect.top
  });
}, { passive: false });

const endMapPinch = (event) => {
  if (!event.touches || event.touches.length < 2) mapPinch = null;
};
detail.addEventListener('touchend', endMapPinch, { passive: true });
detail.addEventListener('touchcancel', () => { mapPinch = null; }, { passive: true });

detail.addEventListener('wheel', (event) => {
  if (!event.ctrlKey && !event.metaKey) return;
  const scroll = event.target.closest ? event.target.closest('.map-scroll') : null;
  if (!scroll) return;
  event.preventDefault();
  const rect = scroll.getBoundingClientRect();
  setMapZoom(mapZoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15), {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top
  });
}, { passive: false });

function syncCounterInput(event) {
  const input = event.target.closest('.got');
  if (!input) return;
  const row = input.closest('.row');
  if (!row) return;
  input.value = invAmount(row.dataset.key);
}
detail.addEventListener('change', syncCounterInput);
detail.addEventListener('focusout', syncCounterInput);

function syncInvLocPanel() {
  const wrap = detail.querySelector('[data-inv-loc-wrap]');
  if (!wrap) return;
  wrap.classList.toggle('open', invLocOpen);
  const btn = wrap.querySelector('[data-inv-loc-toggle]');
  if (btn) btn.setAttribute('aria-expanded', String(invLocOpen));
  const panel = wrap.querySelector('.inv-multi-panel');
  if (panel) panel.hidden = !invLocOpen;
}

function syncCatalogTagPanel() {
  const wrap = detail.querySelector('[data-catalog-tag-wrap]');
  if (!wrap) return;
  wrap.classList.toggle('open', catalogTagsOpen);
  const btn = wrap.querySelector('[data-catalog-tag-toggle]');
  if (btn) btn.setAttribute('aria-expanded', String(catalogTagsOpen));
  const panel = wrap.querySelector('.inv-multi-panel');
  if (panel) panel.hidden = !catalogTagsOpen;
}

document.addEventListener('click', (event) => {
  if (!event.target.closest('.act-more')) closeRecipeMenu();
  if (invLocOpen && !event.target.closest('[data-inv-loc-wrap]')) {
    invLocOpen = false;
    syncInvLocPanel();
  }
  if (catalogTagsOpen && !event.target.closest('[data-catalog-tag-wrap]')) {
    catalogTagsOpen = false;
    syncCatalogTagPanel();
  }
});

function isEditableElement(el) {
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

document.addEventListener('keydown', (event) => {
  const mod = event.ctrlKey || event.metaKey;
  const rawKey = String(event.key || '');
  const keyLower = rawKey.toLowerCase();
  const code = event.code || '';
  if (mod && !event.altKey && !event.shiftKey && !event.isComposing && (code === 'KeyK' || keyLower === 'k' || keyLower === 'л')) {
    event.preventDefault();
    if (quickSearchState && modal.open) {
      const input = $('#quickSearchInput', modal);
      if (input) {
        input.focus();
        input.select();
      }
      return;
    }
    openQuickSearch();
    return;
  }
  if (mod && !event.altKey && !event.isComposing && !modal.open && !isEditableElement(document.activeElement)) {
    if (code === 'KeyZ' || keyLower === 'z' || keyLower === 'я') {
      event.preventDefault();
      if (event.shiftKey) redoLast();
      else undoLast();
      return;
    }
    if (!event.shiftKey && (code === 'KeyY' || keyLower === 'y' || keyLower === 'н')) {
      event.preventDefault();
      redoLast();
      return;
    }
  }
  const editable = isEditableElement(document.activeElement);
  if (!modal.open && !event.isComposing && !editable) {
    if (event.altKey && !event.ctrlKey && !event.metaKey) {
      const digit = /^(?:Digit|Numpad)([1-5])$/.exec(code);
      if (digit) {
        const target = VIEW_KEYS[Number(digit[1]) - 1];
        if (target) {
          event.preventDefault();
          setView(target);
          return;
        }
      }
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      if (rawKey === '?' || (code === 'Slash' && event.shiftKey)) {
        event.preventDefault();
        openHotkeysHelp();
        return;
      }
      if (code === 'KeyJ' || keyLower === 'j' || keyLower === 'о') {
        event.preventDefault();
        selectRelativeRecipe(1);
        return;
      }
      if (code === 'KeyK' || keyLower === 'k' || keyLower === 'л') {
        event.preventDefault();
        selectRelativeRecipe(-1);
        return;
      }
      if (code === 'KeyN' || keyLower === 'n' || keyLower === 'т') {
        event.preventDefault();
        openAdd();
        return;
      }
    }
    if (mod && event.shiftKey && (code === 'KeyE' || keyLower === 'e' || keyLower === 'у')) {
      event.preventDefault();
      exportData();
      return;
    }
  }
  if (event.key === 'Escape' && !modal.open) {
    const menuWrap = detail.querySelector('.act-more.open');
    if (menuWrap) {
      event.preventDefault();
      closeRecipeMenu();
      const btn = menuWrap.querySelector('[data-act="moremenu"]');
      if (btn) btn.focus();
      return;
    }
  }
  if (event.key === 'Escape' && invLocOpen && !modal.open) {
    invLocOpen = false;
    syncInvLocPanel();
    const btn = detail.querySelector('[data-inv-loc-toggle]');
    if (btn) btn.focus();
    return;
  }
  if (event.key === 'Escape' && catalogTagsOpen && !modal.open) {
    catalogTagsOpen = false;
    syncCatalogTagPanel();
    const btn = detail.querySelector('[data-catalog-tag-toggle]');
    if (btn) btn.focus();
    return;
  }
  if (event.key === '/' && !modal.open && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
    event.preventDefault();
    const target = state.view === 'summary' ? $('#sumSearch', detail)
      : state.view === 'inventory' ? $('#invSearch', detail)
      : state.view === 'catalog' ? $('#catalogSearch', detail)
      : state.view === 'map' ? $('#mapSearch', detail)
      : searchInput;
    if (target) {
      target.focus();
      target.select();
    }
  }
  if (event.key === 'Escape' && sidebar.classList.contains('open')) closeSidebar();
});

document.addEventListener('fullscreenchange', () => {
  syncMapFullscreenButton();
  applyMapZoom();
});

window.addEventListener('hashchange', () => {
  const beforeId = state.selectedId;
  const beforeView = state.view;
  applyHashSelection();
  if (state.selectedId !== beforeId || state.view !== beforeView) {
    saveState();
    updateViewUI();
    renderList();
    renderCurrent();
  }
});

// Изменения из другой вкладки: забираем данные, но не трогаем локальный интерфейс.
window.addEventListener('storage', (event) => {
  if (event.key === EDITOR_QUEUE_KEY) {
    if (state.view === 'options') renderOptions();
    return;
  }
  if (event.key === EDITOR_TOKEN_KEY) {
    if (state.view === 'options') {
      optionsTokenLoaded = false;
      syncOptionsTokenState();
      renderOptions();
    }
    document.dispatchEvent(new CustomEvent('eon-editor-token-change'));
    return;
  }
  if (event.key !== STORAGE_KEY || !event.newValue || event.newValue === event.oldValue) return;
  const local = {
    selectedId: state.selectedId,
    filter: state.filter,
    view: state.view,
    query: state.query,
    summaryScope: state.summaryScope,
    summaryHideDone: state.summaryHideDone,
    sumQuery: state.sumQuery,
    invQuery: state.invQuery,
    invHideEnough: state.invHideEnough,
    invActivity: state.invActivity,
    invRarity: state.invRarity,
    invLocation: state.invLocation,
    catalogQuery: state.catalogQuery,
    catalogRarity: state.catalogRarity,
    catalogTags: state.catalogTags,
    mapQuery: state.mapQuery
  };
  const next = loadState();
  Object.assign(state, next, local);
  clearHistory();
  ensureSelection();
  updateViewUI();
  updateBackupUI();
  updateInstallButton();
  renderList();
  renderCurrent();
  syncHash();
  toast('Чек-лист обновлён в другой вкладке');
});

/* ---------- Старт ---------- */
EonTheme.bindToggle($('#themeBtn'));
applyHashSelection();
if (state.view !== 'options') lastMainView = state.view;
ensureSelection();
if (searchInput) searchInput.value = state.query || '';
if (CK.syncChestTextWithInventory) CK.syncChestTextWithInventory();
saveState();
updateViewUI();
updateBackupUI();
updateInstallButton();
renderList();
renderCurrent();
syncHash();
updateUndoButtons();
importShareFromUrl();
})();
