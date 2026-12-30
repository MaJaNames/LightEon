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
  const SORT_VALUES = ['default', 'name', 'kind', 'id'];
  const VIEW_KEY = 'eon-items-view-v1';
  const PAGE_SIZE = 60;
  const STAT_PRIORITY = [
    'ОЗ', 'АТК', 'ШП', 'КШ', 'КУ', 'ЗС',
    'БАЗОВАЯ ЗАЩИТА', 'БЛОКИРОВАНИЕ', 'УКЛОНЕНИЕ', 'БАЗОВОЕ УКЛОНЕНИЕ',
    'СКРЫТНОСТЬ', 'ВНИМАТЕЛЬНОСТЬ', 'ИНИЦИАТИВА', 'МС', 'МЗ'
  ];
  const KEY_STATS = new Set(['ОЗ', 'АТК', 'ШП', 'КШ', 'КУ', 'ЗС']);

  /* Веса рейтинга по таблицам стоимости характеристик (без учёта редкости). */
  const RATING_WEIGHTS = {
    'оз': 5, 'мз': 5, 'мс': 20,
    'атк': 20, 'шп': 50, 'кш': 40, 'ку': 30,
    'блокирование': 20, 'базовая защита': 48,
    'уклонение': 26, 'базовое уклонение': 36,
    'скрытность': 2, 'внимательность': 2, 'инициатива': 2,
    'сложность попадания': 25,
    'зс': 26, 'голод': 5, 'часы': 2,
    'полет': 150,
    'переносимый вес': 3, 'число переносимых слотов': 1,
    'хранилище': 1, 'грузоподъемность': 3,
    'шанс сохранения зс': 4,
    'оп': 100,
    'дебафф шп': 25
  };
  /* «ДЕФ(А)» и «УКЛ(А)» — те же активные блокирование и уклонение. */
  const RATING_ALIASES = {
    'деф(а)': 'блокирование',
    'укл(а)': 'уклонение'
  };
  const RATING_IGNORED = new Set(['кц', 'авх', 'кд', 'прочность', 'расход прочности']);
  const RATING_DOT = new Set(['кровотечение', 'отравление', 'ожог', 'гниение']);
  const RATING_CONDITION_BASE = {
    'дурман': 350, 'страх': 250, 'обезоружен': 300, 'упал': 250,
    'слепота': 180, 'замедление': 200, 'заморожен': 400,
    'сложная местность': 150, 'ослаблен': 250
  };
  const RATING_CURE_FACTOR = {
    'проклятие': 1.3, 'заморожен': 1.2, 'дурман': 1.2, 'обезоружен': 1.1,
    'страх': 1.1, 'кровотечение': 1, 'отравление': 1, 'ожог': 1,
    'гниение': 1, 'ослаблен': 1, 'замедление': 1, 'слепота': 0.8,
    'сложная местность': 0.7
  };

  const state = {
    items: [],
    byId: new Map(),
    tagCounts: new Map(),
    loading: true,
    error: '',
    query: '',
    kind: 'all',
    rarities: [],
    tags: [],
    tagSearch: '',
    category: '',
    element: '',
    sort: 'default',
    recipeOnly: false,
    view: 'grid',
    limit: PAGE_SIZE,
    openId: null
  };

  const els = {
    search: $('#itemsSearch'),
    searchBox: $('#itemsSearchBox'),
    searchClear: $('#searchClear'),
    grid: $('#itemsGrid'),
    more: $('#itemsMore'),
    count: $('#itemsCount'),
    active: $('#activeFilters'),
    rarityChips: $('#rarityChips'),
    tagSearch: $('#tagSearch'),
    tagSearchClear: $('#tagSearchClear'),
    tagChips: $('#tagChips'),
    tagEmpty: $('#tagEmpty'),
    category: $('#categoryFilter'),
    element: $('#elementFilter'),
    sort: $('#sortSelect'),
    recipeOnly: $('#recipeOnlyFilter'),
    reset: $('#resetFilters'),
    total: $('#totalCountLabel'),
    kindGroup: $('.kind-group'),
    kindDocs: {
      all: $('#kindAllCount'),
      equipment: $('#kindEquipmentCount'),
      consumable: $('#kindConsumableCount')
    },
    viewToggle: $('#viewToggle'),
    sidebar: $('#sidebar'),
    scrim: $('#scrim'),
    sidebarClose: $('#sidebarClose'),
    sidebarShow: $('#sidebarShow'),
    sidebarCount: $('#sidebarCount'),
    filtersToggle: $('#filtersToggle'),
    filtersBadge: $('#filtersBadge'),
    headerSearch: $('#headerSearch'),
    menuBtn: $('#menuBtn'),
    toTopSidebar: $('#toTopSidebar'),
    modal: $('#itemModal'),
    toast: $('#toast')
  };

  let toastTimer = 0;
  let urlTimer = 0;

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

  function parseStatEntry(raw) {
    const text = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const match = text.match(/^(.+?)\s+([+\-−]?\d.*)$/);
    if (!match) {
      return { raw: text, label: text, value: '', note: true, key: false, priority: 1000 };
    }
    const label = match[1].trim();
    const value = match[2].trim().replace(/(\d)\s*\+\s*(\d)/g, '$1 + $2');
    const upper = label.toUpperCase();
    const priorityIndex = STAT_PRIORITY.indexOf(upper);
    return {
      raw: text,
      label,
      value,
      note: false,
      key: KEY_STATS.has(upper),
      priority: priorityIndex >= 0 ? priorityIndex : 500
    };
  }

  function compareStatEntries(a, b) {
    return a.priority - b.priority;
  }

  function statTileHTML(entry) {
    if (entry.note) return `<span class="stat-note">${esc(entry.label)}</span>`;
    return `<span class="stat-tile${entry.key ? ' is-key' : ''}">` +
      `<span class="stat-tile-label">${esc(entry.label)}</span>` +
      `<span class="stat-tile-value">${esc(entry.value)}</span></span>`;
  }

  function statsGridHTML(entries) {
    const list = (entries || []).filter(Boolean);
    if (!list.length) return '';
    return list.map(statTileHTML).join('');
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

  /* ---------- Рейтинг предметов ---------- */

  function ratingKey(value) {
    return String(value == null ? '' : value)
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function ratingEffectName(value) {
    return ratingKey(value).replace(/x/g, 'х');
  }

  function ratingNumber(value) {
    const text = String(value == null ? '' : value).replace(/−/g, '-').replace(',', '.');
    const match = text.match(/[+\-]?\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : 0;
  }

  function ratingAttackEV(value) {
    if (value == null || value === '') return 0;
    const compact = String(value).replace(/−/g, '-').replace(/\s+/g, '').toLowerCase();
    const match = compact.match(/(\d+)d(\d+)([+\-]\d+)?/);
    if (!match) return ratingNumber(value);
    const count = Number(match[1]);
    const sides = Number(match[2]);
    const flat = match[3] ? Number(match[3]) : 0;
    return count * (sides + 1) / 2 + flat;
  }

  function ratingEffectScore(effect) {
    if (!effect) return 0;
    const name = ratingEffectName(effect.name);
    const mode = effect.mode || 'D';
    const value = Number(effect.value) || 0;
    const dur = Number(effect.dur) || 0;
    const prob = Number(effect.prob) || 0;
    const count = Math.max(1, Number(effect.count) || 1);
    if (mode === 'R') {
      return 500 * (RATING_CURE_FACTOR[name] || 1) * (prob / 100);
    }
    const turns = Math.max(1, dur);
    if (RATING_DOT.has(name)) {
      return (value * turns * 20 + 80 * turns) * (prob / 100) * count;
    }
    if (name === 'проклятие') {
      return (300 + value * 6) * turns * (prob / 100) * count;
    }
    const base = RATING_CONDITION_BASE[name] || 220;
    return base * turns * (prob / 100) * count;
  }

  /* Шанс крита по правилу «КШ + d100 ≥ 95», с которым срабатывают эффекты снаряжения. */
  function ratingCritChance(item) {
    const crit = Number(item.raw && item.raw.crit) || 0;
    return Math.max(0.06, Math.min(1, (6 + crit) / 100));
  }

  function computePower(item) {
    const entries = item.statEntries || [];
    const labels = new Set();
    let score = 0;
    let buffScore = 0;
    let attackEV = 0;

    entries.forEach((entry) => {
      if (!entry || entry.note) return;
      const rawKey = ratingKey(entry.label);
      const key = RATING_ALIASES[rawKey] || rawKey;
      labels.add(key);
      if (RATING_IGNORED.has(key)) return;
      const weight = RATING_WEIGHTS[key];
      if (!weight) return;
      let contribution = 0;
      if (key === 'атк') {
        attackEV = ratingAttackEV(entry.value);
        contribution = attackEV * weight;
      } else if (key === 'дебафф шп' || key === 'переносимый вес') {
        contribution = Math.abs(ratingNumber(entry.value)) * weight;
      } else {
        contribution = ratingNumber(entry.value) * weight;
      }
      score += contribution;
      if (item.category === 'Зелья' && key !== 'оз') buffScore += contribution;
    });

    const needStorageExtras = !labels.has('число переносимых слотов');
    const needWeightExtras = !labels.has('переносимый вес');
    if (needStorageExtras || needWeightExtras) {
      let storageTaken = false;
      let weightTaken = false;
      (item.notes || []).forEach((note) => {
        const text = ratingKey(note);
        if (needStorageExtras && !storageTaken) {
          const match = text.match(/^хранилище:\s*([+\-]?\d+(?:\.\d+)?)/);
          if (match) {
            score += Math.abs(Number(match[1])) * RATING_WEIGHTS['хранилище'];
            storageTaken = true;
          }
        }
        if (needWeightExtras && !weightTaken) {
          const match = text.match(/^грузоподъемность:\s*([+\-]?\d+(?:\.\d+)?)/);
          if (match) {
            score += Math.abs(Number(match[1])) * RATING_WEIGHTS['грузоподъемность'];
            weightTaken = true;
          }
        }
      });
    }

    const effects = item.raw && Array.isArray(item.raw.effects) ? item.raw.effects : [];
    let effectsScore = 0;
    const critChance = ratingCritChance(item);
    effects.forEach((effect) => {
      const effectScore = ratingEffectScore(effect);
      effectsScore += (effect.mode || 'D') === 'D' && item.kind === 'equipment'
        ? effectScore * critChance
        : effectScore;
    });
    score += effectsScore;

    if (item.category === 'Оружие' && (attackEV > 0 || effectsScore > 0)) {
      const rangeMatch = String(item.parsed && item.parsed.range || '').match(/ОП\s*(\d+)/i);
      if (rangeMatch) {
        const range = Number(rangeMatch[1]);
        if (range > 1) score += (range - 1) * 30;
      }
    }

    if (item.category === 'Зелья') {
      const rounds = Number(item.raw && item.raw.rounds) || 0;
      if (rounds > 1) score += buffScore * (rounds - 1);
    }

    return score;
  }

  function assignPercentileRating(list, key) {
    const total = list.length;
    if (!total) return;
    if (total === 1) {
      list[0].rating[key] = 0;
      return;
    }
    const scores = list.map((item) => item.power).sort((a, b) => a - b);
    list.forEach((item) => {
      const target = item.power - 1e-9;
      let low = 0;
      let high = scores.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (scores[mid] < target) low = mid + 1;
        else high = mid;
      }
      item.rating[key] = Math.round(100 * low / (scores.length - 1));
    });
  }

  function applyRatings(items) {
    items.forEach((item) => {
      item.power = computePower(item);
      item.rating = { category: 0, tag: 0, tagTotal: 0 };
    });
    const byCategory = new Map();
    const byTag = new Map();
    items.forEach((item) => {
      if (!byCategory.has(item.category)) byCategory.set(item.category, []);
      byCategory.get(item.category).push(item);
      const tag = item.tag || '';
      if (!byTag.has(tag)) byTag.set(tag, []);
      byTag.get(tag).push(item);
    });
    byCategory.forEach((list) => assignPercentileRating(list, 'category'));
    byTag.forEach((list) => {
      list.forEach((item) => { item.rating.tagTotal = list.length; });
      assignPercentileRating(list, 'tag');
    });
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
    const tagPrefix = name.match(/^\s*((?:\[[^\]]+\]\s*)+)/);
    const tags = tagPrefix
      ? (tagPrefix[1].match(/\[[^\]]+\]/g) || [])
        .map((part) => part.slice(1, -1).trim())
        .filter((tag, index, list) => tag && list.indexOf(tag) === index)
      : [];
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
    const statEntries = stats
      .map(parseStatEntry)
      .filter(Boolean)
      .sort(compareStatEntries);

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
      id, raw, name, cleanName, tags, tag: tags[0] || '', kind,
      kindLabel: KIND_LABEL[kind],
      category, typeName, weapon, armor, element, damage,
      rarityCode: meta.code,
      rarityName: String(raw && raw.rank || meta.name),
      rarityColor: meta.color,
      parsed, stats, statEntries, facts, recipes, notes, effectsText
    };
    const metaBits = [category];
    if (weapon) metaBits.push(weapon);
    if (element && element !== 'Без стихии') metaBits.push(element);
    item.metaLine = metaBits.join(' · ');
    item.excerpt = makeExcerpt(
      parsed.description || parsed.effects || parsed.params || notes.join(' '),
      175
    );

    const searchParts = [
      name, cleanName, String(id), category, typeName, weapon, armor,
      tags.map((tag) => `[${tag}] ${tag}`).join(' '),
      stats.join(' '),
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
    if (state.sort === 'id') return a.id - b.id;
    return (RARITY_ORDER.indexOf(a.rarityCode) - RARITY_ORDER.indexOf(b.rarityCode)) || (a.id - b.id);
  }

  function itemElement(item) {
    return item.element || 'Без стихии';
  }

  function filteredItems() {
    const tokens = norm(state.query).split(' ').filter(Boolean);
    return state.items.filter((item) => {
      if (state.kind !== 'all' && item.kind !== state.kind) return false;
      if (state.rarities.length && !state.rarities.includes(item.rarityCode)) return false;
      if (state.tags.length && !state.tags.some((tag) => item.tags.includes(tag))) return false;
      if (state.category && item.category !== state.category) return false;
      if (state.element && itemElement(item) !== state.element) return false;
      if (state.recipeOnly && !item.recipes.length) return false;
      if (tokens.length && !tokens.every((token) => item.searchText.includes(token))) return false;
      return true;
    }).sort(compareItems);
  }

  function tagQueryNorm(value) {
    return norm(value).replace(/[\[\]#]/g, '').trim();
  }

  function tagCountsForCategory() {
    if (!state.category) return state.tagCounts;
    const counts = new Map();
    state.items.forEach((item) => {
      if (item.category !== state.category) return;
      item.tags.forEach((tag) => counts.set(tag, (counts.get(tag) || 0) + 1));
    });
    return counts;
  }

  function pruneTagsForCategory() {
    if (!state.category) return false;
    const counts = tagCountsForCategory();
    const before = state.tags.length;
    state.tags = state.tags.filter((tag) => counts.has(tag));
    return state.tags.length !== before;
  }

  function renderTagChips() {
    if (!els.tagChips) return;
    const counts = tagCountsForCategory();
    const query = tagQueryNorm(state.tagSearch);
    const tags = Array.from(counts.keys())
      .filter((tag) => !query || norm(tag).includes(query))
      .sort((a, b) => (counts.get(b) - counts.get(a)) || a.localeCompare(b, 'ru'));
    els.tagChips.innerHTML = tags.map((tag) => {
      const active = state.tags.includes(tag);
      const count = counts.get(tag) || 0;
      return `<button class="tag-chip${active ? ' is-active' : ''}" type="button" data-tag="${esc(tag)}" ` +
        `aria-pressed="${active ? 'true' : 'false'}" title="Тег [${esc(tag)}]">` +
        `[${esc(tag)}] <span>${fmtNum(count)}</span></button>`;
    }).join('');
    if (els.tagEmpty) els.tagEmpty.hidden = tags.length > 0;
  }

  function syncTagSearchClear() {
    const hasValue = !!(els.tagSearch && els.tagSearch.value);
    if (els.tagSearchClear) els.tagSearchClear.hidden = !hasValue;
  }

  function buildFilterOptions() {
    const rarityCounts = new Map();
    const categoryCounts = new Map();
    const elementCounts = new Map();
    const tagCounts = new Map();
    const kindCounts = { all: state.items.length, equipment: 0, consumable: 0 };

    state.items.forEach((item) => {
      rarityCounts.set(item.rarityCode, (rarityCounts.get(item.rarityCode) || 0) + 1);
      categoryCounts.set(item.category, (categoryCounts.get(item.category) || 0) + 1);
      item.tags.forEach((tag) => tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1));
      const el = itemElement(item);
      if (el) elementCounts.set(el, (elementCounts.get(el) || 0) + 1);
      if (kindCounts[item.kind] != null) kindCounts[item.kind] += 1;
    });

    state.tagCounts = tagCounts;
    if (state.tags.length) {
      const tagLookup = new Map(Array.from(tagCounts.keys()).map((tag) => [tag.toLowerCase(), tag]));
      const seenTags = new Set();
      state.tags = state.tags
        .map((tag) => tagLookup.get(String(tag).toLowerCase()) || null)
        .filter((tag) => tag && !seenTags.has(tag) && seenTags.add(tag));
    }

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

  function activeFilterEntries() {
    const entries = [];
    if (state.query.trim()) entries.push({ key: 'query', value: '', label: `поиск: «${state.query.trim()}»` });
    if (state.kind !== 'all') entries.push({ key: 'kind', value: state.kind, label: KIND_LABEL[state.kind] || state.kind });
    state.rarities.forEach((code) => {
      entries.push({ key: 'rarity', value: code, label: RARITY_META[code] ? RARITY_META[code].name : code });
    });
    state.tags.forEach((tag) => {
      entries.push({ key: 'tag', value: tag, label: `[${tag}]` });
    });
    if (state.category) entries.push({ key: 'category', value: state.category, label: state.category });
    if (state.element) entries.push({ key: 'element', value: state.element, label: state.element });
    if (state.recipeOnly) entries.push({ key: 'recipeOnly', value: '', label: 'только с рецептом' });
    return entries;
  }

  function renderActiveFilters() {
    const entries = activeFilterEntries();
    if (els.active) {
      els.active.innerHTML = entries.map((entry) =>
        `<button class="active-filter-chip" type="button" data-remove-filter="${esc(entry.key)}" data-filter-value="${esc(entry.value)}" aria-label="Убрать фильтр: ${esc(entry.label)}">` +
        `${esc(entry.label)} <span aria-hidden="true">✕</span></button>`
      ).join('');
    }
    if (els.filtersBadge) {
      els.filtersBadge.hidden = !entries.length;
      els.filtersBadge.textContent = String(entries.length);
    }
    if (els.reset) els.reset.disabled = state.loading || !!state.error || !entries.length;
  }

  function applyControlState() {
    if (els.category) els.category.value = state.category;
    if (els.element) els.element.value = state.element;
    if (els.sort) els.sort.value = state.sort;
    if (els.recipeOnly) els.recipeOnly.checked = state.recipeOnly;
    if (els.tagSearch && els.tagSearch.value !== state.tagSearch) els.tagSearch.value = state.tagSearch;
    syncTagSearchClear();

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
    renderTagChips();
    renderActiveFilters();
  }

  function setControlsDisabled(disabled) {
    [els.search, els.tagSearch, els.category, els.element, els.sort, els.recipeOnly].forEach((el) => {
      if (el) el.disabled = disabled;
    });
    if (els.searchClear) els.searchClear.disabled = disabled;
    if (els.tagSearchClear) els.tagSearchClear.disabled = disabled;
    $$('.chip-filter').forEach((btn) => { btn.disabled = disabled; });
    $$('.rarity-chip', els.rarityChips).forEach((btn) => { btn.disabled = disabled; });
    $$('.tag-chip', els.tagChips).forEach((btn) => { btn.disabled = disabled; });
    if (disabled) {
      if (els.reset) els.reset.disabled = true;
    } else {
      applyControlState();
    }
  }

  function resetFilters(options) {
    const keepFocus = !options || options.keepFocus !== false;
    state.query = '';
    state.kind = 'all';
    state.rarities = [];
    state.tags = [];
    state.tagSearch = '';
    state.category = '';
    state.element = '';
    state.recipeOnly = false;
    state.limit = PAGE_SIZE;
    if (els.search) els.search.value = '';
    if (els.tagSearch) els.tagSearch.value = '';
    syncSearchClear();
    syncTagSearchClear();
    applyControlState();
    renderResults();
    writeUrlState();
    if (keepFocus && els.search) els.search.focus();
  }

  function removeFilter(key, value) {
    if (key === 'query') {
      state.query = '';
      if (els.search) els.search.value = '';
      syncSearchClear();
    } else if (key === 'kind') {
      state.kind = 'all';
    } else if (key === 'rarity') {
      state.rarities = state.rarities.filter((code) => code !== value);
    } else if (key === 'tag') {
      state.tags = state.tags.filter((tag) => tag !== value);
    } else if (key === 'category') {
      state.category = '';
    } else if (key === 'element') {
      state.element = '';
    } else if (key === 'recipeOnly') {
      state.recipeOnly = false;
    } else {
      return;
    }
    state.limit = PAGE_SIZE;
    refresh();
  }

  function syncSearchClear() {
    const hasValue = !!(els.search && els.search.value);
    if (els.searchBox) els.searchBox.classList.toggle('has-value', hasValue);
    if (els.searchClear) els.searchClear.hidden = !hasValue;
  }

  function refresh() {
    applyControlState();
    renderResults();
    writeUrlState();
  }

  /* ---------- Вид отображения ---------- */

  function readSavedView() {
    try {
      return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid';
    } catch (err) {
      return 'grid';
    }
  }

  function saveView() {
    try {
      localStorage.setItem(VIEW_KEY, state.view);
    } catch (err) { /* хранилище может быть недоступно */ }
  }

  function applyViewState() {
    if (els.grid) els.grid.classList.toggle('is-list', state.view === 'list');
    if (els.viewToggle) {
      $$('[data-view]', els.viewToggle).forEach((btn) => {
        const active = btn.dataset.view === state.view;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }
  }

  /* ---------- Состояние в адресной строке ---------- */

  function readUrlState() {
    let params;
    try { params = new URLSearchParams(location.search); } catch (err) { return; }
    const q = params.get('q');
    if (q) state.query = q;
    const kind = params.get('kind');
    if (kind === 'equipment' || kind === 'consumable') state.kind = kind;
    const rarity = params.get('rarity');
    if (rarity) {
      const seen = new Set();
      state.rarities = rarity.split(',').filter((code) => RARITY_META[code] && !seen.has(code) && seen.add(code));
    }
    const tag = params.get('tag');
    if (tag) {
      const seen = new Set();
      state.tags = tag.split(',')
        .map((value) => value.trim())
        .filter((value) => value && !seen.has(value.toLowerCase()) && seen.add(value.toLowerCase()));
    }
    const category = params.get('category');
    if (category) state.category = category;
    const element = params.get('element');
    if (element) state.element = element;
    const sort = params.get('sort');
    if (SORT_VALUES.includes(sort)) state.sort = sort;
    state.recipeOnly = params.get('recipe') === '1';
    if (els.search) els.search.value = state.query;
    syncSearchClear();
  }

  function writeUrlState() {
    clearTimeout(urlTimer);
    urlTimer = window.setTimeout(() => {
      const params = new URLSearchParams();
      if (state.query.trim()) params.set('q', state.query.trim());
      if (state.kind !== 'all') params.set('kind', state.kind);
      if (state.rarities.length) params.set('rarity', state.rarities.join(','));
      if (state.tags.length) params.set('tag', state.tags.join(','));
      if (state.category) params.set('category', state.category);
      if (state.element) params.set('element', state.element);
      if (state.sort !== 'default') params.set('sort', state.sort);
      if (state.recipeOnly) params.set('recipe', '1');
      const query = params.toString();
      const hash = /^#item-\d+$/.test(location.hash || '') ? location.hash : '';
      try {
        history.replaceState(history.state, '', `${location.pathname}${query ? `?${query}` : ''}${hash}`);
      } catch (err) { /* file:// и встроенные просмотрщики могут запрещать */ }
    }, 160);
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
    if (els.sidebarCount) els.sidebarCount.textContent = 'Загрузка…';
    if (els.sidebarShow) els.sidebarShow.textContent = 'Показать результаты';
    if (els.active) els.active.innerHTML = '';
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
    if (els.sidebarCount) els.sidebarCount.textContent = 'Не удалось загрузить данные';
    if (els.sidebarShow) els.sidebarShow.textContent = 'Показать результаты';
  }

  function itemCardHTML(item, query) {
    const stats = item.statEntries.length
      ? `<span class="item-card-stats stat-grid">${statsGridHTML(item.statEntries)}</span>`
      : '';
    const recipe = item.recipes.length ? '<span class="kind-pill recipe-pill">Рецепт</span>' : '';
    const tag = item.tag ? `<span class="kind-pill tag-pill">[${esc(item.tag)}]</span>` : '';
    const aria = `${item.cleanName} — ${item.rarityName}, ${item.category}. Открыть карточку`;
    return `<button class="item-card" type="button" data-open-item="${item.id}" style="--rarity-color:${esc(item.rarityColor)}" aria-label="${esc(aria)}">` +
      `<span class="item-card-top">` +
        `<span class="rarity-pill">${esc(item.rarityName)}</span>` +
        tag +
        `<span class="kind-pill">${esc(item.kindLabel)}</span>` +
        recipe +
      `</span>` +
      `<span class="item-card-title">${highlight(item.cleanName, query)}</span>` +
      `<span class="item-card-meta">${esc(item.metaLine)}</span>` +
      stats +
      `<span class="item-card-desc">${highlight(item.excerpt, query)}</span>` +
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
    if (els.sidebarCount) {
      els.sidebarCount.textContent = found.length === state.items.length
        ? `Показано ${fmtNum(visible.length)} из ${fmtNum(state.items.length)}`
        : `Найдено ${fmtNum(found.length)} из ${fmtNum(state.items.length)}`;
    }
    if (els.sidebarShow) {
      els.sidebarShow.textContent = found.length
        ? `Показать результаты (${fmtNum(found.length)})`
        : 'Показать результаты';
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

  function modalNavList() {
    const found = filteredItems();
    return found.length ? found : state.items;
  }

  function modalNavInfo(id) {
    const list = modalNavList();
    const index = list.findIndex((item) => item.id === id);
    return {
      list,
      index,
      total: list.length,
      position: index >= 0 ? index + 1 : 0
    };
  }

  function ratingHue(value) {
    const number = Math.max(0, Math.min(100, Number(value) || 0));
    if (number <= 50) return number;
    if (number <= 72) return 50 + (number - 50) * (70 / 22);
    if (number <= 80) return 120 + (number - 72) * (105 / 8);
    return 225 + (number - 80) * 0.5;
  }

  function ratingTileHTML(label, value, caption) {
    const number = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
    const hue = Math.round(ratingHue(number) * 10) / 10;
    return `<div class="rating-tile" style="--rating-hue:${esc(String(hue))}">` +
      `<div class="rating-tile-label">${esc(label)}</div>` +
      `<div class="rating-tile-value">${esc(String(number))}<span class="rating-max">/100</span></div>` +
      `<div class="rating-bar" role="img" aria-label="${esc(label)}: ${esc(String(number))} из 100">` +
        `<span style="width:${esc(String(number))}%"></span>` +
      `</div>` +
      `<div class="rating-tile-caption">${esc(caption)}</div>` +
    `</div>`;
  }

  function ratingSectionHTML(item) {
    const rating = item.rating || { category: 0, tag: 0, tagTotal: 0 };
    const tag = item.tag || '';
    const tagTotal = rating.tagTotal || (tag ? state.items.filter((entry) => entry.tag === tag).length : 0);
    const tagCaption = tag
      ? `в теге [${tag}] · ${fmtNum(tagTotal)} ${plural(tagTotal, 'предмет', 'предмета', 'предметов')}`
      : 'без тега';
    const categoryCaption = `в категории «${item.category}»`;
    const hasStats = item.power > 0;
    const note = hasStats
      ? 'Оценка по характеристикам, эффектам и параметрам без учёта редкости; рейтинг в теге — среди предметов того же тега, в категории — среди предметов той же категории. Цвет шкалы: красный — низкий, жёлтый — средний, зелёный — высокий, синий — выше 80.'
      : 'Числовые характеристики не указаны — рейтинг 0.';
    return `<section class="item-section item-section-rating" aria-label="Рейтинг предмета">` +
      `<h3 class="item-section-title">Рейтинг</h3>` +
      `<div class="item-rating">` +
        ratingTileHTML('Рейтинг в теге', rating.tag, tagCaption) +
        ratingTileHTML('В категории', rating.category, categoryCaption) +
      `</div>` +
      `<p class="rating-note">${esc(note)}</p>` +
    `</section>`;
  }

  function buildModalHTML(item) {
    const nav = modalNavInfo(item.id);
    const navHtml = nav.total > 1
      ? `<div class="modal-nav">` +
          `<button class="btn ghost small" type="button" data-modal-prev title="Предыдущий предмет (←)" aria-label="Предыдущий предмет">←</button>` +
          `<span class="modal-nav-pos" aria-label="Позиция в списке">${esc(fmtNum(nav.position))} / ${esc(fmtNum(nav.total))}</span>` +
          `<button class="btn ghost small" type="button" data-modal-next title="Следующий предмет (→)" aria-label="Следующий предмет">→</button>` +
        `</div>`
      : '';
    const statsHtml = item.statEntries.length
      ? `<div class="stat-grid stat-grid-modal">${statsGridHTML(item.statEntries)}</div>`
      : '';
    const factsHtml = item.facts.length
      ? `<dl class="item-facts">${item.facts.map(([label, value]) => factRowHTML(label, value)).join('')}</dl>`
      : '';
    const properties = (statsHtml || factsHtml)
      ? `<section class="item-section item-section-props"><h3 class="item-section-title">Свойства</h3>${statsHtml}${factsHtml}</section>`
      : '';
    const description = item.parsed.description
      ? `<section class="item-section"><h3 class="item-section-title">Описание</h3>` +
        `<p class="item-desc">${highlight(item.parsed.description, state.query)}</p></section>`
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

    return `<div class="ui-dialog-card item-modal-card" role="document" style="--rarity-color:${esc(item.rarityColor)}">` +
      `<div class="ui-dialog-head item-modal-head">` +
        `<div class="item-modal-head-main">` +
          `<div class="item-modal-badges">` +
            `<span class="rarity-pill">${esc(item.rarityName)}</span>` +
            (item.tag ? `<span class="kind-pill tag-pill">[${esc(item.tag)}]</span>` : '') +
            `<span class="kind-pill">${esc(item.kindLabel)}</span>` +
            `<span class="kind-pill">${esc(item.category)}</span>` +
            `<span class="kind-pill">№ ${esc(String(item.id))}</span>` +
          `</div>` +
          `<h2 class="item-modal-title">${highlight(item.cleanName, state.query)}</h2>` +
          `<div class="item-modal-sub">${esc(sub)}</div>` +
        `</div>` +
        `<button class="icon-btn modal-close" type="button" data-close aria-label="Закрыть">✕</button>` +
      `</div>` +
      `<div class="ui-dialog-body item-modal-body">` +
        ratingSectionHTML(item) +
        properties +
        description +
        `<section class="item-section"><h3 class="item-section-title">Эффекты</h3>${effects}</section>` +
        `<section class="item-section"><h3 class="item-section-title">Рецепт</h3>${recipes}</section>` +
        notes +
      `</div>` +
      `<div class="ui-dialog-foot item-modal-foot">` +
        navHtml +
        `<span class="spacer"></span>` +
        `<button class="btn ghost small" type="button" data-copy-link>Скопировать ссылку</button>` +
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

  function navigateModal(delta) {
    if (state.openId == null) return;
    const nav = modalNavInfo(state.openId);
    if (nav.total <= 1 || nav.index < 0) return;
    const nextIndex = (nav.index + delta + nav.total) % nav.total;
    const next = nav.list[nextIndex];
    if (next) openItem(next);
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
    if (window.EonUI && window.EonUI.toast) {
      window.EonUI.toast(message);
      return;
    }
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

  /* ---------- Боковая панель на мобильных ---------- */

  function openSidebar() {
    if (!els.sidebar) return;
    els.sidebar.classList.add('open');
    if (els.scrim) els.scrim.classList.add('show');
  }

  function closeSidebar() {
    if (!els.sidebar) return;
    els.sidebar.classList.remove('open');
    if (els.scrim) els.scrim.classList.remove('show');
  }

  function focusSearch(selectAll) {
    if (!els.search || els.search.disabled) return;
    const mobile = window.matchMedia && window.matchMedia('(max-width: 980px)').matches;
    if (mobile) {
      openSidebar();
      window.setTimeout(() => {
        if (!els.search) return;
        els.search.focus();
        if (selectAll) els.search.select();
      }, 240);
    } else {
      els.search.focus();
      if (selectAll) els.search.select();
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
        applyRatings(items);
        state.items = items;
        state.byId = new Map(items.map((item) => [item.id, item]));
        state.loading = false;
        state.error = '';
        if (state.category && !state.items.some((item) => item.category === state.category)) state.category = '';
        if (state.element && !state.items.some((item) => itemElement(item) === state.element)) state.element = '';
        buildFilterOptions();
        const prunedTags = pruneTagsForCategory();
        setControlsDisabled(false);
        renderResults();
        applyHash(true);
        if (prunedTags) writeUrlState();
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
        syncSearchClear();
        refresh();
      });
    }

    if (els.searchClear) {
      els.searchClear.addEventListener('click', () => {
        if (!els.search) return;
        els.search.value = '';
        state.query = '';
        state.limit = PAGE_SIZE;
        syncSearchClear();
        refresh();
        els.search.focus();
      });
    }

    if (els.tagSearch) {
      els.tagSearch.addEventListener('input', () => {
        state.tagSearch = els.tagSearch.value;
        syncTagSearchClear();
        renderTagChips();
      });
    }

    if (els.tagSearchClear) {
      els.tagSearchClear.addEventListener('click', () => {
        if (!els.tagSearch) return;
        els.tagSearch.value = '';
        state.tagSearch = '';
        syncTagSearchClear();
        renderTagChips();
        els.tagSearch.focus();
      });
    }

    if (els.tagChips) {
      els.tagChips.addEventListener('click', (event) => {
        const button = event.target.closest('[data-tag]');
        if (!button || button.disabled || state.loading || state.error) return;
        const tag = button.dataset.tag;
        const index = state.tags.indexOf(tag);
        if (index >= 0) state.tags.splice(index, 1);
        else state.tags.push(tag);
        state.limit = PAGE_SIZE;
        refresh();
      });
    }

    if (els.viewToggle) {
      els.viewToggle.addEventListener('click', (event) => {
        const button = event.target.closest('[data-view]');
        if (!button) return;
        const view = button.dataset.view === 'list' ? 'list' : 'grid';
        if (view === state.view) return;
        state.view = view;
        saveView();
        applyViewState();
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
        pruneTagsForCategory();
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

    if (els.recipeOnly) {
      els.recipeOnly.addEventListener('change', () => {
        state.recipeOnly = els.recipeOnly.checked;
        state.limit = PAGE_SIZE;
        refresh();
      });
    }

    if (els.reset) {
      els.reset.addEventListener('click', () => resetFilters());
    }

    if (els.active) {
      els.active.addEventListener('click', (event) => {
        const button = event.target.closest('[data-remove-filter]');
        if (!button) return;
        removeFilter(button.dataset.removeFilter, button.dataset.filterValue || '');
      });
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
          return;
        }
        if (event.target.closest('[data-modal-prev]')) {
          navigateModal(-1);
          return;
        }
        if (event.target.closest('[data-modal-next]')) {
          navigateModal(1);
        }
      });
      els.modal.addEventListener('keydown', (event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          navigateModal(-1);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          navigateModal(1);
        }
      });
      els.modal.addEventListener('close', handleModalClosed);
      els.modal.addEventListener('cancel', handleModalClosed);
    }

    if (els.scrim) els.scrim.addEventListener('click', closeSidebar);
    if (els.sidebarClose) els.sidebarClose.addEventListener('click', closeSidebar);
    if (els.sidebarShow) els.sidebarShow.addEventListener('click', closeSidebar);
    if (els.filtersToggle) {
      els.filtersToggle.addEventListener('click', () => {
        if (els.sidebar && els.sidebar.classList.contains('open')) closeSidebar();
        else openSidebar();
      });
    }
    if (els.menuBtn) {
      els.menuBtn.addEventListener('click', () => {
        if (els.sidebar && els.sidebar.classList.contains('open')) closeSidebar();
        else openSidebar();
      });
    }
    if (els.headerSearch) {
      els.headerSearch.addEventListener('click', () => focusSearch(true));
    }
    if (els.toTopSidebar) {
      els.toTopSidebar.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    window.addEventListener('resize', () => {
      if (window.innerWidth > 980 && els.sidebar && els.sidebar.classList.contains('open')) closeSidebar();
    });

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
      if (event.key === 'Escape' && els.sidebar && els.sidebar.classList.contains('open')) {
        closeSidebar();
        return;
      }
      const isCtrlK = (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'k';
      const isSlash = event.key === '/' && !event.ctrlKey && !event.metaKey && !editable;
      if (!isCtrlK && !isSlash) return;
      if (els.modal && els.modal.open) return;
      event.preventDefault();
      focusSearch(true);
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
    state.view = readSavedView();
    readUrlState();
    bindTheme();
    bindEvents();
    applyViewState();
    setControlsDisabled(true);
    if (window.EonUI && window.EonUI.bindBackToTop) {
      window.EonUI.bindBackToTop({ threshold: 700, label: 'Наверх' });
    }
    loadItems();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
