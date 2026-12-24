/* Константы чек-листа: категории, редкости, иконки, пример рецептов. */
(function (global) {
  'use strict';
  const CK = global.EonChecklist = global.EonChecklist || {};

const STORAGE_KEY = 'eon-recipe-checklist-v1';
const EDITED_TITLE = 'ИЗМЕНЁННЫЙ';

const DEMO_TEXT = `Рецепт 484. [Inst] Набор земледельца I [Д]
:efir: Эфир: 0
:Leaf_Coin:[Res] Эссенция эфира (Дерево) (30)
:Leaf_Coin:[Core] Ядро существа (Дерево) (3)
:Leaf_Coin:[Meat] Жесткая вырезка дичи (4)
:Leaf_Coin:[Res] Грубая звериная шкура (10)
:Leaf_Coin:[Res] Полая звериная кость (20)
:Leaf_Coin:[Meat] Жилистое мясо зверя (2)

Рецепт 509. [House] Заготовка для факториума [Д]
:efir: Эфир: 0
:Leaf_Coin:[Res] Эссенция эфира (Дерево) (200)
:Leaf_Coin:[Res] Грубая звериная шкура (200)
:Leaf_Coin:[Core] Ядро существа (Дерево) (20)
:Leaf_Coin:[Ore] Феррум (200)
:Leaf_Coin:[Fish] Речной вьюн (20)
:Leaf_Coin:[Meat] Жесткая вырезка дичи (20)`;

const CATS = {
  Res:   { label: 'Ресурс',    color: '#5f9367' },
  Core:  { label: 'Ядро',      color: '#8266b3' },
  Meat:  { label: 'Мясо',      color: '#b06a52' },
  Ore:   { label: 'Руда',      color: '#5f7f9e' },
  Fish:  { label: 'Рыба',      color: '#4a8fae' },
  Herb:  { label: 'Растение',  color: '#5f9b58' },
  Wood:  { label: 'Дерево',    color: '#9a7440' },
  Cloth: { label: 'Ткань',     color: '#9a6690' },
  Ether: { label: 'Эфир',      color: '#b88324' },
  Other: { label: 'Прочее',    color: '#8a8276' }
};

const RARITY = { 'Д': 'Дерево', 'Б': 'Бронза', 'С': 'Серебро', 'З': 'Золото', 'Н': 'Небо' };

// Редкость ресурса определяется по эмодзи-монете перед категорией в строке рецепта.
const RARITY_BY_ICON = {
  Leaf_Coin: 'Д',
  Bronze_Coin: 'Б',
  Silver_Coin: 'С',
  Gold_Coin: 'З',
  Sky_Coin: 'Н'
};

const RARITY_COLORS = {
  'Д': '#5f9367',
  'Б': '#b07a45',
  'С': '#808b99',
  'З': '#c0912f',
  'Н': '#4a8fae'
};

const ICONS = {
  Res: '<path d="M20 4C11 4 4 11 4 20c9 0 16-7 16-16Z"/><path d="M4 20 13 11"/>',
  Core: '<circle cx="12" cy="12" r="6"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  Meat: '<ellipse cx="10.5" cy="13.5" rx="6" ry="5"/><circle cx="17.5" cy="6.5" r="3"/><path d="m14.5 9.5 3-3"/>',
  Ore: '<path d="m12 3 7 5v8l-7 5-7-5V8l7-5Z"/><path d="M5 8h14M12 3v18"/>',
  Fish: '<path d="M3 12c4-6 10-6 14-3l4-3v12l-4-3c-4 3-10 3-14-3Z"/><circle cx="8" cy="11" r="1" fill="currentColor" stroke="none"/>',
  Herb: '<path d="M12 21V9"/><path d="M12 12C7 12 5 9 4 5c4 0 7 2 8 7Z"/><path d="M12 15c5 0 7-3 8-7-4 0-7 2-8 7Z"/>',
  Wood: '<rect x="6" y="6" width="12" height="12" rx="3"/><circle cx="12" cy="12" r="3"/><path d="m6 6 3 3M18 18l-3-3"/>',
  Cloth: '<path d="M4 6h16v12H4z"/><path d="M4 10h16M8 6v12M16 6v12"/>',
  Ether: '<path d="m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3Z"/>',
  Other: '<circle cx="12" cy="12" r="7"/><path d="M12 8v8M8 12h8"/>'
};

const ICON_DEFAULT = {
  Res: 'Leaf_Coin', Core: 'Leaf_Coin', Meat: 'Leaf_Coin', Ore: 'Leaf_Coin',
  Fish: 'Leaf_Coin', Herb: 'Leaf_Coin', Wood: 'Leaf_Coin', Cloth: 'Leaf_Coin',
  Ether: 'efir', Other: 'Leaf_Coin'
};

  Object.assign(CK, {
    STORAGE_KEY, EDITED_TITLE, DEMO_TEXT, CATS, RARITY, RARITY_BY_ICON, RARITY_COLORS, ICONS, ICON_DEFAULT
  });
})(window);
