/* Атлас ресурсов из Справочника: таблицы, очистка переносов, ключи запаса и сопоставление с рецептами. */
(function (global) {
  'use strict';
  const CK = global.EonChecklist = global.EonChecklist || {};
  const { RARITY } = CK;

  const ALL_LOCATIONS = 'Все локации';
  const RARITY_ORDER = ['Д', 'Б', 'С', 'З', 'Н'];
  const ACTIVITY_ORDER = [
    'Охота',
    'Собирательство',
    'Добыча руды',
    'Рыбалка',
    'Пустые печати и символы',
    'Ядра существ'
  ];

  // Группы-тэги ресурсов: понять, к чему относится ресурс, без знания категорий игры.
  const RESOURCE_TAG_STYLES = {
    common: { label: 'Общие', color: '#8a72b0' },
    hunt: { label: 'Охота', color: '#b56450' },
    gather: { label: 'Собирательство', color: '#5a9757' },
    ore: { label: 'Добыча руды', color: '#647d9e' },
    fish: { label: 'Рыбалка', color: '#3f93b0' }
  };
  const ACTIVITY_TAG_KEYS = {
    'Охота': 'hunt',
    'Собирательство': 'gather',
    'Добыча руды': 'ore',
    'Рыбалка': 'fish',
    'Пустые печати и символы': 'common',
    'Ядра существ': 'common'
  };

  const WORD_TO_CODE = {};
  Object.keys(RARITY).forEach((code) => {
    WORD_TO_CODE[String(RARITY[code]).toLowerCase()] = code;
  });

  function rarityCode(word) {
    const text = String(word || '').trim();
    if (!text) return '';
    const lower = text.toLowerCase();
    if (WORD_TO_CODE[lower]) return WORD_TO_CODE[lower];
    const upper = text.toUpperCase();
    return RARITY[upper] ? upper : '';
  }

  // Перенос строки в ячейке PDF иногда разделяет одно название: «Аль-» + «Джер-Ур»,
  // «Семена цзюньмулиньского» + «папоротника». Склеиваем такие части обратно.
  function glueItems(text) {
    const out = [];
    String(text || '')
      .split(/\r?\n/)
      .map((part) => part.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .forEach((part) => {
        const prev = out[out.length - 1];
        if (prev && (/[-–—]$/.test(prev) || /^[а-яё]/.test(part))) {
          out[out.length - 1] = prev + (/[-–—]$/.test(prev) ? '' : ' ') + part;
        } else {
          out.push(part);
        }
      });
    return out;
  }

  // В «Где искать» перенос строки — всегда перенос внутри названия локации.
  function cleanLocations(text) {
    return String(text || '')
      .replace(/-\s*\r?\n\s*/g, '-')
      .replace(/\s*\r?\n\s*/g, ' ')
      .split(',')
      .map((part) => part.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
  }

  function inferCat(activity, name) {
    const lower = String(name || '').toLowerCase();
    if (activity === 'Ядра существ') return 'Core';
    if (activity === 'Рыбалка') return 'Fish';
    if (activity === 'Добыча руды') return 'Ore';
    if (activity === 'Охота') return /мясо|вырезка|бок/.test(lower) ? 'Meat' : 'Res';
    if (activity === 'Собирательство') {
      if (lower === 'эссенция эфира') return 'Res';
      if (lower === 'живая древесина') return 'Wood';
      return 'Herb';
    }
    if (activity === 'Пустые печати и символы') return 'Res';
    return 'Other';
  }

  function stripRarityNote(name) {
    const text = String(name || '').trim();
    const match = text.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
    if (!match) return { base: text, code: '' };
    const code = rarityCode(match[2]);
    if (!code || !match[1].trim()) return { base: text, code: '' };
    return { base: match[1].trim(), code };
  }

  const atlas = [];
  const byName = new Map();
  const byKey = new Map();
  const locationSet = new Set();
  const seenActivities = [];
  const data = global.EON_DATA;
  const chapter = data && Array.isArray(data.chapters)
    ? data.chapters.find((item) => item.id === 'atlas')
    : null;

  if (chapter && Array.isArray(chapter.sections)) {
    chapter.sections.forEach((section) => {
      const activity = String(section.title || '').trim();
      if (!activity) return;
      (section.blocks || []).forEach((block) => {
        if (!block || block.kind !== 'table') return;
        const header = Array.isArray(block.header) ? block.header : [];
        if (header.length < 6 || header[0] !== 'Редкость' || header[1] !== 'Что можно получить' || header[2] !== 'Где искать') return;
        (block.rows || []).forEach((row) => {
          if (!Array.isArray(row) || row.length < 6) return;
          const rarity = rarityCode(row[0]);
          if (!rarity) return;
          const names = glueItems(row[1]);
          if (!names.length) return;
          const rawLocations = cleanLocations(row[2]);
          const allLocations = rawLocations.includes(ALL_LOCATIONS);
          const locations = rawLocations.filter((loc) => loc !== ALL_LOCATIONS);
          locations.forEach((loc) => locationSet.add(loc));
          if (!seenActivities.includes(activity)) seenActivities.push(activity);
          names.forEach((name) => {
            const key = `atlas|${rarity}|${name.toLowerCase()}`;
            const entry = {
              key,
              name,
              lower: name.toLowerCase(),
              rarity,
              rarityWord: RARITY[rarity] || String(row[0] || '').trim(),
              activity,
              locations,
              allLocations,
              chance: String(row[3] == null ? '' : row[3]).trim(),
              upto: String(row[4] == null ? '' : row[4]).trim(),
              stock: String(row[5] == null ? '' : row[5]).trim(),
              cat: inferCat(activity, name)
            };
            atlas.push(entry);
            byKey.set(key, entry);
            const list = byName.get(entry.lower);
            if (list) list.push(entry);
            else byName.set(entry.lower, [entry]);
          });
        });
      });
    });
  }

  const activities = ACTIVITY_ORDER.filter((name) => seenActivities.includes(name))
    .concat(seenActivities.filter((name) => !ACTIVITY_ORDER.includes(name)));
  const locations = [...locationSet].sort((a, b) => a.localeCompare(b, 'ru'));

  function atlasEntryForItem(item) {
    if (!item) return null;
    const rawName = String(item.name || '').trim();
    if (!rawName) return null;
    const note = stripRarityNote(rawName);
    const entries = byName.get(note.base.toLowerCase());
    if (!entries || !entries.length) return null;
    const codes = [];
    if (note.code) codes.push(note.code);
    const iconCode = CK.iconRarity ? CK.iconRarity(item.icon) : '';
    if (iconCode) codes.push(iconCode);
    for (let i = 0; i < codes.length; i += 1) {
      const hit = entries.find((entry) => entry.rarity === codes[i]);
      if (hit) return hit;
    }
    return entries.length === 1 ? entries[0] : null;
  }

  function atlasKeyForItem(item) {
    const entry = atlasEntryForItem(item);
    return entry ? entry.key : '';
  }

  function atlasEntryByKey(key) {
    return byKey.get(key) || null;
  }

  function resourceTagKey(activity, name) {
    const act = String(activity || '').trim();
    if (!act) return '';
    const base = stripRarityNote(name).base.toLowerCase();
    if (act === 'Собирательство' && base === 'эссенция эфира') return 'common';
    return ACTIVITY_TAG_KEYS[act] || '';
  }

  function resourceTagInfo(entry) {
    const source = typeof entry === 'string' ? { activity: entry } : (entry || {});
    const activity = String(source.activity || '').trim();
    if (!activity) return null;
    const key = resourceTagKey(activity, source.name);
    const style = RESOURCE_TAG_STYLES[key] || { label: activity, color: '#8a8276' };
    const cat = String(source.cat || '').trim();
    const titleParts = [];
    if (key === 'common') titleParts.push('Общие ресурсы');
    titleParts.push(activity);
    if (cat) titleParts.push(`тег предмета [${cat}]`);
    return {
      key: key || 'other',
      label: style.label,
      color: style.color,
      activity,
      cat,
      title: titleParts.join(' · ')
    };
  }

  function resolveLegacyFromRecipes(entries, baseLower, legacyKey, recipes, exactOnly) {
    let found = '';
    for (const recipe of recipes) {
      const items = recipe && Array.isArray(recipe.items) ? recipe.items : [];
      for (const item of items) {
        if (!item) continue;
        const itemNote = stripRarityNote(item.name);
        if (itemNote.base.toLowerCase() !== baseLower) continue;
        if (exactOnly && CK.resourceKey(item.cat, item.name) !== legacyKey) continue;
        const code = itemNote.code || (CK.iconRarity ? CK.iconRarity(item.icon) : '');
        const hit = entries.find((entry) => entry.rarity === code);
        if (hit) {
          if (exactOnly && !found) found = hit.key;
          else if (!exactOnly) return hit.key;
        }
      }
    }
    return found;
  }

  function migrateKey(key, recipes) {
    const text = String(key || '');
    if (!text) return '';
    if (text.indexOf('atlas|') === 0) return text;
    const sep = text.indexOf('|');
    const lowerName = (sep >= 0 ? text.slice(sep + 1) : text).trim();
    const note = stripRarityNote(lowerName);
    const baseLower = note.base.toLowerCase();
    const entries = byName.get(baseLower);
    if (!entries || !entries.length) return text;
    if (note.code) {
      const hit = entries.find((entry) => entry.rarity === note.code);
      if (hit) return hit.key;
    }
    if (entries.length === 1) return entries[0].key;
    if (!recipes.length) return text;
    const exact = resolveLegacyFromRecipes(entries, baseLower, text, recipes, true);
    if (exact) return exact;
    return resolveLegacyFromRecipes(entries, baseLower, text, recipes, false) || text;
  }

  // Старые ключи запаса имели вид «категория|название». Переводим их на ключи атласа,
  // чтобы уже введённые количества не потерялись после обновления.
  function migrateInventory(raw, recipes) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    const list = Array.isArray(recipes) ? recipes : [];
    Object.keys(raw).forEach((key) => {
      const amount = Math.floor(Number(raw[key]));
      if (!Number.isFinite(amount) || amount <= 0) return;
      const target = migrateKey(key, list);
      if (!target) return;
      const capped = Math.min(amount, CK.MAX_RESOURCE || amount);
      out[target] = Math.max(out[target] || 0, capped);
    });
    return out;
  }

  Object.assign(CK, {
    ATLAS: atlas,
    ATLAS_ACTIVITIES: activities,
    ATLAS_LOCATIONS: locations,
    ATLAS_RARITY_ORDER: RARITY_ORDER,
    ATLAS_ALL_LOCATIONS: ALL_LOCATIONS,
    RESOURCE_TAG_STYLES,
    stripRarityNote,
    atlasEntryForItem,
    atlasEntryByKey,
    atlasKeyForItem,
    resourceTagKey,
    resourceTagInfo,
    migrateInventory
  });
})(window);
