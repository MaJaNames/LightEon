/* Справочник предметов: загрузка data/items/*.json, поиск, фильтры, карточки и описания. */
(function () {
  'use strict';

  const { $, $$, esc } = window.EonUtil;
  const escRe = window.EonUtil.escRe || ((value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

  const FILES = [
    { file: 'Wood.json', code: 'Д', name: 'Дерево', color: '#5f9367' },
    { file: 'Bronze.json', code: 'Б', name: 'Бронза', color: '#b07a45' },
    { file: 'Silver.json', code: 'С', name: 'Серебро', color: '#808b99' },
    { file: 'Gold.json', code: 'З', name: 'Золото', color: '#c0912f' },
    { file: 'Sky.json', code: 'Н', name: 'Небо', color: '#4a8fae' }
  ];
  const RARITY_ORDER = FILES.map((meta) => meta.code);
  const RARITY_META = Object.fromEntries(FILES.map((meta) => [meta.code, meta]));
  const KIND_LABEL = { equipment: 'Экипировка', consumable: 'Расходник' };
  const KIND_ORDER = { equipment: 0, consumable: 1 };
  const CATEGORY_ORDER = [
    'Оружие', 'Аксессуары', 'Одежда', 'Лёгкая Броня', 'Средняя Броня', 'Тяжелая Броня',
    'Шлемы', 'Щиты', 'Обувь', 'Снаряды', 'Хранилище', 'Существо', 'Зелья', 'Еда'
  ];
  const ELEMENT_ORDER = ['Огонь', 'Вода', 'Лёд', 'Молния', 'Яд', 'Некротика', 'Псионика', 'Эфир', 'Без стихии'];
  const DAMAGE_TYPES = { piercing: 'Пронзающий', crushing: 'Крушащий', slashing: 'Рубящий' };
  const PAGE_SIZE = 60;

  const state = {
    items: [],
    byId: new Map(),
    loading: true,
    error: '',
    query: '',
    kind: 'all',
    rarities: [],
    category: '',
    element: '',
    sort: 'default',
    limit: PAGE_SIZE,
    openId: null
  };

  const els = {
    search: $('#itemsSearch'),
    grid: $('#itemsGrid'),
    more: $('#itemsMore'),
    count: $('#itemsCount'),
    active: $('#activeFilters'),
    rarityChips: $('#rarityChips'),
    category: $('#categoryFilter'),
    element: $('#elementFilter'),
    sort: $('#sortSelect'),
    reset: $('#resetFilters'),
    total: $('#totalCountLabel'),
    kindGroup: $('.kind-group'),
    kindDocs: {
      all: $('#kindAllCount'),
      equipment: $('#kindEquipmentCount'),
      consumable: $('#kindConsumableCount')
    },
    modal: $('#itemModal'),
    toast: $('#toast')
  };

  let toastTimer = 0;

  /* ---------- Текст и разбор описаний ---------- */

  function norm(value) {
    return String(value == null ? '' : value)
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stripPrefix(value) {
    return String(value == null ? '' : value)
      .replace(/^\s*\[[^\]]+\]\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanMarkdown(value) {
    return String(value == null ? '' : value)
      .replace(/```+/g, '')
      .replace(/\*\*/g, '')
      .replace(/`+/g, '')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }

  function isDash(value) {
    const text = String(value == null ? '' : value).trim();
    return !text || text === '—' || text === '–' || text === '-';
  }

  function fmtNum(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '0';
    return number.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  }

  function plural(count, one, few, many) {
    const mod10 = Math.abs(count) % 10;
    const mod100 = Math.abs(count) % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
    return many;
  }

  function parseDesc(raw) {
    const out = {
      params: '', damage: '', element: '', range: '', effects: '', description: '', extras: []
    };
    const fieldMap = {
      'Параметры': 'params',
      'Тип урона': 'damage',
      'Стихия': 'element',
      'Дальность': 'range',
      'Эффекты': 'effects',
      'Описание': 'description'
    };
    const text = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n');
    let current = '';

    function append(key, value) {
      if (!value) return;
      if (!out[key]) out[key] = value;
      else if (!out[key].includes(value)) out[key] = `${out[key]} ${value}`;
    }

    text.split('\n').forEach((rawLine) => {
      const line = rawLine.trim();
      if (!line) return;

      let label = '';
      let rest = '';
      let matched = false;
      let m = line.match(/^\*\*([^*]+?)\*\*\s*(.*)$/);
      if (m) {
        matched = true;
        label = m[1];
        rest = m[2];
      } else {
        m = line.match(/^\*\*([^*:\n]+):\*?\s*(.*)$/);
        if (m) {
          matched = true;
          label = m[1];
          rest = m[2];
        }
      }

      if (!matched) {
        const value = cleanMarkdown(line);
        if (!value) return;
        if (current) append(current, value);
        else out.extras.push(value);
        return;
      }

      label = label.replace(/\*+$/g, '').trim();
      const colon = label.indexOf(':');
      if (colon >= 0) {
        const before = label.slice(0, colon).trim();
        const after = label.slice(colon + 1).trim();
        label = before;
        rest = cleanMarkdown([after, rest].filter(Boolean).join(' '));
      } else {
        rest = cleanMarkdown(rest);
      }

      const key = fieldMap[label];
      if (key) {
        if (rest) append(key, rest);
        current = key;
      } else {
        const note = cleanMarkdown(rest ? `${label}: ${rest}` : label);
        if (note) out.extras.push(note);
        current = '';
      }
    });

    ['params', 'damage', 'element', 'range', 'effects', 'description'].forEach((key) => {
      out[key] = out[key].trim();
    });
    return out;
  }

  function parseParamChips(parsed) {
    return String(parsed.params || '')
      .split(';')
      .map((part) => part.replace(/\s+/g, ' ').trim().replace(/[;.,]+$/g, '').trim())
      .filter((part) => part && !isDash(part));
  }

  function fallbackStats(raw) {
    const labels = {
      hp: 'ОЗ', atk: 'АТК', hit: 'ШП', crit: 'КШ', critd: 'КУ', defp: 'Базовая защита',
      block: 'Блокирование', dodge: 'Базовое уклонение', dodgea: 'Уклонение',
      stealth: 'Скрытность', attention: 'Внимательность', init: 'Инициатива',
      distance: 'ОП', targets: 'КЦ', hits: 'АВХ', mz: 'МЗ', ms: 'МС'
    };
    const stats = [];
    const source = raw.params && typeof raw.params === 'object' ? raw.params : raw;
    if (raw.kind === 'equipment' && raw.dice && raw.dice !== '-') {
      let attack = `АТК ${raw.dice}`;
      if (Number(raw.atk) > 0) attack += ` + ${fmtNum(raw.atk)}`;
      stats.push(attack);
    }
    Object.keys(labels).forEach((key) => {
      if (key === 'atk' && raw.kind === 'equipment' && raw.dice && raw.dice !== '-') return;
      const value = Number(source[key]);
      if (value) stats.push(`${labels[key]} ${fmtNum(value)}`);
    });
    return stats;
  }

  function structuredEffectsText(raw) {
    if (!Array.isArray(raw.effects) || !raw.effects.length) return '';
    return raw.effects.map((effect) => {
      const parts = [];
      if (Number(effect.value)) parts.push(`значение ${fmtNum(effect.value)}`);
      if (Number(effect.dur)) parts.push(`длительность ${fmtNum(effect.dur)}`);
      if (Number(effect.prob)) parts.push(`шанс ${fmtNum(effect.prob)}%`);
      if (Number(effect.count)) parts.push(`повторов ${fmtNum(effect.count)}`);
      const mode = effect.mode === 'D' ? 'накладывает' : effect.mode === 'R' ? 'снимает' : '';
      const name = String(effect.name || 'Эффект').trim();
      return `${mode ? `${mode} ` : ''}${name}${parts.length ? ` (${parts.join(', ')})` : ''}`;
    }).join('; ');
  }

  function makeExcerpt(text, maxLength) {
    const clean = cleanMarkdown(text).replace(/\s+/g, ' ');
    if (!clean) return 'Описание не указано.';
    if (clean.length <= maxLength) return clean;
    const cut = clean.slice(0, maxLength);
    const lastSpace = cut.lastIndexOf(' ');
    const base = (lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut)
      .replace(/[.,;:!?—–-]+$/g, '');
    return `${base}…`;
  }

  function prepareItem(raw, meta) {
    const id = Number(raw && raw.id) || 0;
    const name = String(raw && raw.name || 'Без названия').trim();
    const cleanName = stripPrefix(name) || name;
    const kind = raw && raw.kind === 'consumable' ? 'consumable' : 'equipment';
    const parsed = parseDesc(raw && raw.desc);
    const category = String(raw && raw.category || '').trim() || (kind === 'consumable' ? 'Расходники' : 'Экипировка');
    const typeName = stripPrefix(raw && raw.type || '');
    const weapon = isDash(stripPrefix(raw && raw.weapon || '')) ? '' : stripPrefix(raw && raw.weapon || '');
    const armor = isDash(stripPrefix(raw && raw.armor || '')) ? '' : stripPrefix(raw && raw.armor || '');

    let element = cleanMarkdown(raw && raw.element || '');
    if (isDash(element)) element = isDash(parsed.element) ? '' : parsed.element;
    let damage = isDash(parsed.damage) ? '' : parsed.damage;
    if (!damage) damage = DAMAGE_TYPES[raw && raw.damageType] || '';

    const stats = parseParamChips(parsed);
    if (!stats.length) stats.push(...fallbackStats(raw));

    const facts = [];
    if (damage) facts.push(['Тип урона', damage]);
    if (element && element !== 'Без стихии') facts.push(['Стихия', element]);
    if (parsed.range && !isDash(parsed.range) && !/^ОП\s*0$/i.test(parsed.range)) {
      facts.push(['Дальность', parsed.range]);
    }
    if (kind === 'equipment') {
      if (weapon) facts.push(['Тип оружия', weapon]);
      if (armor) facts.push(['Тип брони', armor]);
    }
    if (kind === 'consumable') {
      const rounds = Number(raw && raw.rounds) || 0;
      if (rounds > 0) {
        facts.push(['Длительность', `${fmtNum(rounds)} ${plural(rounds, 'раунд', 'раунда', 'раундов')}`]);
      }
    }

    const recipes = (Array.isArray(raw && raw.recipes) ? raw.recipes : []).map((recipe) => ({
      efir: Number(recipe && recipe.efir) || 0,
      components: (Array.isArray(recipe && recipe.components) ? recipe.components : []).map((component) => ({
        name: stripPrefix(component && component.name) || 'Ресурс',
        rawName: String(component && component.name || ''),
        qty: Number(component && component.qty) || 0
      }))
    }));

    const notes = [];
    const seenNotes = new Set();
    function addNote(value) {
      const note = cleanMarkdown(value);
      if (isDash(note) || seenNotes.has(note)) return;
      seenNotes.add(note);
      notes.push(note);
    }
    parsed.extras.forEach(addNote);
    (Array.isArray(raw && raw.extras) ? raw.extras : []).forEach(addNote);
    (Array.isArray(raw && raw.notes) ? raw.notes : []).forEach(addNote);

    const effectsText = (!isDash(parsed.effects) ? parsed.effects : '') || structuredEffectsText(raw);
    const item = {
      id, raw, name, cleanName, kind,
      kindLabel: KIND_LABEL[kind],
      category, typeName, weapon, armor, element, damage,
      rarityCode: meta.code,
      rarityName: String(raw && raw.rank || meta.name),
      rarityColor: meta.color,
      parsed, stats, facts, recipes, notes, effectsText
    };
    item.metaLine = category + (weapon ? ` · ${weapon}` : '');
    item.excerpt = makeExcerpt(
      parsed.description || parsed.effects || parsed.params || notes.join(' '),
      175
    );

    const searchParts = [
      name, cleanName, String(id), category, typeName, weapon, armor,
      meta.name, item.rarityName, element, damage,
      parsed.description, parsed.params, parsed.effects, parsed.extras.join(' '),
      raw && raw.damageType, notes.join(' '),
      recipes.map((recipe) => recipe.components.map((component) => `${component.name} ${component.rawName}`).join(' ')).join(' ')
    ];
    item.searchText = norm(searchParts.filter(Boolean).join(' '));
    return item;
  }

  function highlight(text, query) {
    const source = String(text == null ? '' : text);
    const tokens = String(query || '').trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return esc(source);
    const pattern = tokens
      .map((token) => escRe(token).replace(/[еёЕЁ]/g, (ch) => (/[еЕ]/.test(ch) ? '[еёЕЁ]' : '[еЕёЁ]')))
      .join('|');
    let re;
    try {
      re = new RegExp(`(${pattern})`, 'gi');
    } catch (err) {
      return esc(source);
    }
    let out = '';
    let last = 0;
    let match;
    while ((match = re.exec(source)) !== null) {
      if (!match[0]) {
        re.lastIndex += 1;
        continue;
      }
      out += esc(source.slice(last, match.index)) + `<mark>${esc(match[0])}</mark>`;
      last = match.index + match[0].length;
    }
    return out + esc(source.slice(last));
  }

  /* ---------- Фильтры и сортировка ---------- */

  function compareItems(a, b) {
    if (state.sort === 'name') {
      return a.cleanName.localeCompare(b.cleanName, 'ru') || a.id - b.id;
    }
    if (state.sort === 'kind') {
      return (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) ||
        (RARITY_ORDER.indexOf(a.rarityCode) - RARITY_ORDER.indexOf(b.rarityCode)) ||
        (a.id - b.id);
    }
    return (RARITY_ORDER.indexOf(a.rarityCode) - RARITY_ORDER.indexOf(b.rarityCode)) || (a.id - b.id);
  }

  function filteredItems() {
    const tokens = norm(state.query).split(' ').filter(Boolean);
    return state.items.filter((item) => {
      if (state.kind !== 'all' && item.kind !== state.kind) return false;
      if (state.rarities.length && !state.rarities.includes(item.rarityCode)) return false;
      if (state.category && item.category !== state.category) return false;
      if (state.element && item.element !== state.element) return false;
      if (tokens.length && !tokens.every((token) => item.searchText.includes(token))) return false;
      return true;
    }).sort(compareItems);
  }

  function buildFilterOptions() {
    const rarityCounts = new Map();
    const categoryCounts = new Map();
    const elementCounts = new Map();
    const kindCounts = { all: state.items.length, equipment: 0, consumable: 0 };

    state.items.forEach((item) => {
      rarityCounts.set(item.rarityCode, (rarityCounts.get(item.rarityCode) || 0) + 1);
      categoryCounts.set(item.category, (categoryCounts.get(item.category) || 0) + 1);
      if (item.element) elementCounts.set(item.element, (elementCounts.get(item.element) || 0) + 1);
      if (kindCounts[item.kind] != null) kindCounts[item.kind] += 1;
    });

    if (els.rarityChips) {
      els.rarityChips.innerHTML = RARITY_ORDER.map((code) => {
        const meta = RARITY_META[code];
        const count = rarityCounts.get(code) || 0;
        return `<button class="rarity-chip" type="button" data-rarity="${esc(code)}" aria-pressed="false" style="--rarity-color:${meta.color}" title="Редкость: ${esc(meta.name)}">` +
          `<span class="rarity-dot" aria-hidden="true"></span>${esc(meta.name)} <span>${fmtNum(count)}</span></button>`;
      }).join('');
    }

    if (els.category) {
      const cats = CATEGORY_ORDER.filter((cat) => categoryCounts.has(cat))
        .concat(Array.from(categoryCounts.keys())
          .filter((cat) => !CATEGORY_ORDER.includes(cat))
          .sort((a, b) => a.localeCompare(b, 'ru')));
      els.category.innerHTML = '<option value="">Все категории</option>' +
        cats.map((cat) => `<option value="${esc(cat)}">${esc(cat)} (${fmtNum(categoryCounts.get(cat) || 0)})</option>`).join('');
    }

    if (els.element) {
      const elems = ELEMENT_ORDER.filter((element) => elementCounts.has(element))
        .concat(Array.from(elementCounts.keys())
          .filter((element) => !ELEMENT_ORDER.includes(element))
          .sort((a, b) => a.localeCompare(b, 'ru')));
      els.element.innerHTML = '<option value="">Любая стихия</option>' +
        elems.map((element) => `<option value="${esc(element)}">${esc(element)} (${fmtNum(elementCounts.get(element) || 0)})</option>`).join('');
    }

    if (els.kindDocs.all) els.kindDocs.all.textContent = fmtNum(kindCounts.all);
    if (els.kindDocs.equipment) els.kindDocs.equipment.textContent = fmtNum(kindCounts.equipment);
    if (els.kindDocs.consumable) els.kindDocs.consumable.textContent = fmtNum(kindCounts.consumable);
    if (els.total) els.total.textContent = fmtNum(state.items.length);
  }

  function applyControlState() {
    if (els.category) els.category.value = state.category;
    if (els.element) els.element.value = state.element;
    if (els.sort) els.sort.value = state.sort;

    $$('.chip-filter').forEach((btn) => {
      const active = btn.dataset.kind === state.kind;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    $$('.rarity-chip', els.rarityChips).forEach((btn) => {
      const active = state.rarities.includes(btn.dataset.rarity);
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const parts = [];
    if (state.query.trim()) parts.push(`поиск «${state.query.trim()}»`);
    if (state.kind !== 'all') parts.push(KIND_LABEL[state.kind]);
    state.rarities.forEach((code) => parts.push(RARITY_META[code] ? RARITY_META[code].name : code));
    if (state.category) parts.push(state.category);
    if (state.element) parts.push(state.element);
    if (els.active) els.active.textContent = parts.length ? `Активно: ${parts.join(' · ')}` : '';
    if (els.reset) els.reset.disabled = state.loading || !!state.error || !parts.length;
  }

  function setControlsDisabled(disabled) {
    [els.search, els.category, els.element, els.sort].forEach((el) => {
      if (el) el.disabled = disabled;
    });
    $$('.chip-filter').forEach((btn) => { btn.disabled = disabled; });
    $$('.rarity-chip', els.rarityChips).forEach((btn) => { btn.disabled = disabled; });
    if (disabled) {
      if (els.reset) els.reset.disabled = true;
    } else {
      applyControlState();
    }
  }

  function resetFilters() {
    state.query = '';
    state.kind = 'all';
    state.rarities = [];
    state.category = '';
    state.element = '';
    state.limit = PAGE_SIZE;
    if (els.search) els.search.value = '';
    applyControlState();
    renderResults();
    if (els.search) els.search.focus();
  }

  function refresh() {
    applyControlState();
    renderResults();
  }

  /* ---------- Отрисовка ---------- */

  function skeletonHTML() {
    return '<div class="skeleton-card" aria-hidden="true">' +
      '<div class="skeleton-line w40"></div><div class="skeleton-line w75"></div>' +
      '<div class="skeleton-line w90"></div><div class="skeleton-line"></div>' +
      '<div class="skeleton-line w60"></div></div>';
  }

  function renderLoading() {
    if (els.grid) els.grid.innerHTML = Array.from({ length: 9 }, skeletonHTML).join('');
    if (els.more) els.more.innerHTML = '';
    if (els.count) els.count.textContent = 'Загрузка предметов…';
    if (els.active) els.active.textContent = '';
  }

  function renderError() {
    if (els.grid) {
      els.grid.innerHTML = `<div class="items-state">` +
        `<h2>Не удалось загрузить предметы</h2>` +
        `<p>Файлы <code>data/items/*.json</code> не загрузились${state.error ? ` (${esc(state.error)})` : ''}. ` +
        `Откройте сайт через http-сервер или проверьте соединение и повторите попытку.</p>` +
        `<button class="btn primary" id="retryLoadBtn" type="button">Повторить</button></div>`;
    }
    if (els.more) els.more.innerHTML = '';
    if (els.count) els.count.textContent = 'Загрузка не удалась';
  }

  function itemCardHTML(item, query) {
    const stats = item.stats.slice(0, 3).map((stat) => `<span class="mini-stat">${esc(stat)}</span>`).join('');
    const more = item.stats.length > 3
      ? `<span class="mini-stat more">+${fmtNum(item.stats.length - 3)}</span>`
      : '';
    const aria = `${item.cleanName} — ${item.rarityName}, ${item.category}. Открыть описание`;
    return `<button class="item-card" type="button" data-open-item="${item.id}" style="--rarity-color:${esc(item.rarityColor)}" aria-label="${esc(aria)}">` +
      `<span class="item-card-top">` +
        `<span class="rarity-pill">${esc(item.rarityName)}</span>` +
        `<span class="kind-pill">${esc(item.kindLabel)}</span>` +
      `</span>` +
      `<span class="item-card-title">${highlight(item.cleanName, query)}</span>` +
      `<span class="item-card-meta">${esc(item.metaLine)}</span>` +
      `<span class="item-card-desc">${highlight(item.excerpt, query)}</span>` +
      (stats ? `<span class="item-card-stats">${stats}${more}</span>` : '') +
      `<span class="item-card-foot"><span class="item-card-id">№ ${esc(String(item.id))}</span>` +
      `<span class="item-card-open">Подробнее →</span></span>` +
    `</button>`;
  }

  function renderResults(options) {
    if (state.loading) {
      renderLoading();
      return;
    }
    if (state.error) {
      renderError();
      return;
    }
    const found = filteredItems();
    const visible = found.slice(0, state.limit);
    const query = state.query.trim();

    if (!found.length) {
      if (els.grid) {
        els.grid.innerHTML = `<div class="items-state">` +
          `<h2>Ничего не найдено</h2>` +
          `<p>Попробуйте изменить запрос или сбросить фильтры — в справочнике ${fmtNum(state.items.length)} предметов.</p>` +
          `<button class="btn ghost" type="button" data-reset-empty>Сбросить фильтры</button></div>`;
      }
    } else if (els.grid) {
      els.grid.innerHTML = visible.map((item) => itemCardHTML(item, query)).join('');
    }

    const remaining = found.length - visible.length;
    if (els.more) {
      els.more.innerHTML = remaining > 0
        ? `<button class="btn primary load-more-btn" id="loadMoreBtn" type="button">Показать ещё · осталось ${fmtNum(remaining)}</button>`
        : '';
    }
    if (els.count) {
      els.count.textContent = found.length === state.items.length
        ? `Показано ${fmtNum(visible.length)} из ${fmtNum(state.items.length)} предметов`
        : `Найдено ${fmtNum(found.length)} из ${fmtNum(state.items.length)}` +
          (remaining > 0 ? ` · показано ${fmtNum(visible.length)}` : '');
    }
    updateCardSelection();
    if (options && options.keepMoreFocus && els.more) {
      const button = $('#loadMoreBtn');
      if (button) button.focus();
    }
  }

  /* ---------- Модальное окно ---------- */

  function factRowHTML(label, value) {
    return `<div class="fact-row"><dt class="fact-label">${esc(label)}</dt><dd class="fact-value">${esc(value)}</dd></div>`;
  }

  function recipeHTML(recipe) {
    const rows = recipe.components.map((component) =>
      `<li class="recipe-row"><span class="recipe-name">${esc(component.name)}</span>` +
      `<span class="recipe-qty">×${esc(fmtNum(component.qty))}</span></li>`
    ).join('');
    return `<div class="recipe-block">` +
      `<div class="recipe-head">Рецепт${recipe.efir ? ` · эфир ${esc(fmtNum(recipe.efir))}` : ''}</div>` +
      `<ul class="recipe-list">${rows}</ul></div>`;
  }

  function buildModalHTML(item) {
    const statsHtml = item.stats.length
      ? `<div class="stat-chips">${item.stats.map((stat) => `<span class="stat-chip">${esc(stat)}</span>`).join('')}</div>`
      : '';
    const factsHtml = item.facts.length
      ? `<dl class="item-facts">${item.facts.map(([label, value]) => factRowHTML(label, value)).join('')}</dl>`
      : '';
    const characteristics = (statsHtml || factsHtml)
      ? `<section class="item-section"><h3 class="item-section-title">Характеристики</h3>${statsHtml}${factsHtml}</section>`
      : '';
    const description = item.parsed.description
      ? `<p class="item-desc">${esc(item.parsed.description)}</p>`
      : '';
    const effects = item.effectsText
      ? `<p class="item-effects-text">${esc(item.effectsText)}</p>`
      : '<p class="item-section-empty">Нет эффектов.</p>';
    const recipes = item.recipes.length
      ? item.recipes.map(recipeHTML).join('')
      : '<p class="item-section-empty">В справочнике рецепт не указан.</p>';
    const notes = item.notes.length
      ? `<section class="item-section"><h3 class="item-section-title">Дополнительно</h3>` +
        `<ul class="notes-list">${item.notes.map((note) => `<li>${esc(note)}</li>`).join('')}</ul></section>`
      : '';
    const sub = item.metaLine +
      (item.element && item.element !== 'Без стихии' ? ` · стихия: ${item.element}` : '');

    return `<div class="item-modal-card" role="document" style="--rarity-color:${esc(item.rarityColor)}">` +
      `<div class="item-modal-head">` +
        `<div class="item-modal-head-main">` +
          `<div class="item-modal-badges">` +
            `<span class="rarity-pill">${esc(item.rarityName)}</span>` +
            `<span class="kind-pill">${esc(item.kindLabel)}</span>` +
            `<span class="kind-pill">${esc(item.category)}</span>` +
            `<span class="kind-pill">№ ${esc(String(item.id))}</span>` +
          `</div>` +
          `<h2 class="item-modal-title">${esc(item.cleanName)}</h2>` +
          `<div class="item-modal-sub">${esc(sub)}</div>` +
        `</div>` +
        `<button class="icon-btn modal-close" type="button" data-close aria-label="Закрыть">✕</button>` +
      `</div>` +
      `<div class="item-modal-body">` +
        description +
        characteristics +
        `<section class="item-section"><h3 class="item-section-title">Эффекты</h3>${effects}</section>` +
        `<section class="item-section"><h3 class="item-section-title">Рецепт</h3>${recipes}</section>` +
        notes +
      `</div>` +
      `<div class="item-modal-foot">` +
        `<button class="btn ghost small" type="button" data-copy-link>Скопировать ссылку</button>` +
        `<span class="spacer"></span>` +
        `<button class="btn ghost small" type="button" data-close>Закрыть</button>` +
      `</div>` +
    `</div>`;
  }

  function parseHashId() {
    const match = /^#item-(\d+)$/.exec(location.hash || '');
    return match ? Number(match[1]) : null;
  }

  function setHash(id) {
    const hash = `#item-${id}`;
    if (location.hash === hash) return;
    try {
      history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
    } catch (err) {
      try { location.hash = `item-${id}`; } catch (e) { /* file:// может запретить */ }
    }
  }

  function clearHash() {
    if (!/^#item-\d+$/.test(location.hash || '')) return;
    try {
      history.replaceState(null, '', `${location.pathname}${location.search}`);
    } catch (err) {
      try { location.hash = ''; } catch (e) { /* ignore */ }
    }
  }

  function updateCardSelection() {
    if (!els.grid) return;
    $$('.item-card', els.grid).forEach((card) => {
      card.classList.toggle('is-open', Number(card.dataset.openItem) === state.openId);
    });
  }

  function openItem(item, options) {
    if (!item || !els.modal) return;
    const updateHash = !options || options.updateHash !== false;
    state.openId = item.id;
    els.modal.innerHTML = buildModalHTML(item);
    if (!els.modal.open) {
      if (typeof els.modal.showModal === 'function') els.modal.showModal();
      else els.modal.setAttribute('open', '');
    }
    const body = els.modal.querySelector('.item-modal-body');
    if (body) body.scrollTop = 0;
    updateCardSelection();
    if (updateHash) setHash(item.id);
  }

  function handleModalClosed() {
    const wasOpen = state.openId !== null;
    state.openId = null;
    if (els.modal) els.modal.innerHTML = '';
    updateCardSelection();
    if (wasOpen) clearHash();
  }

  function closeModal() {
    if (!els.modal) return;
    if (typeof els.modal.close === 'function' && els.modal.open) {
      els.modal.close();
    } else if (els.modal.hasAttribute('open')) {
      els.modal.removeAttribute('open');
    }
    // Очищаем состояние сразу: событие close у <dialog> приходит не во всех окружениях.
    handleModalClosed();
  }

  function applyHash(notifyMissing) {
    const id = parseHashId();
    if (id == null) {
      if (state.openId !== null) closeModal();
      return;
    }
    const item = state.byId.get(id);
    if (!item) {
      if (state.openId !== null) closeModal();
      else if (notifyMissing) showToast('Предмет с таким номером не найден');
      return;
    }
    if (state.openId === id && els.modal && els.modal.open) return;
    openItem(item, { updateHash: false });
  }

  function showToast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => els.toast.classList.remove('show'), 2400);
  }

  async function copyModalLink() {
    if (state.openId == null) return;
    const url = `${location.href.split('#')[0]}#item-${state.openId}`;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(url);
      } else {
        const area = document.createElement('textarea');
        area.value = url;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        if (!ok) throw new Error('copy failed');
      }
      showToast('Ссылка на предмет скопирована');
    } catch (err) {
      showToast('Не удалось скопировать ссылку');
    }
  }

  /* ---------- Загрузка данных ---------- */

  function loadFile(meta) {
    return fetch(`data/items/${meta.file}`)
      .then((response) => {
        if (!response.ok) throw new Error(`${meta.file}: HTTP ${response.status}`);
        return response.json();
      })
      .then((data) => {
        if (!data || !Array.isArray(data.items)) throw new Error(`${meta.file}: неверный формат`);
        return { meta, data };
      });
  }

  function loadItems() {
    state.loading = true;
    state.error = '';
    setControlsDisabled(true);
    renderLoading();

    Promise.all(FILES.map(loadFile))
      .then((results) => {
        const items = [];
        results.forEach(({ meta, data }) => {
          data.items.forEach((raw) => {
            if (raw && raw.id != null) items.push(prepareItem(raw, meta));
          });
        });
        items.sort((a, b) =>
          (RARITY_ORDER.indexOf(a.rarityCode) - RARITY_ORDER.indexOf(b.rarityCode)) || (a.id - b.id)
        );
        state.items = items;
        state.byId = new Map(items.map((item) => [item.id, item]));
        state.loading = false;
        state.error = '';
        buildFilterOptions();
        setControlsDisabled(false);
        renderResults();
        applyHash(true);
      })
      .catch((err) => {
        state.loading = false;
        state.error = err && err.message ? err.message : 'неизвестная ошибка';
        state.items = [];
        state.byId = new Map();
        setControlsDisabled(true);
        renderError();
      });
  }

  /* ---------- События ---------- */

  function bindEvents() {
    if (els.search) {
      els.search.addEventListener('input', () => {
        if (els.search.value === state.query) return;
        state.query = els.search.value;
        state.limit = PAGE_SIZE;
        refresh();
      });
    }

    if (els.kindGroup) {
      els.kindGroup.addEventListener('click', (event) => {
        const button = event.target.closest('[data-kind]');
        if (!button || button.disabled || state.loading || state.error) return;
        state.kind = button.dataset.kind;
        state.limit = PAGE_SIZE;
        refresh();
      });
    }

    if (els.rarityChips) {
      els.rarityChips.addEventListener('click', (event) => {
        const button = event.target.closest('[data-rarity]');
        if (!button || button.disabled || state.loading || state.error) return;
        const code = button.dataset.rarity;
        const index = state.rarities.indexOf(code);
        if (index >= 0) state.rarities.splice(index, 1);
        else state.rarities.push(code);
        state.limit = PAGE_SIZE;
        refresh();
      });
    }

    if (els.category) {
      els.category.addEventListener('change', () => {
        state.category = els.category.value;
        state.limit = PAGE_SIZE;
        refresh();
      });
    }

    if (els.element) {
      els.element.addEventListener('change', () => {
        state.element = els.element.value;
        state.limit = PAGE_SIZE;
        refresh();
      });
    }

    if (els.sort) {
      els.sort.addEventListener('change', () => {
        state.sort = els.sort.value;
        state.limit = PAGE_SIZE;
        refresh();
      });
    }

    if (els.reset) {
      els.reset.addEventListener('click', resetFilters);
    }

    if (els.grid) {
      els.grid.addEventListener('click', (event) => {
        const retry = event.target.closest('#retryLoadBtn');
        if (retry) {
          loadItems();
          return;
        }
        const reset = event.target.closest('[data-reset-empty]');
        if (reset) {
          resetFilters();
          return;
        }
        const card = event.target.closest('[data-open-item]');
        if (!card) return;
        const item = state.byId.get(Number(card.dataset.openItem));
        if (item) openItem(item);
      });
    }

    if (els.more) {
      els.more.addEventListener('click', (event) => {
        if (!event.target.closest('#loadMoreBtn')) return;
        state.limit += PAGE_SIZE;
        renderResults({ keepMoreFocus: true });
      });
    }

    if (els.modal) {
      els.modal.addEventListener('click', (event) => {
        if (event.target === els.modal) {
          closeModal();
          return;
        }
        if (event.target.closest('[data-close]')) {
          closeModal();
          return;
        }
        if (event.target.closest('[data-copy-link]')) {
          copyModalLink();
        }
      });
      els.modal.addEventListener('close', handleModalClosed);
      els.modal.addEventListener('cancel', handleModalClosed);
    }

    window.addEventListener('hashchange', () => {
      if (!state.loading && !state.error) applyHash();
    });

    document.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.altKey) return;
      const target = event.target;
      const editable = target && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' || target.isContentEditable
      );
      const isCtrlK = (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'k';
      const isSlash = event.key === '/' && !event.ctrlKey && !event.metaKey && !editable;
      if (!isCtrlK && !isSlash) return;
      if (els.modal && els.modal.open) return;
      event.preventDefault();
      if (els.search && !els.search.disabled) {
        els.search.focus();
        els.search.select();
      }
    });
  }

  function bindTheme() {
    const bind = () => {
      const button = document.getElementById('themeBtn');
      if (button && window.EonTheme && window.EonTheme.bindToggle) {
        window.EonTheme.bindToggle(button);
      }
    };
    if (document.getElementById('themeBtn')) bind();
    else document.addEventListener('DOMContentLoaded', bind, { once: true });
  }

  function init() {
    bindTheme();
    bindEvents();
    setControlsDisabled(true);
    loadItems();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
