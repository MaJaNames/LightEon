/* Форматирование, категории, ключи ресурсов и расчёты крафта. */
(function (global) {
  'use strict';
  const CK = global.EonChecklist = global.EonChecklist || {};
  const { esc } = global.EonUtil;
  const { CATS, ICONS, RARITY, RARITY_BY_ICON, RARITY_COLORS } = CK;

const nf = new Intl.NumberFormat('ru-RU');
const fmt = (n) => nf.format(Number(n) || 0);
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const pct = (got, need) => (need > 0 ? Math.min(100, Math.round((got / need) * 100)) : 100);
const uid = () => 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

const CAT_ALIASES = {
  res: 'Res', resource: 'Res', 'ресурс': 'Res', 'ресурсы': 'Res',
  core: 'Core', 'ядро': 'Core', 'ядра': 'Core',
  meat: 'Meat', 'мясо': 'Meat',
  ore: 'Ore', 'руда': 'Ore', 'руды': 'Ore',
  fish: 'Fish', 'рыба': 'Fish',
  herb: 'Herb', plant: 'Herb', 'растение': 'Herb', 'травы': 'Herb',
  wood: 'Wood', 'дерево': 'Wood',
  cloth: 'Cloth', 'ткань': 'Cloth',
  ether: 'Ether', efir: 'Ether', 'эфир': 'Ether'
};

function normalizeCat(raw) {
  const key = String(raw || '').trim();
  if (!key) return 'Other';
  const hit = Object.keys(CATS).find((cat) => cat.toLowerCase() === key.toLowerCase());
  return hit || CAT_ALIASES[key.toLowerCase()] || 'Other';
}
function catInfo(cat) { return CATS[cat] || CATS.Other; }
function catIcon(cat) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[cat] || ICONS.Other) + '</svg>'; }

function iconRarity(icon) {
  const key = String(icon || '').trim().toLowerCase();
  if (!key) return '';
  const name = Object.keys(RARITY_BY_ICON).find((item) => item.toLowerCase() === key);
  return name ? RARITY_BY_ICON[name] : '';
}
function itemRarity(item) { return iconRarity(item && item.icon); }
function rarityLabel(code) { return RARITY[code] || ''; }
function rarityBadgeHTML(code) {
  if (!code) return '';
  const name = rarityLabel(code);
  const color = RARITY_COLORS[code] || 'var(--muted)';
  const title = name ? `Редкость: ${name}` : 'Редкость';
  return `<span class="res-rarity" style="--rar:${esc(color)}" title="${esc(title)}" aria-label="${esc(title)}">${esc(code)}</span>`;
}

function splitName(name) {
  const match = String(name || '').match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  return match ? { base: match[1].trim(), note: match[2].trim() } : { base: String(name || ''), note: '' };
}

const MAX_RESOURCE = 1000000000;

function resourceKey(cat, name) {
  return `${cat}|${String(name || '').trim().toLowerCase()}`;
}

function itemKey(item) {
  if (item && CK.atlasKeyForItem) {
    const key = CK.atlasKeyForItem(item);
    if (key) return key;
  }
  return resourceKey(item.cat, item.name);
}

function etherKey() {
  return resourceKey('Ether', 'Эфир');
}

const CRAFT_BONUS_MIN = -100;
const CRAFT_BONUS_MAX = 1000;

function normalizeQty(value) {
  return clamp(Math.floor(Number(value) || 1), 1, 9999);
}

function normalizeBonus(value) {
  return clamp(Math.round((Number(value) || 0) * 10) / 10, CRAFT_BONUS_MIN, CRAFT_BONUS_MAX);
}

function craftMultiplier(recipe) {
  return Math.max(0, 1 + (Number(recipe && recipe.bonus) || 0) / 100);
}

function effectiveNeed(recipe, baseNeed) {
  const base = Math.max(0, Math.floor(Number(baseNeed) || 0));
  if (!base) return 0;
  const qty = normalizeQty(recipe && recipe.qty);
  const mult = craftMultiplier(recipe);
  return Math.max(0, Math.ceil(base * qty * mult - 1e-9));
}

function formatBonus(value) {
  const n = Math.round((Number(value) || 0) * 10) / 10;
  return `${n > 0 ? '+' : ''}${String(n).replace('.', ',')}%`;
}

function formatFactor(value) {
  return (Math.round(Number(value) * 100) / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
}

function baseUnits(recipe) {
  if (!recipe) return 0;
  return (Number(recipe.ether) || 0) + recipe.items.reduce((sum, item) => sum + (Number(item.need) || 0), 0);
}

function craftCalcHTML(recipe, total) {
  const qty = normalizeQty(recipe && recipe.qty);
  const mult = craftMultiplier(recipe);
  const base = baseUnits(recipe);
  const need = total != null ? total : (CK.stats ? CK.stats(recipe).total : 0);
  if (qty === 1 && mult === 1) return `базово ${fmt(base)} ед.`;
  const parts = [`базово ${fmt(base)} ед.`];
  if (qty !== 1) parts.push(`× ${fmt(qty)}`);
  if (mult !== 1) parts.push(`× ${formatFactor(mult)}`);
  return `${parts.join(' ')} → к сбору <b>${fmt(need)} ед.</b>`;
}

function craftMetaText(recipe, s) {
  const stat = s || (CK.stats ? CK.stats(recipe) : { total: 0, rows: 0, doneRows: 0 });
  const positions = recipe.items.length + (recipe.ether > 0 ? 1 : 0);
  const base = baseUnits(recipe);
  const scaled = recipe.qty !== 1 || recipe.bonus !== 0;
  return [
    `${positions} ${plural(positions, 'позиция', 'позиции', 'позиций')}`,
    scaled
      ? `${fmt(stat.total)} ед. (базово ${fmt(base)})`
      : `${fmt(stat.total)} ${plural(stat.total, 'единица', 'единицы', 'единиц')}`,
    recipe.ether > 0
      ? `эфир ${fmt(effectiveNeed(recipe, recipe.ether))}`
      : 'эфир не требуется'
  ].map(esc).join(' · ');
}

  Object.assign(CK, {
    fmt, clamp, pct, uid, plural, CAT_ALIASES, normalizeCat, catInfo, catIcon,
    iconRarity, itemRarity, rarityLabel, rarityBadgeHTML,
    splitName, MAX_RESOURCE, resourceKey, itemKey, etherKey,
    CRAFT_BONUS_MIN, CRAFT_BONUS_MAX, normalizeQty, normalizeBonus,
    craftMultiplier, effectiveNeed, formatBonus, formatFactor, baseUnits,
    craftCalcHTML, craftMetaText
  });
})(window);
