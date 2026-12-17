/* Каталог рецептов: загрузка JSON по редкостям и преобразование в формат импорта. */
(function (global) {
  'use strict';
  const CK = global.EonChecklist = global.EonChecklist || {};

const CATALOG_FILES = [
  { file: 'Wood.json', rarity: 'Д' },
  { file: 'Bronze.json', rarity: 'Б' },
  { file: 'Silver.json', rarity: 'С' },
  { file: 'Gold.json', rarity: 'З' },
  { file: 'Sky.json', rarity: 'Н' }
];

const catalogState = {
  loaded: false,
  loading: false,
  error: '',
  recipes: [],
  tags: [],
  byKey: new Map()
};

function normalizeCatalogRecipe(raw, spec) {
  const num = Math.max(0, Math.floor(Number(raw && raw.num) || 0));
  const type = String((raw && raw.type) || '').trim();
  const title = String((raw && raw.title) || 'Без названия').trim() || 'Без названия';
  const rarity = String((raw && raw.rarity) || spec.rarity || '').trim();
  const ether = Math.max(0, Math.floor(Number(raw && raw.ether) || 0));
  const items = (Array.isArray(raw && raw.items) ? raw.items : []).map((item) => ({
    name: String((item && item.name) || 'Ресурс'),
    cat: CK.normalizeCat ? CK.normalizeCat(item && item.cat) : String((item && item.cat) || 'Other'),
    icon: String((item && item.icon) || 'Leaf_Coin'),
    need: Math.max(0, Math.floor(Number(item && item.need) || 0))
  }));
  return {
    key: `${spec.file}|${num}|${title.toLowerCase()}`,
    file: spec.file,
    num,
    type,
    title,
    rarity,
    ether,
    items
  };
}

function catalogToIncoming(recipe) {
  if (!recipe) return null;
  return {
    num: recipe.num,
    type: recipe.type,
    title: recipe.title,
    rarity: recipe.rarity,
    ether: recipe.ether,
    items: recipe.items.map((item) => ({
      name: item.name,
      cat: item.cat,
      icon: item.icon,
      need: item.need,
      got: 0
    }))
  };
}

function loadCatalog() {
  if (catalogState.loaded) return Promise.resolve(catalogState);
  if (catalogState.loadPromise) return catalogState.loadPromise;

  catalogState.loading = true;
  catalogState.error = '';
  catalogState.loadPromise = Promise.all(CATALOG_FILES.map((spec) => (
    fetch(`data/recipes/${spec.file}`, { cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error(`${spec.file}: ошибка ${response.status}`);
        return response.json();
      })
      .then((data) => {
        const list = Array.isArray(data) ? data : (data && Array.isArray(data.recipes) ? data.recipes : []);
        return list.map((raw) => normalizeCatalogRecipe(raw, spec));
      })
  ))).then((groups) => {
    const recipes = [].concat(...groups);
    recipes.sort((a, b) => a.num - b.num || a.title.localeCompare(b.title, 'ru'));
    const tagSet = new Set();
    recipes.forEach((recipe) => {
      if (recipe.type) tagSet.add(recipe.type);
    });
    catalogState.recipes = recipes;
    catalogState.tags = [...tagSet].sort((a, b) => a.localeCompare(b, 'en'));
    catalogState.byKey = new Map(recipes.map((recipe) => [recipe.key, recipe]));
    catalogState.loaded = true;
    catalogState.loading = false;
    return catalogState;
  }).catch((err) => {
    catalogState.loading = false;
    catalogState.error = err && err.message ? err.message : String(err || 'Не удалось загрузить каталог');
    catalogState.loadPromise = null;
    throw err;
  });

  return catalogState.loadPromise;
}

  Object.assign(CK, {
    CATALOG_FILES, catalogState, loadCatalog, catalogToIncoming
  });
})(window);
