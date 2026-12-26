/* Модель чек-листа: рецепты, общий инвентарь, localStorage и слияние импорта. */
(function (global) {
  'use strict';
  const CK = global.EonChecklist = global.EonChecklist || {};
  const { $ } = global.EonUtil;
  const {
    STORAGE_KEY, MAX_RESOURCE, clamp, normalizeQty, normalizeBonus, normalizeCat,
    effectiveNeed, etherKey, itemKey, uid
  } = CK;

function invAmount(key, inv) {
  const source = inv || (state && state.inventory) || {};
  const value = Number(source[key]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function setInvAmount(key, value, inv) {
  if (!key) return;
  const next = Math.floor(Number(value));
  const target = inv || state.inventory;
  if (!target) return;
  if (!Number.isFinite(next) || next <= 0) delete target[key];
  else target[key] = Math.min(next, MAX_RESOURCE);
  if (target === state.inventory && CK.onInventoryAmountChanged) CK.onInventoryAmountChanged(key);
}

function buildInventory(recipes) {
  const inventory = {};
  recipes.forEach((recipe) => {
    const keep = (key, value) => {
      const amount = Math.floor(Number(value) || 0);
      if (amount > (inventory[key] || 0)) inventory[key] = amount;
    };
    keep(etherKey(), recipe.etherGot);
    recipe.items.forEach((item) => keep(itemKey(item), item.got));
  });
  return inventory;
}

function syncRecipeFromInventory(recipe, inv) {
  recipe.etherGot = Math.min(invAmount(etherKey(), inv), effectiveNeed(recipe, recipe.ether));
  recipe.items.forEach((item) => {
    item.got = Math.min(invAmount(itemKey(item), inv), effectiveNeed(recipe, item.need));
  });
}

function syncAllFromInventory(inv) {
  state.recipes.forEach((recipe) => syncRecipeFromInventory(recipe, inv));
}

function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    confirmDelete: !!src.confirmDelete,
    compactList: !!src.compactList
  };
}

function normalizeFilterList(raw, allowed) {
  const values = Array.isArray(raw) ? raw : (raw == null || raw === '' ? [] : [raw]);
  const picked = new Set(values.map((value) => String(value)));
  return (allowed || []).filter((value) => picked.has(value));
}

function toggleFilterList(current, value, allowed) {
  const set = new Set(Array.isArray(current) ? current : []);
  if (set.has(value)) set.delete(value);
  else set.add(value);
  return normalizeFilterList([...set], allowed);
}

function localDayKey(value) {
  const date = new Date(Number(value) || 0);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function isToday(value) {
  return localDayKey(value) === localDayKey(Date.now());
}

function normalizeDeletedList(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry) => {
    if (!entry || typeof entry !== 'object') return null;
    const deletedAt = Number(entry.deletedAt) || 0;
    if (!deletedAt || !isToday(deletedAt)) return null;
    const source = entry.recipe && typeof entry.recipe === 'object' ? entry.recipe : null;
    if (!source) return null;
    return {
      archiveId: String(entry.archiveId || '').trim() || uid(),
      deletedAt,
      recipe: normalizeRecipe(source)
    };
  }).filter(Boolean);
}

function todayDeleted() {
  state.deleted = normalizeDeletedList(state.deleted);
  return state.deleted;
}

function recipeTitleKey(title) {
  return String(title || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function findRecipeMatch(parsed) {
  if (!parsed) return null;
  const num = Math.max(0, Math.floor(Number(parsed.num) || 0));
  const titleKey = recipeTitleKey(parsed.title);
  return state.recipes.find((recipe) => recipe.num === num && recipeTitleKey(recipe.title) === titleKey) || null;
}

function normalizeMapRouteSlots(raw) {
  const attrs = CK.MAP_FATIGUE_ATTRS || [];
  const defaultAttr = attrs[0] ? attrs[0].id : 'body';
  const normalizeRoute = CK.mapNormalizeRoute
    ? CK.mapNormalizeRoute
    : (value) => (Array.isArray(value) ? value.slice(0, 500) : []);
  const clampFatigue = CK.mapFatigueClamp
    ? CK.mapFatigueClamp
    : (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).map((entry) => {
    if (!entry || typeof entry !== 'object') return null;
    const route = normalizeRoute(entry.route);
    if (!route.some((item) => typeof item === 'string')) return null;
    let id = String(entry.id || '').trim() || uid();
    if (seen.has(id)) id = uid();
    seen.add(id);
    const name = String(entry.name || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Маршрут';
    const attr = attrs.some((item) => item.id === entry.attr) ? entry.attr : defaultAttr;
    return {
      id,
      name,
      route,
      attr,
      fatigue: clampFatigue(entry.fatigue),
      createdAt: Number(entry.createdAt) || Date.now()
    };
  }).filter(Boolean).slice(0, 30);
}

function blankState() {
  return {
    recipes: [],
    deleted: [],
    inventory: {},
    chestText: '',
    selectedId: null,
    filter: 'all',
    query: '',
    view: 'recipes',
    summaryScope: 'active',
    summaryHideDone: false,
    sumQuery: '',
    invQuery: '',
    invHideEnough: false,
    invActivity: '',
    invRarity: [],
    invLocation: [],
    catalogQuery: '',
    catalogRarity: [],
    catalogTags: [],
    mapSelected: [],
    mapRoute: [],
    mapRouteMode: false,
    mapRouteAttr: 'body',
    mapRouteFatigue: 0,
    mapRouteSteps: false,
    mapRouteSlots: [],
    mapQuery: '',
    settings: normalizeSettings(),
    lastExportAt: 0
  };
}

function normalizeRecipe(raw) {
  const items = Array.isArray(raw && raw.items) ? raw.items : [];
  const ether = Math.max(0, Math.floor(Number(raw && raw.ether) || 0));
  const qty = normalizeQty(raw && raw.qty);
  const bonus = normalizeBonus(raw && raw.bonus);
  const scaled = { qty, bonus };
  const title = String((raw && raw.title) || 'Без названия').trim() || 'Без названия';
  const originalTitle = String((raw && raw.originalTitle) || '').trim();
  const editedTitle = CK.EDITED_TITLE || 'ИЗМЕНЁННЫЙ';
  return {
    id: (raw && raw.id) || uid(),
    num: Math.max(0, Math.floor(Number(raw && raw.num) || 0)),
    type: String((raw && raw.type) || '').trim(),
    title,
    originalTitle,
    modified: !!(raw && raw.modified) || (!!originalTitle && title === editedTitle),
    rarity: String((raw && raw.rarity) || '').trim(),
    inSummary: !!(raw && raw.inSummary),
    excluded: !!(raw && raw.excluded),
    qty,
    bonus,
    ether,
    etherGot: clamp(Math.floor(Number(raw && raw.etherGot) || 0), 0, effectiveNeed(scaled, ether)),
    items: items.map((item) => {
      const need = Math.max(0, Math.floor(Number(item && item.need) || 0));
      return {
        name: String((item && item.name) || 'Ресурс'),
        cat: normalizeCat(item && item.cat),
        icon: String((item && item.icon) || 'Leaf_Coin'),
        need,
        got: clamp(Math.floor(Number(item && item.got) || 0), 0, effectiveNeed(scaled, need))
      };
    }),
    createdAt: Number(raw && raw.createdAt) || Date.now()
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      if (data && Array.isArray(data.recipes)) {
        const recipes = data.recipes.map(normalizeRecipe);
        const rawInventory = data.inventory && typeof data.inventory === 'object' && !Array.isArray(data.inventory)
          ? data.inventory
          : buildInventory(recipes);
        const migratedInventory = CK.migrateInventory
          ? CK.migrateInventory(rawInventory, recipes)
          : rawInventory;
        const inventory = {};
        Object.keys(migratedInventory).forEach((key) => {
          const amount = Math.floor(Number(migratedInventory[key]));
          if (Number.isFinite(amount) && amount > 0) inventory[key] = Math.min(amount, MAX_RESOURCE);
        });
        const loaded = {
          recipes,
          deleted: normalizeDeletedList(data.deleted),
          inventory,
          chestText: typeof data.chestText === 'string' ? data.chestText : '',
          selectedId: data.selectedId || null,
          filter: ['all', 'active', 'done'].includes(data.filter) ? data.filter : 'all',
          query: typeof data.query === 'string' ? data.query.slice(0, 200) : '',
          view: ['recipes', 'catalog', 'summary', 'inventory', 'map', 'options'].includes(data.view) ? data.view : 'recipes',
          summaryScope: ['all', 'active', 'selected'].includes(data.summaryScope) ? data.summaryScope : 'active',
          summaryHideDone: !!data.summaryHideDone,
          sumQuery: typeof data.sumQuery === 'string' ? data.sumQuery.slice(0, 200) : '',
          invQuery: typeof data.invQuery === 'string' ? data.invQuery.slice(0, 200) : '',
          invHideEnough: !!data.invHideEnough,
          invActivity: CK.ATLAS_ACTIVITIES && CK.ATLAS_ACTIVITIES.includes(data.invActivity) ? data.invActivity : '',
          invRarity: normalizeFilterList(data.invRarity, CK.ATLAS_RARITY_ORDER || Object.keys(CK.RARITY || {})),
          invLocation: normalizeFilterList(data.invLocation, CK.ATLAS_LOCATIONS || []),
          catalogQuery: typeof data.catalogQuery === 'string' ? data.catalogQuery.slice(0, 200) : '',
          catalogRarity: normalizeFilterList(data.catalogRarity, CK.ATLAS_RARITY_ORDER || Object.keys(CK.RARITY || {})),
          catalogTags: (Array.isArray(data.catalogTags) ? data.catalogTags : []).map((value) => String(value)).filter(Boolean),
          mapSelected: (() => {
            const allowed = new Map((CK.ATLAS || []).map((entry) => [entry.key, entry]));
            const seen = new Set();
            return (Array.isArray(data.mapSelected) ? data.mapSelected : []).filter((key) => {
              const entry = typeof key === 'string' ? allowed.get(key) : null;
              if (!entry || seen.has(key)) return false;
              if (CK.mapEntrySelectable && !CK.mapEntrySelectable(entry)) return false;
              seen.add(key);
              return true;
            });
          })(),
          mapRoute: CK.mapNormalizeRoute ? CK.mapNormalizeRoute(data.mapRoute) : [],
          mapRouteMode: !!data.mapRouteMode,
          mapRouteAttr: (() => {
            const attrs = CK.MAP_FATIGUE_ATTRS || [];
            return attrs.some((attr) => attr.id === data.mapRouteAttr)
              ? data.mapRouteAttr
              : (attrs[0] ? attrs[0].id : 'body');
          })(),
          mapRouteFatigue: CK.mapFatigueClamp
            ? CK.mapFatigueClamp(data.mapRouteFatigue)
            : Math.max(0, Math.min(100, Math.round(Number(data.mapRouteFatigue) || 0))),
          mapRouteSteps: !!data.mapRouteSteps,
          mapRouteSlots: normalizeMapRouteSlots(data.mapRouteSlots),
          mapQuery: typeof data.mapQuery === 'string' ? data.mapQuery.slice(0, 200) : '',
          settings: normalizeSettings(data.settings),
          lastExportAt: Number(data.lastExportAt) || 0
        };
        loaded.recipes.forEach((recipe) => syncRecipeFromInventory(recipe, inventory));
        return loaded;
      }
    }
  } catch (err) {
    console.warn('Не удалось загрузить чек-лист', err);
  }
  return blankState();
}

let storageFailed = false;

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: 1,
      recipes: state.recipes,
      deleted: todayDeleted(),
      inventory: state.inventory,
      chestText: state.chestText || '',
      selectedId: state.selectedId,
      filter: state.filter,
      query: state.query || '',
      view: state.view,
      summaryScope: state.summaryScope,
      summaryHideDone: state.summaryHideDone,
      sumQuery: state.sumQuery || '',
      invQuery: state.invQuery || '',
      invHideEnough: state.invHideEnough,
      invActivity: state.invActivity,
      invRarity: state.invRarity,
      invLocation: state.invLocation,
      catalogQuery: state.catalogQuery || '',
      catalogRarity: state.catalogRarity,
      catalogTags: state.catalogTags,
      mapSelected: state.mapSelected || [],
      mapRoute: state.mapRoute || [],
      mapRouteMode: !!state.mapRouteMode,
      mapRouteAttr: state.mapRouteAttr || 'body',
      mapRouteFatigue: state.mapRouteFatigue || 0,
      mapRouteSteps: !!state.mapRouteSteps,
      mapRouteSlots: normalizeMapRouteSlots(state.mapRouteSlots),
      mapQuery: state.mapQuery || '',
      settings: normalizeSettings(state.settings),
      lastExportAt: Number(state.lastExportAt) || 0
    }));
    return true;
  } catch (err) {
    console.warn('Не удалось сохранить чек-лист', err);
    if (!storageFailed) {
      storageFailed = true;
      const note = $('.storage-note');
      if (note) {
        note.classList.add('bad');
        note.textContent = 'Не удалось сохранить в браузере — сделайте экспорт';
      }
    }
    return false;
  }
}

function stats(recipe) {
  let total = 0, got = 0, rows = 0, doneRows = 0;
  const count = (baseNeed, key) => {
    const need = effectiveNeed(recipe, baseNeed);
    const have = invAmount(key);
    total += need;
    got += Math.min(have, need);
    rows += 1;
    if (need === 0 || have >= need) doneRows += 1;
  };
  if (recipe.ether > 0) count(recipe.ether, etherKey());
  recipe.items.forEach((item) => count(item.need, itemKey(item)));
  const ready = total === 0 || got >= total;
  return { total, got, rows, doneRows, pct: total === 0 ? 100 : Math.round((got / total) * 100), ready };
}

function mergeParsed(parsed) {
  const existing = findRecipeMatch(parsed);
  if (existing) {
    existing.type = parsed.type || existing.type;
    existing.title = parsed.title || existing.title;
    existing.rarity = parsed.rarity || existing.rarity;
    existing.ether = Math.max(0, Math.floor(parsed.ether) || 0);
    existing.etherGot = Math.min(invAmount(etherKey()), effectiveNeed(existing, existing.ether));
    existing.items = parsed.items.map((item) => ({
      name: item.name,
      cat: item.cat,
      icon: item.icon,
      need: item.need,
      got: Math.min(invAmount(itemKey(item)), effectiveNeed(existing, item.need))
    }));
    return { recipe: existing, updated: true };
  }

  const recipe = normalizeRecipe({ ...parsed, id: uid(), createdAt: Date.now() });
  syncRecipeFromInventory(recipe);
  state.recipes.push(recipe);
  return { recipe, updated: false };
}

function normalizeIncoming(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.num == null && raw.number == null) return null;
  const recipe = normalizeRecipe({ ...raw, num: raw.num != null ? raw.num : raw.number });
  if (raw.qty == null) delete recipe.qty;
  if (raw.bonus == null) delete recipe.bonus;
  recipe.items = recipe.items.map((item) => ({ ...item, got: Math.min(item.got, effectiveNeed(recipe, item.need)) }));
  recipe.etherGot = Math.min(recipe.etherGot, effectiveNeed(recipe, recipe.ether));
  return recipe;
}

function mergeImported(parsed) {
  const existing = findRecipeMatch(parsed);
  if (existing) {
    existing.type = parsed.type || existing.type;
    existing.title = parsed.title || existing.title;
    existing.rarity = parsed.rarity || existing.rarity;
    existing.inSummary = !!parsed.inSummary;
    if (parsed.qty != null) existing.qty = normalizeQty(parsed.qty);
    if (parsed.bonus != null) existing.bonus = normalizeBonus(parsed.bonus);
    existing.ether = parsed.ether;
    existing.etherGot = Math.min(invAmount(etherKey()), effectiveNeed(existing, existing.ether));
    existing.items = parsed.items.map((item) => ({
      ...item,
      got: Math.min(invAmount(itemKey(item)), effectiveNeed(existing, item.need))
    }));
    return { recipe: existing, updated: true };
  }
  const recipe = normalizeRecipe({ ...parsed, id: uid() });
  syncRecipeFromInventory(recipe);
  state.recipes.push(recipe);
  return { recipe, updated: false };
}

  const state = loadState();

  Object.assign(CK, {
    state, invAmount, setInvAmount, buildInventory, syncRecipeFromInventory,
    syncAllFromInventory, blankState, normalizeRecipe, loadState, saveState,
    normalizeFilterList, toggleFilterList, normalizeSettings,
    recipeTitleKey, findRecipeMatch, todayDeleted, normalizeDeletedList,
    stats, mergeParsed, normalizeIncoming, mergeImported, normalizeMapRouteSlots
  });
})(window);
