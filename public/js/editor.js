/* Редактор каталога рецептов: разбор текста, слияние с текущими JSON и выгрузка файлов. */
(function (global) {
  'use strict';

  const { $, esc } = global.EonUtil || {};
  const CK = global.EonChecklist;
  if (!$ || !CK || !CK.parseRecipes) {
    console.error('Редактор: не загружены общие модули (util.js, config.js, utils.js, parser.js).');
    return;
  }

  const FILES = [
    { file: 'Wood.json', source: 'Wood.txt', rarity: 'Д', name: 'Дерево' },
    { file: 'Bronze.json', source: 'Bronze.txt', rarity: 'Б', name: 'Бронза' },
    { file: 'Silver.json', source: 'Silver.txt', rarity: 'С', name: 'Серебро' },
    { file: 'Gold.json', source: 'Gold.txt', rarity: 'З', name: 'Золото' },
    { file: 'Sky.json', source: 'Sky.txt', rarity: 'Н', name: 'Небо' }
  ];

  const RARITY_ALIASES = {
    'д': 'Д', 'дерево': 'Д', 'wood': 'Д',
    'б': 'Б', 'бронза': 'Б', 'bronze': 'Б',
    'с': 'С', 'серебро': 'С', 'silver': 'С',
    'з': 'З', 'золото': 'З', 'gold': 'З',
    'н': 'Н', 'небо': 'Н', 'sky': 'Н'
  };

  const DRAFT_KEY = 'eon-recipe-editor-draft-v1';
  const TOKEN_KEY = 'eon-recipe-editor-gh-token-v1';
  const QUEUE_KEY = 'eon-recipe-editor-queue-v1';
  const GH = {
    owner: 'MaJaNames',
    repo: 'LightEon',
    branch: 'main',
    dir: 'public/data/recipes'
  };
  const STATUS_LABELS = {
    new: 'новый',
    update: 'обновится',
    same: 'без изменений',
    skip: 'пропуск'
  };

  const SAMPLE_TEXT = `Рецепт 9001. [Pot] Пример нового рецепта [Д]
:efir: Эфир: 0
:Leaf_Coin:[Herb] Росник дорожный (20)
:Leaf_Coin:[Res] Эссенция эфира (Дерево) (50)

Рецепт 9002. [Inst] Пример бронзового рецепта [Б]
:efir: Эфир: 5
:Bronze_Coin:[Ore] Медная руда (10)
:Bronze_Coin:[Meat] Жилистое мясо зверя (2)

Рецепт 9003. [House] Пример небесного рецепта [Н]
:efir: Эфир: 100
:Sky_Coin:[Core] Ядро существа (Небо) (3)`;

  const state = {
    existing: Object.create(null),
    loaded: false,
    entries: [],
    errors: [],
    warnings: [],
    outputs: null,
    parsedCount: 0,
    dialogText: '',
    gitCommand: '',
    publish: { busy: false, status: '', kind: '', link: '' }
  };

  const el = {
    text: $('#recipeText'),
    queuePanel: $('#queuePanel'),
    queueCount: $('#queueCount'),
    queueList: $('#queueList'),
    queueLoadAll: $('#queueLoadAll'),
    queueClear: $('#queueClear'),
    parseBtn: $('#parseBtn'),
    sampleBtn: $('#sampleBtn'),
    clearBtn: $('#clearBtn'),
    conflictMode: $('#conflictMode'),
    reloadBtn: $('#reloadBtn'),
    jsonFiles: $('#jsonFiles'),
    loadStatus: $('#loadStatus'),
    loadFiles: $('#loadFiles'),
    loadHint: $('#loadHint'),
    resultPanel: $('#resultPanel'),
    summary: $('#summary'),
    notices: $('#notices'),
    preview: $('#preview'),
    togglePreview: $('#togglePreview'),
    exportPanel: $('#exportPanel'),
    exportWarning: $('#exportWarning'),
    fileCards: $('#fileCards'),
    downloadZip: $('#downloadZip'),
    downloadAll: $('#downloadAll'),
    commitMessage: $('#commitMessage'),
    commitCommand: $('#commitCommand'),
    copyCommand: $('#copyCommand'),
    copyGit: $('#copyGit'),
    ghToken: $('#ghToken'),
    toggleToken: $('#toggleToken'),
    rememberToken: $('#rememberToken'),
    publishBtn: $('#publishBtn'),
    publishStatus: $('#publishStatus'),
    jsonDialog: $('#jsonDialog'),
    jsonTitle: $('#jsonTitle'),
    jsonBody: $('#jsonBody'),
    copyDialogJson: $('#copyDialogJson'),
    closeDialog: $('#closeDialog'),
    toast: $('#toast'),
    themeBtn: $('#themeBtn')
  };

  let previewOpen = true;
  let draftTimer = 0;

  /* ---------- Нормализация ---------- */

  function normalizeRarity(raw) {
    const key = String(raw || '').trim().toLowerCase();
    return RARITY_ALIASES[key] || '';
  }

  function specFor(rarity) {
    return FILES.find((spec) => spec.rarity === rarity) || null;
  }

  function normalizeExisting(raw) {
    const items = (Array.isArray(raw && raw.items) ? raw.items : []).map((item) => {
      const cat = String((item && item.cat) || 'Other').trim() || 'Other';
      return {
        name: String((item && item.name) || '').trim(),
        cat,
        icon: String((item && item.icon) || '').trim() || CK.ICON_DEFAULT[cat] || 'Leaf_Coin',
        need: Math.max(0, Math.floor(Number(item && item.need) || 0))
      };
    });
    return {
      num: Math.floor(Number(raw && raw.num) || 0),
      type: String((raw && raw.type) || '').trim(),
      title: String((raw && raw.title) || '').trim(),
      rarity: String((raw && raw.rarity) || '').trim(),
      ether: Math.max(0, Math.floor(Number(raw && raw.ether) || 0)),
      items
    };
  }

  function normalizeParsed(raw) {
    const items = (Array.isArray(raw && raw.items) ? raw.items : []).map((item) => {
      const cat = CK.normalizeCat(item && item.cat);
      return {
        name: String((item && item.name) || '').trim(),
        cat,
        icon: String((item && item.icon) || '').trim() || CK.ICON_DEFAULT[cat] || 'Leaf_Coin',
        need: Math.max(0, Math.floor(Number(item && item.need) || 0))
      };
    }).filter((item) => item.name);
    return {
      num: Math.floor(Number(raw && raw.num) || 0),
      type: String((raw && raw.type) || '').trim(),
      title: String((raw && raw.title) || '').trim(),
      rarity: normalizeRarity(raw && raw.rarity),
      ether: Math.max(0, Math.floor(Number(raw && raw.ether) || 0)),
      items
    };
  }

  function cloneRecipe(recipe) {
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
        need: item.need
      }))
    };
  }

  function normTitle(value) {
    return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function sameTitle(a, b) {
    return normTitle(a) === normTitle(b);
  }

  function sameRecipe(a, b) {
    if (!a || !b) return false;
    if (a.num !== b.num || a.type !== b.type || a.title !== b.title ||
        a.rarity !== b.rarity || a.ether !== b.ether) return false;
    if (a.items.length !== b.items.length) return false;
    for (let i = 0; i < a.items.length; i += 1) {
      const x = a.items[i];
      const y = b.items[i];
      if (x.name !== y.name || x.cat !== y.cat || x.icon !== y.icon || x.need !== y.need) return false;
    }
    return true;
  }

  /* ---------- Загрузка текущего каталога ---------- */

  function normalizeNewlines(text) {
    return String(text || '').replace(/\r\n?/g, '\n');
  }

  function setExisting(spec, payload, rawText) {
    const list = Array.isArray(payload) ? payload : (payload && payload.recipes);
    if (!Array.isArray(list)) throw new Error('нет массива recipes');
    state.existing[spec.file] = {
      payload: Array.isArray(payload) ? {} : payload,
      recipes: list.map(normalizeExisting),
      text: normalizeNewlines(rawText)
    };
  }

  function findSpecForPayload(name, payload) {
    const byName = FILES.find((spec) => spec.file.toLowerCase() === String(name || '').toLowerCase());
    if (byName) return byName;
    const rarity = normalizeRarity(payload && payload.rarity);
    return FILES.find((spec) => spec.rarity === rarity) || null;
  }

  function setLoadStatus(text, kind) {
    el.loadStatus.textContent = text;
    el.loadStatus.className = 'load-status' + (kind ? ' ' + kind : '');
  }

  function renderLoadStatus() {
    el.loadFiles.innerHTML = FILES.map((spec) => {
      const item = state.existing[spec.file];
      const count = item ? item.recipes.length : '—';
      const color = CK.RARITY_COLORS[spec.rarity] || 'var(--muted)';
      return `<span class="load-chip${item ? '' : ' missing'}">` +
        `<span class="rarity" style="--rar:${esc(color)}">${esc(spec.rarity)}</span>` +
        `${esc(spec.file)} <b>${esc(count)}</b></span>`;
    }).join('');

    if (state.loaded) {
      const total = FILES.reduce((sum, spec) => sum + state.existing[spec.file].recipes.length, 0);
      setLoadStatus(`Загружены все пять файлов: ${total} рецептов.`, 'ok');
      el.loadHint.hidden = true;
      el.loadHint.textContent = '';
      return;
    }

    const loadedCount = FILES.filter((spec) => !!state.existing[spec.file]).length;
    setLoadStatus(
      loadedCount ? `Загружено ${loadedCount} из 5 файлов.` : 'Не удалось загрузить текущие JSON.',
      loadedCount ? 'warn' : 'error'
    );
    el.loadHint.hidden = false;
    el.loadHint.textContent = 'Откройте страницу через локальный сервер ' +
      '(python -m http.server 8000 --directory public) или загрузите пять JSON вручную ' +
      'кнопкой «Загрузить JSON». Без текущих файлов новые записи не с чем сверять.';
  }

  async function loadExisting() {
    setLoadStatus('Загрузка текущих файлов…', '');
    const results = await Promise.allSettled(FILES.map(async (spec) => {
      const response = await fetch(`data/recipes/${spec.file}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const rawText = await response.text();
      const payload = JSON.parse(rawText.replace(/^\uFEFF/, ''));
      return { spec, payload, text: rawText };
    }));

    const failed = [];
    results.forEach((result, index) => {
      const spec = FILES[index];
      if (result.status !== 'fulfilled') {
        const reason = result.reason && result.reason.message ? result.reason.message : String(result.reason || '');
        failed.push(`${spec.file}: ${reason}`);
        return;
      }
      try {
        setExisting(spec, result.value.payload, result.value.text);
      } catch (err) {
        failed.push(`${spec.file}: ${err.message}`);
      }
    });

    state.loaded = FILES.every((spec) => !!state.existing[spec.file]);
    renderLoadStatus();
    updatePublishAvailability();
    if (failed.length && !state.loaded) {
      console.warn('Редактор: не удалось загрузить часть каталога:', failed);
    }
    if (state.entries.length) {
      evaluate();
      render();
    }
  }

  async function handleManualFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const failed = [];

    for (const file of files) {
      try {
        const rawText = await file.text();
        const payload = JSON.parse(rawText.replace(/^\uFEFF/, ''));
        const spec = findSpecForPayload(file.name, payload);
        if (!spec) throw new Error('не удалось определить редкость');
        setExisting(spec, payload, rawText);
      } catch (err) {
        failed.push(`${file.name}: ${err.message}`);
      }
    }

    state.loaded = FILES.every((spec) => !!state.existing[spec.file]);
    renderLoadStatus();
    updatePublishAvailability();
    if (failed.length) {
      toast('Не загружено: ' + failed.join('; '));
    } else {
      toast('JSON загружены');
    }
    if (state.entries.length) {
      evaluate();
      render();
    }
  }

  /* ---------- Разбор и проверка ---------- */

  function parseText() {
    const text = el.text.value;
    if (!text.trim()) {
      state.entries = [];
      state.errors = ['Вставьте текст рецептов.'];
      state.warnings = [];
      state.outputs = null;
      state.parsedCount = 0;
      render();
      return;
    }

    const parsed = CK.parseRecipes(text);
    const entries = [];
    const errors = parsed.errors.slice();
    const warnings = [];
    const byTitle = new Map();

    parsed.recipes.forEach((raw) => {
      const recipe = normalizeParsed(raw);
      const label = recipe.num ? `Рецепт ${recipe.num}` : 'Рецепт без номера';

      if (!recipe.num || recipe.num <= 0) {
        errors.push(`${label}: номер должен быть положительным.`);
        return;
      }
      if (!recipe.title) {
        errors.push(`${label}: нет названия.`);
        return;
      }
      if (!recipe.rarity) {
        const rawRarity = String((raw && raw.rarity) || '').trim();
        errors.push(`${label}: ${rawRarity
          ? `неизвестная редкость «${rawRarity}»`
          : 'не указана редкость [Д/Б/С/З/Н]'}.`);
        return;
      }
      const spec = specFor(recipe.rarity);
      if (!spec) {
        errors.push(`${label}: неизвестная редкость «${recipe.rarity}».`);
        return;
      }
      if (!recipe.items.length) {
        warnings.push(`${label}: нет ингредиентов.`);
      }
      if (recipe.items.length < (Array.isArray(raw.items) ? raw.items.length : 0)) {
        warnings.push(`${label}: пропущены ингредиенты без названия.`);
      }

      const titleKey = normTitle(recipe.title);
      const prev = byTitle.get(titleKey);
      if (prev) {
        warnings.push(`${label}: повтор в тексте — оставлена последняя версия.`);
        prev.recipe = recipe;
        prev.spec = spec;
        prev.sourceNum = recipe.num;
        return;
      }

      const entry = { recipe, spec, sourceNum: recipe.num };
      byTitle.set(titleKey, entry);
      entries.push(entry);
    });

    state.entries = entries;
    state.errors = errors;
    state.warnings = warnings;
    state.parsedCount = parsed.recipes.length;
    evaluate();
    render();

    if (entries.length) {
      el.resultPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function buildExistingIndex() {
    const byNum = new Map();
    const byTitle = new Map();
    FILES.forEach((spec) => {
      const item = state.existing[spec.file];
      if (!item) return;
      item.recipes.forEach((recipe) => {
        const hit = { spec, recipe };
        if (!byNum.has(recipe.num)) byNum.set(recipe.num, []);
        byNum.get(recipe.num).push(hit);
        const titleKey = normTitle(recipe.title);
        if (!titleKey) return;
        if (!byTitle.has(titleKey)) byTitle.set(titleKey, []);
        byTitle.get(titleKey).push(hit);
      });
    });
    return { byNum, byTitle };
  }

  function evaluate() {
    const { byNum, byTitle } = buildExistingIndex();
    const mode = el.conflictMode.value;
    const skipExisting = mode === 'new' || mode === 'skip';

    // Сверяем по названию: номер из игры ненадёжен (у скопированного
    // рецепта он может быть равен 1 независимо от реального номера).
    const prepared = state.entries.map((entry) => {
      const sourceNum = entry.sourceNum != null ? entry.sourceNum : entry.recipe.num;
      const titleHits = byTitle.get(normTitle(entry.recipe.title)) || [];
      let match = null;
      if (titleHits.length) {
        match = titleHits.find((hit) => hit.recipe.num === sourceNum)
          || titleHits.find((hit) => hit.spec.file === entry.spec.file)
          || titleHits[0];
      }
      return { entry, sourceNum, match };
    });

    const used = new Set();
    byNum.forEach((hits, num) => { used.add(num); });
    let nextNum = 1;
    used.forEach((num) => { if (num >= nextNum) nextNum = num + 1; });

    const resolvedNums = new Array(prepared.length).fill(0);
    prepared.forEach((item, index) => {
      if (item.match) resolvedNums[index] = item.match.recipe.num;
    });
    // Сначала оставляем свободные номера из текста, затем выдаём следующие.
    prepared.forEach((item, index) => {
      if (item.match) return;
      if (item.sourceNum > 0 && !used.has(item.sourceNum)) {
        resolvedNums[index] = item.sourceNum;
        used.add(item.sourceNum);
      }
    });
    prepared.forEach((item, index) => {
      if (resolvedNums[index]) return;
      while (used.has(nextNum)) nextNum += 1;
      resolvedNums[index] = nextNum;
      used.add(nextNum);
      nextNum += 1;
    });

    state.entries = prepared.map((item, index) => {
      const { entry, sourceNum, match } = item;
      const num = resolvedNums[index];
      const recipe = Object.assign({}, entry.recipe, { num });
      let status = 'new';
      let reason = 'Названия нет в каталоге';
      let old = null;

      if (match) {
        old = match;
        if (skipExisting) {
          status = 'skip';
          reason = 'Уже есть (режим «только новые»)';
        } else if (sameRecipe(match.recipe, recipe)) {
          status = 'same';
          reason = sourceNum !== match.recipe.num
            ? `Данные не изменились; номер ${match.recipe.num} сохранён`
            : 'Данные не изменились';
        } else {
          status = 'update';
          const base = match.spec.file !== entry.spec.file
            ? `Переедет из ${match.spec.file}`
            : 'Данные обновятся';
          reason = sourceNum !== match.recipe.num
            ? `${base}; номер ${match.recipe.num} сохранён`
            : base;
        }
      } else if (sourceNum !== num) {
        const occupied = byNum.get(sourceNum);
        const owner = occupied && occupied[0]
          ? ` («${occupied[0].recipe.title}»)`
          : ' в этом списке';
        reason = `Названия нет в каталоге; номер ${sourceNum} занят${owner}, назначен ${num}`;
      }

      return Object.assign({}, entry, { recipe, sourceNum, status, reason, old });
    });
  }

  /* ---------- Сборка JSON ---------- */

  function buildOutput() {
    const working = Object.create(null);
    FILES.forEach((spec) => {
      const item = state.existing[spec.file];
      working[spec.file] = item ? item.recipes.map(cloneRecipe) : [];
    });

    state.entries.forEach((entry) => {
      if (entry.status !== 'new' && entry.status !== 'update') return;
      FILES.forEach((spec) => {
        working[spec.file] = working[spec.file].filter((recipe) => recipe.num !== entry.recipe.num);
      });
      working[entry.spec.file].push(cloneRecipe(entry.recipe));
    });

    const outputs = Object.create(null);
    FILES.forEach((spec) => {
      const recipes = working[spec.file].slice().sort((a, b) => (
        a.num - b.num || a.title.localeCompare(b.title, 'ru')
      ));
      const base = (state.existing[spec.file] && state.existing[spec.file].payload) || {};
      const payload = {
        version: Number(base.version) || 1,
        source: base.source || spec.source,
        rarity: spec.rarity,
        rarityName: spec.name,
        recipes
      };
      outputs[spec.file] = {
        spec,
        payload,
        text: JSON.stringify(payload, null, 2) + '\n',
        recipes
      };
    });

    FILES.forEach((spec) => {
      const before = (state.existing[spec.file] && state.existing[spec.file].recipes) || [];
      const after = outputs[spec.file].recipes;
      const beforeMap = new Map(before.map((recipe) => [recipe.num, recipe]));
      const afterMap = new Map(after.map((recipe) => [recipe.num, recipe]));
      const stats = {
        before: before.length,
        after: after.length,
        added: 0,
        updated: 0,
        removed: 0,
        unchanged: 0
      };
      after.forEach((recipe) => {
        const old = beforeMap.get(recipe.num);
        if (!old) stats.added += 1;
        else if (!sameRecipe(old, recipe)) stats.updated += 1;
        else stats.unchanged += 1;
      });
      before.forEach((recipe) => {
        if (!afterMap.has(recipe.num)) stats.removed += 1;
      });
      outputs[spec.file].stats = stats;
    });

    return outputs;
  }

  function defaultCommitMessage() {
    let added = 0;
    if (state.outputs) {
      FILES.forEach((spec) => {
        const out = state.outputs[spec.file];
        if (out && out.stats) added += out.stats.added;
      });
    }
    return added ? `Обновление каталога рецептов: +${added}` : 'Обновление каталога рецептов';
  }

  /* ---------- GitHub API ---------- */

  function sha1Hex(bytes) {
    let h0 = 0x67452301;
    let h1 = 0xEFCDAB89;
    let h2 = 0x98BADCFE;
    let h3 = 0x10325476;
    let h4 = 0xC3D2E1F0;
    const len = bytes.length;
    const bitLen = len * 8;
    const total = (((len + 8) >> 6) + 1) << 6;
    const padded = new Uint8Array(total);
    padded.set(bytes);
    padded[len] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(total - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(total - 4, bitLen >>> 0, false);

    const w = new Uint32Array(80);
    for (let offset = 0; offset < total; offset += 64) {
      for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
      for (let i = 16; i < 80; i += 1) {
        const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
        w[i] = (x << 1) | (x >>> 31);
      }

      let a = h0;
      let b = h1;
      let c = h2;
      let d = h3;
      let e = h4;
      for (let i = 0; i < 80; i += 1) {
        let f;
        let k;
        if (i < 20) {
          f = (b & c) | (~b & d);
          k = 0x5A827999;
        } else if (i < 40) {
          f = b ^ c ^ d;
          k = 0x6ED9EBA1;
        } else if (i < 60) {
          f = (b & c) | (b & d) | (c & d);
          k = 0x8F1BBCDC;
        } else {
          f = b ^ c ^ d;
          k = 0xCA62C1D6;
        }
        const temp = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) >>> 0;
        e = d;
        d = c;
        c = ((b << 30) | (b >>> 2)) >>> 0;
        b = a;
        a = temp;
      }
      h0 = (h0 + a) >>> 0;
      h1 = (h1 + b) >>> 0;
      h2 = (h2 + c) >>> 0;
      h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0;
    }

    return [h0, h1, h2, h3, h4]
      .map((value) => value.toString(16).padStart(8, '0'))
      .join('');
  }

  function gitBlobSha(text) {
    const encoder = new TextEncoder();
    const body = encoder.encode(text);
    const header = encoder.encode(`blob ${body.length}\0`);
    const data = new Uint8Array(header.length + body.length);
    data.set(header);
    data.set(body, header.length);
    return sha1Hex(data);
  }

  function makeGhApi(token) {
    return async function api(path, options) {
      const opts = options || {};
      const headers = {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        Authorization: `Bearer ${token}`
      };
      const init = { method: opts.method || 'GET', headers };
      if (opts.body) {
        headers['Content-Type'] = 'application/json';
        init.body = opts.body;
      }

      let response;
      try {
        response = await fetch(`https://api.github.com${path}`, init);
      } catch (err) {
        throw new Error('Нет связи с api.github.com. Проверьте интернет или блокировку запросов.');
      }

      const raw = await response.text();
      let data = null;
      if (raw) {
        try {
          data = JSON.parse(raw);
        } catch (err) {
          data = null;
        }
      }

      if (!response.ok) {
        const detail = data && data.message ? data.message : `HTTP ${response.status}`;
        if (response.status === 401) {
          throw new Error('Токен недействителен или истёк (401).');
        }
        if (response.status === 403) {
          throw new Error(`Доступ запрещён (403): ${detail}. Проверьте права Contents: Read and write.`);
        }
        if (response.status === 404) {
          throw new Error(`Не найдено (404): ${detail}. Проверьте доступ токена к репозиторию.`);
        }
        if (response.status === 422) {
          throw new Error(`GitHub отклонил операцию (422): ${detail}`);
        }
        throw new Error(`${detail} (HTTP ${response.status})`);
      }
      return data;
    };
  }

  function saveToken(token) {
    try {
      localStorage.setItem(TOKEN_KEY, token);
    } catch (err) { /* ignore */ }
  }

  function clearSavedToken() {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch (err) { /* ignore */ }
  }

  function restoreToken() {
    let token = '';
    try {
      token = localStorage.getItem(TOKEN_KEY) || '';
    } catch (err) { /* ignore */ }
    if (token) {
      el.ghToken.value = token;
      el.rememberToken.checked = true;
    }
  }

  function syncTokenStorage() {
    const token = el.ghToken.value.trim();
    if (el.rememberToken.checked && token) saveToken(token);
    else clearSavedToken();
  }

  function renderPublishStatus() {
    const info = state.publish;
    el.publishStatus.className = 'publish-status' + (info.kind ? ' ' + info.kind : '');
    el.publishStatus.innerHTML = esc(info.status) +
      (info.link
        ? ` <a href="${esc(info.link)}" target="_blank" rel="noopener">Открыть коммит</a>`
        : '');
  }

  function setPublishStatus(text, kind, link) {
    state.publish.status = text;
    state.publish.kind = kind || '';
    state.publish.link = link || '';
    renderPublishStatus();
  }

  function updatePublishAvailability() {
    const ready = !!state.outputs && state.loaded && !state.publish.busy;
    el.publishBtn.disabled = !ready;
    el.publishBtn.textContent = state.publish.busy ? 'Публикация…' : 'Опубликовать на GitHub';
    el.publishBtn.title = !state.loaded
      ? 'Сначала загрузите все пять текущих JSON'
      : (!state.outputs ? 'Сначала разберите текст рецептов' : '');
  }

  function applyPublishedOutputs() {
    FILES.forEach((spec) => {
      const out = state.outputs[spec.file];
      setExisting(spec, out.payload, out.text);
    });
    state.loaded = true;
    renderLoadStatus();
    evaluate();
    render();
  }

  async function publishToGitHub() {
    if (state.publish.busy || !state.outputs) return;
    const token = el.ghToken.value.trim();
    if (!token) {
      setPublishStatus('Введите GitHub token.', 'error');
      el.ghToken.focus();
      return;
    }
    if (!state.loaded) {
      setPublishStatus('Сначала загрузите все пять текущих JSON.', 'error');
      return;
    }
    if (state.errors.length && !confirm(
      `В тексте есть ошибки (${state.errors.length}). Рецепты с ошибками не попадут в коммит. Продолжить?`
    )) {
      return;
    }

    const message = el.commitMessage.value.trim() || defaultCommitMessage();
    state.publish.busy = true;
    updatePublishAvailability();
    setPublishStatus('Проверка токена…', 'work');

    try {
      const api = makeGhApi(token);
      const user = await api('/user');
      const login = String((user && user.login) || '');
      if (login.toLowerCase() !== GH.owner.toLowerCase()) {
        throw new Error(`Токен принадлежит «${login || 'неизвестно'}», а публикация разрешена только владельцу «${GH.owner}».`);
      }

      const repo = await api(`/repos/${GH.owner}/${GH.repo}`);
      if (!repo || !repo.permissions || !repo.permissions.push) {
        throw new Error('У токена нет права записи в репозиторий (нужно Contents: Read and write).');
      }

      setPublishStatus('Чтение ветки main…', 'work');
      const ref = await api(`/repos/${GH.owner}/${GH.repo}/git/ref/heads/${GH.branch}`);
      const headSha = ref && ref.object && ref.object.sha;
      if (!headSha) throw new Error('Не удалось получить SHA ветки.');

      const commit = await api(`/repos/${GH.owner}/${GH.repo}/git/commits/${headSha}`);
      const baseTreeSha = commit && commit.tree && commit.tree.sha;
      if (!baseTreeSha) throw new Error('Не удалось получить дерево ветки.');

      const tree = await api(`/repos/${GH.owner}/${GH.repo}/git/trees/${baseTreeSha}?recursive=1`);
      if (tree && tree.truncated) throw new Error('Дерево репозитория слишком большое.');
      const remote = new Map(((tree && tree.tree) || []).map((item) => [item.path, item.sha]));

      // Защита от перезаписи чужих изменений: страница должна быть синхронна с GitHub.
      FILES.forEach((spec) => {
        const path = `${GH.dir}/${spec.file}`;
        const remoteSha = remote.get(path);
        if (!remoteSha) throw new Error(`В репозитории нет файла ${path}.`);
        const existing = state.existing[spec.file];
        if (!existing || typeof existing.text !== 'string') {
          throw new Error(`Текущий ${spec.file} не загружен.`);
        }
        if (gitBlobSha(normalizeNewlines(existing.text)) !== remoteSha) {
          throw new Error(`Файл ${spec.file} на GitHub отличается от загруженного. Нажмите «Перезагрузить» и повторите.`);
        }
      });

      const changed = FILES.filter((spec) => (
        gitBlobSha(state.outputs[spec.file].text) !== remote.get(`${GH.dir}/${spec.file}`)
      ));
      if (!changed.length) {
        setPublishStatus('Изменений нет: файлы на GitHub уже совпадают.', 'ok');
        return;
      }

      setPublishStatus(`Создание blob (${changed.length})…`, 'work');
      const entries = [];
      for (const spec of changed) {
        const path = `${GH.dir}/${spec.file}`;
        const blob = await api(`/repos/${GH.owner}/${GH.repo}/git/blobs`, {
          method: 'POST',
          body: JSON.stringify({ content: state.outputs[spec.file].text, encoding: 'utf-8' })
        });
        if (!blob || !blob.sha) throw new Error(`Не удалось создать blob для ${spec.file}.`);
        entries.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
      }

      setPublishStatus('Создание дерева и коммита…', 'work');
      const newTree = await api(`/repos/${GH.owner}/${GH.repo}/git/trees`, {
        method: 'POST',
        body: JSON.stringify({ base_tree: baseTreeSha, tree: entries })
      });
      if (!newTree || !newTree.sha) throw new Error('Не удалось создать дерево.');

      const newCommit = await api(`/repos/${GH.owner}/${GH.repo}/git/commits`, {
        method: 'POST',
        body: JSON.stringify({ message, tree: newTree.sha, parents: [headSha] })
      });
      if (!newCommit || !newCommit.sha) throw new Error('Не удалось создать коммит.');

      setPublishStatus('Обновление ветки main…', 'work');
      await api(`/repos/${GH.owner}/${GH.repo}/git/refs/heads/${GH.branch}`, {
        method: 'PATCH',
        body: JSON.stringify({ sha: newCommit.sha, force: false })
      });

      if (el.rememberToken.checked) saveToken(token);
      else clearSavedToken();

      applyPublishedOutputs();
      const url = `https://github.com/${GH.owner}/${GH.repo}/commit/${newCommit.sha}`;
      setPublishStatus(
        `Опубликовано: ${newCommit.sha.slice(0, 7)}. GitHub Pages обновится после завершения Actions.`,
        'ok',
        url
      );
      toast('Коммит отправлен на GitHub');
    } catch (err) {
      const text = err && err.message ? err.message : String(err || 'Ошибка публикации');
      setPublishStatus(`Ошибка: ${text}`, 'error');
      toast('Публикация не удалась');
    } finally {
      state.publish.busy = false;
      updatePublishAvailability();
    }
  }

  /* ---------- Отрисовка ---------- */

  function stat(kind, value, label) {
    return `<span class="stat stat-${kind}"><b>${value}</b>${esc(label)}</span>`;
  }

  function statusBadge(entry) {
    const label = STATUS_LABELS[entry.status] || entry.status;
    return `<span class="status status-${entry.status}" title="${esc(entry.reason)}">${esc(label)}</span>`;
  }

  function renderSummary() {
    const counts = { new: 0, update: 0, same: 0, skip: 0 };
    state.entries.forEach((entry) => {
      counts[entry.status] = (counts[entry.status] || 0) + 1;
    });

    const parts = [
      stat('new', counts.new, 'новых'),
      stat('update', counts.update, 'обновится'),
      stat('same', counts.same, 'без изменений'),
      stat('skip', counts.skip, 'пропущено')
    ];
    if (state.errors.length) {
      parts.push(`<span class="stat stat-error"><b>${state.errors.length}</b>ошибок</span>`);
    }
    parts.push(`<span class="stat"><b>${state.parsedCount}</b>в тексте</span>`);
    el.summary.innerHTML = parts.join('');
  }

  function renderNotices() {
    const parts = [];
    if (state.errors.length) {
      parts.push(`<div class="notice error"><b>Ошибки (${state.errors.length})</b><ul>` +
        state.errors.map((message) => `<li>${esc(message)}</li>`).join('') + '</ul></div>');
    }
    if (state.warnings.length) {
      parts.push(`<div class="notice warn"><b>Предупреждения (${state.warnings.length})</b><ul>` +
        state.warnings.map((message) => `<li>${esc(message)}</li>`).join('') + '</ul></div>');
    }
    el.notices.innerHTML = parts.join('');
  }

  function renderPreview() {
    const groups = FILES.map((spec) => {
      const items = state.entries
        .filter((entry) => entry.spec.file === spec.file)
        .sort((a, b) => a.recipe.num - b.recipe.num);
      if (!items.length) return '';

      const color = CK.RARITY_COLORS[spec.rarity] || 'var(--muted)';
      const rows = items.map((entry) => {
        const recipe = entry.recipe;
        const names = recipe.items.slice(0, 3).map((item) => item.name).join(', ');
        const more = recipe.items.length > 3 ? '…' : '';
        const itemsText = `${recipe.items.length} поз.${names ? ` · ${names}${more}` : ''}`;
        return `<tr>
          <td class="num">${recipe.num}</td>
          <td class="type">${esc(recipe.type || '—')}</td>
          <td class="title">${esc(recipe.title)}</td>
          <td class="items">${esc(itemsText)}</td>
          <td class="status-cell">${statusBadge(entry)}</td>
        </tr>`;
      }).join('');

      return `<details class="preview-group"${previewOpen ? ' open' : ''}>
        <summary>
          <span class="rarity" style="--rar:${esc(color)}">${esc(spec.rarity)}</span>
          ${esc(spec.file)}
          <span class="count">${items.length} ${items.length === 1 ? 'рецепт' : 'рецептов'}</span>
        </summary>
        <div class="table-wrap">
          <table>
            <thead><tr><th>№</th><th>Тип</th><th>Название</th><th>Состав</th><th>Статус</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </details>`;
    }).join('');

    el.preview.innerHTML = groups || '<p class="hint">Нет рецептов для распределения.</p>';
  }

  function renderExportWarning() {
    if (!state.loaded) {
      el.exportWarning.innerHTML = '<div class="notice warn"><b>Текущий каталог загружен не полностью</b>' +
        'Файлы будут собраны только из загруженных данных. Если заменить ими ' +
        '<code>public/data/recipes/</code>, незагруженные рецепты могут пропасть. ' +
        'Загрузите все пять JSON или откройте страницу через локальный сервер.</div>';
      return;
    }
    if (state.errors.length) {
      el.exportWarning.innerHTML = '<div class="notice warn"><b>Есть ошибки разбора</b>' +
        'Рецепты с ошибками не попадут в файлы. Проверьте список выше.</div>';
      return;
    }
    el.exportWarning.innerHTML = '';
  }

  function renderFileCards() {
    el.fileCards.innerHTML = FILES.map((spec) => {
      const out = state.outputs[spec.file];
      const stats = out.stats;
      const changed = stats.added || stats.updated || stats.removed;
      const color = CK.RARITY_COLORS[spec.rarity] || 'var(--muted)';
      let badge = 'без изменений';
      if (changed) {
        badge = [
          stats.added ? `+${stats.added}` : '',
          stats.updated ? `~${stats.updated}` : '',
          stats.removed ? `−${stats.removed}` : ''
        ].filter(Boolean).join(' ');
      }
      return `<article class="file-card${changed ? '' : ' is-unchanged'}" data-file="${esc(spec.file)}">
        <div class="file-head">
          <span class="rarity" style="--rar:${esc(color)}">${esc(spec.rarity)}</span>
          <div>
            <h3>${esc(spec.file)}</h3>
            <div class="file-sub">${esc(spec.name)} · ${stats.before} → ${stats.after}</div>
          </div>
          <span class="file-badge">${esc(badge)}</span>
        </div>
        <div class="file-stats">
          <span class="plus">+${stats.added}</span>
          <span class="upd">~${stats.updated}</span>
          <span class="minus">−${stats.removed}</span>
          <span>=${stats.unchanged}</span>
        </div>
        <div class="file-actions">
          <button class="btn" type="button" data-action="download">Скачать</button>
          <button class="btn ghost" type="button" data-action="copy">Копировать</button>
          <button class="btn ghost" type="button" data-action="view">JSON</button>
        </div>
      </article>`;
    }).join('');
  }

  function renderCommit() {
    const autoMessage = defaultCommitMessage();

    if (!el.commitMessage.value || el.commitMessage.dataset.auto === '1') {
      el.commitMessage.value = autoMessage;
      el.commitMessage.dataset.auto = '1';
    }

    const message = el.commitMessage.value.trim() || autoMessage;
    const quoted = message.replace(/'/g, "''");
    el.commitCommand.textContent =
      `powershell -NoProfile -ExecutionPolicy Bypass -File .\\tools\\commit_recipes.ps1 -Message '${quoted}'`;

    state.gitCommand = [
      'git add ' + FILES.map((spec) => `public/data/recipes/${spec.file}`).join(' '),
      `git commit -m '${quoted}'`,
      'git push origin main'
    ].join('\n');
  }

  function render() {
    const hasEntries = state.entries.length > 0;
    const hasMessages = state.errors.length > 0 || state.warnings.length > 0;

    if (!hasEntries && !hasMessages) {
      el.resultPanel.classList.add('hidden');
      el.exportPanel.classList.add('hidden');
      updatePublishAvailability();
      return;
    }

    el.resultPanel.classList.remove('hidden');
    renderSummary();
    renderNotices();
    renderPreview();

    if (hasEntries) {
      state.outputs = buildOutput();
      el.exportPanel.classList.remove('hidden');
      renderExportWarning();
      renderFileCards();
      renderCommit();
    } else {
      state.outputs = null;
      el.exportPanel.classList.add('hidden');
    }
    updatePublishAvailability();
  }

  /* ---------- Скачивание и копирование ---------- */

  function downloadBlob(name, blob) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function downloadText(name, text) {
    downloadBlob(name, new Blob([text], { type: 'application/json;charset=utf-8' }));
  }

  function timestamp() {
    const date = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_` +
      `${pad(date.getHours())}-${pad(date.getMinutes())}`;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function downloadAll() {
    if (!state.outputs) return;
    if (!state.loaded && !confirm('Текущий каталог загружен не полностью. Незагруженные рецепты могут пропасть. Продолжить?')) {
      return;
    }
    for (const spec of FILES) {
      downloadText(spec.file, state.outputs[spec.file].text);
      await sleep(300);
    }
    toast('Скачивание пяти файлов запущено');
  }

  function downloadZip() {
    if (!state.outputs) return;
    if (!state.loaded && !confirm('Текущий каталог загружен не полностью. Незагруженные рецепты могут пропасть. Продолжить?')) {
      return;
    }
    const files = FILES.map((spec) => ({ name: spec.file, text: state.outputs[spec.file].text }));
    downloadBlob(`recipes-${timestamp()}.zip`, makeZip(files));
    toast('ZIP скачан');
  }

  async function copyText(text, message) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    toast(message || 'Скопировано');
  }

  function toast(message) {
    el.toast.textContent = message;
    el.toast.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.toast.classList.remove('show'), 2600);
  }

  function showJson(file, text) {
    state.dialogText = text;
    el.jsonTitle.textContent = file;
    el.jsonBody.textContent = text;
    if (typeof el.jsonDialog.showModal === 'function') {
      el.jsonDialog.showModal();
    } else {
      el.jsonDialog.setAttribute('open', '');
    }
  }

  /* ---------- ZIP (без сжатия) ---------- */

  const CRC_TABLE = (function () {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let value = i;
      for (let bit = 0; bit < 8; bit += 1) {
        value = (value & 1) ? (0xEDB88320 ^ (value >>> 1)) : (value >>> 1);
      }
      table[i] = value >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i += 1) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function dosDateTime(date) {
    const time = ((date.getHours() & 31) << 11) |
      ((date.getMinutes() & 63) << 5) |
      (Math.floor(date.getSeconds() / 2) & 31);
    const day = (((date.getFullYear() - 1980) & 127) << 9) |
      (((date.getMonth() + 1) & 15) << 5) |
      (date.getDate() & 31);
    return { time, date: day };
  }

  function makeZip(files) {
    const encoder = new TextEncoder();
    const stamp = dosDateTime(new Date());
    const chunks = [];
    const central = [];
    let offset = 0;

    files.forEach((file) => {
      const name = encoder.encode(file.name);
      const data = encoder.encode(file.text);
      const crc = crc32(data);

      const local = new Uint8Array(30 + name.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, stamp.time, true);
      lv.setUint16(12, stamp.date, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, name.length, true);
      lv.setUint16(28, 0, true);
      local.set(name, 30);
      chunks.push(local, data);

      const header = new Uint8Array(46 + name.length);
      const cv = new DataView(header.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, stamp.time, true);
      cv.setUint16(14, stamp.date, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      header.set(name, 46);
      central.push(header);

      offset += local.length + data.length;
    });

    const centralSize = central.reduce((sum, item) => sum + item.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return new Blob(chunks.concat(central, [end]), { type: 'application/zip' });
  }

  /* ---------- Очередь изменений из чек-листа ---------- */

  function readQueue() {
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : (parsed && parsed.items);
      if (!Array.isArray(list)) return [];
      return list.map((item) => {
        if (!item || typeof item !== 'object') return null;
        const text = String(item.text || '').trim();
        if (!text) return null;
        return {
          id: String(item.id || '').trim(),
          num: Math.max(0, Math.floor(Number(item.num) || 0)),
          type: String(item.type || '').trim(),
          rarity: String(item.rarity || '').trim(),
          title: String(item.title || '').trim() || 'Без названия',
          displayTitle: String(item.displayTitle || '').trim(),
          modified: !!item.modified,
          text,
          queuedAt: Number(item.queuedAt) || 0
        };
      }).filter(Boolean).slice(0, 200);
    } catch (err) {
      return [];
    }
  }

  function writeQueue(list) {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(Array.isArray(list) ? list.slice(0, 200) : []));
      return true;
    } catch (err) {
      console.warn('Редактор: не удалось сохранить очередь', err);
      return false;
    }
  }

  function queueEntryKey(entry) {
    return entry.id || `${entry.queuedAt}|${entry.num}|${entry.title}|${entry.text}`;
  }

  function renderQueue() {
    if (!el.queuePanel) return;
    const queue = readQueue();
    el.queuePanel.classList.toggle('hidden', !queue.length);
    if (el.queueCount) el.queueCount.textContent = String(queue.length);
    if (!el.queueList) return;
    if (!queue.length) {
      el.queueList.innerHTML = '';
      return;
    }
    el.queueList.innerHTML = queue.map((entry, index) => {
      const color = CK.RARITY_COLORS[entry.rarity] || 'var(--muted)';
      const marker = entry.displayTitle && entry.displayTitle !== entry.title
        ? ` · в чек-листе: ${entry.displayTitle}`
        : '';
      return `<div class="queue-item">
        <span class="rarity" style="--rar:${esc(color)}" title="Редкость">${esc(entry.rarity || '?')}</span>
        <div class="queue-main">
          <div class="queue-title">${esc(entry.title || 'Без названия')}</div>
          <div class="queue-meta">№${esc(entry.num || '—')} · ${esc(entry.type || '—')}${esc(marker)}</div>
        </div>
        <div class="queue-actions">
          <button class="btn" type="button" data-queue-add="${index}">В текст</button>
          <button class="btn ghost" type="button" data-queue-remove="${index}" aria-label="Убрать из очереди">✕</button>
        </div>
      </div>`;
    }).join('');
  }

  function consumeQueue(entries) {
    const items = (Array.isArray(entries) ? entries : []).filter((entry) => entry && String(entry.text || '').trim());
    if (!items.length) return 0;
    const keys = new Set(items.map(queueEntryKey));
    writeQueue(readQueue().filter((entry) => !keys.has(queueEntryKey(entry))));
    const chunk = items.map((entry) => String(entry.text).trim()).join('\n\n');
    const current = el.text.value.trim();
    el.text.value = current ? `${current}\n\n${chunk}` : chunk;
    try {
      localStorage.setItem(DRAFT_KEY, el.text.value);
    } catch (err) { /* ignore */ }
    renderQueue();
    parseText();
    toast(`Из очереди в текст: ${items.length} ${items.length === 1 ? 'рецепт' : 'рецептов'}`);
    return items.length;
  }

  function maybeLoadQueueFromUrl() {
    renderQueue();
    let wanted = false;
    try {
      wanted = new URLSearchParams(location.search).get('queue') === '1';
    } catch (err) { /* ignore */ }
    if (!wanted) return;
    const queue = readQueue();
    if (!queue.length) return;
    if (el.text.value.trim() && !window.confirm('Добавить рецепты из очереди в текущий текст?')) {
      renderQueue();
      return;
    }
    consumeQueue(queue);
    try {
      const url = new URL(location.href);
      url.searchParams.delete('queue');
      history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch (err) { /* ignore */ }
  }

  /* ---------- События ---------- */

  function saveDraftSoon() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, el.text.value);
      } catch (err) { /* localStorage может быть недоступен */ }
    }, 300);
  }

  function clearAll() {
    if (el.text.value.trim() && !confirm('Очистить вставленный текст?')) return;
    el.text.value = '';
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch (err) { /* ignore */ }
    state.entries = [];
    state.errors = [];
    state.warnings = [];
    state.outputs = null;
    state.parsedCount = 0;
    el.resultPanel.classList.add('hidden');
    el.exportPanel.classList.add('hidden');
    el.text.focus();
  }

  function togglePreview() {
    previewOpen = !previewOpen;
    Array.from(el.preview.querySelectorAll('details')).forEach((item) => {
      item.open = previewOpen;
    });
    el.togglePreview.textContent = previewOpen ? 'Свернуть всё' : 'Развернуть всё';
  }

  function bindEvents() {
    el.parseBtn.addEventListener('click', parseText);
    el.sampleBtn.addEventListener('click', () => {
      el.text.value = SAMPLE_TEXT;
      saveDraftSoon();
      parseText();
    });
    el.clearBtn.addEventListener('click', clearAll);
    el.reloadBtn.addEventListener('click', loadExisting);
    el.togglePreview.addEventListener('click', togglePreview);

    if (el.queueLoadAll) {
      el.queueLoadAll.addEventListener('click', () => {
        const queue = readQueue();
        if (!queue.length) return;
        consumeQueue(queue);
      });
    }
    if (el.queueClear) {
      el.queueClear.addEventListener('click', () => {
        if (!readQueue().length) return;
        if (!window.confirm('Очистить очередь изменений из чек-листа?')) return;
        writeQueue([]);
        renderQueue();
        toast('Очередь очищена');
      });
    }
    if (el.queueList) {
      el.queueList.addEventListener('click', (event) => {
        const queue = readQueue();
        const addBtn = event.target.closest('[data-queue-add]');
        if (addBtn) {
          const index = Number(addBtn.dataset.queueAdd);
          if (Number.isInteger(index) && queue[index]) consumeQueue([queue[index]]);
          return;
        }
        const removeBtn = event.target.closest('[data-queue-remove]');
        if (removeBtn) {
          const index = Number(removeBtn.dataset.queueRemove);
          if (!Number.isInteger(index) || !queue[index]) return;
          queue.splice(index, 1);
          writeQueue(queue);
          renderQueue();
        }
      });
    }
    el.downloadZip.addEventListener('click', downloadZip);
    el.downloadAll.addEventListener('click', downloadAll);

    el.jsonFiles.addEventListener('change', async () => {
      await handleManualFiles(el.jsonFiles.files);
      el.jsonFiles.value = '';
    });

    el.conflictMode.addEventListener('change', () => {
      if (!state.entries.length) return;
      evaluate();
      render();
    });

    el.text.addEventListener('input', saveDraftSoon);
    el.text.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        parseText();
      }
    });

    el.fileCards.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      const card = button.closest('[data-file]');
      const file = card && card.dataset.file;
      const output = file && state.outputs && state.outputs[file];
      if (!output) return;
      const action = button.dataset.action;
      if (action === 'download') downloadText(file, output.text);
      if (action === 'copy') copyText(output.text, `${file} скопирован`);
      if (action === 'view') showJson(file, output.text);
    });

    el.toggleToken.addEventListener('click', () => {
      const hidden = el.ghToken.type === 'password';
      el.ghToken.type = hidden ? 'text' : 'password';
      el.toggleToken.textContent = hidden ? 'Скрыть' : 'Показать';
    });
    el.rememberToken.addEventListener('change', () => {
      syncTokenStorage();
      toast(el.rememberToken.checked ? 'Токен сохранён в этом браузере' : 'Сохранённый токен удалён');
    });
    el.ghToken.addEventListener('change', () => {
      if (el.rememberToken.checked) syncTokenStorage();
    });
    el.ghToken.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        publishToGitHub();
      }
    });
    el.publishBtn.addEventListener('click', publishToGitHub);

    el.commitMessage.addEventListener('input', () => {
      el.commitMessage.dataset.auto = '0';
      if (state.outputs) renderCommit();
    });
    el.copyCommand.addEventListener('click', () => {
      copyText(el.commitCommand.textContent, 'Команда скопирована');
    });
    el.copyGit.addEventListener('click', () => {
      copyText(state.gitCommand, 'git-команды скопированы');
    });

    el.copyDialogJson.addEventListener('click', () => {
      copyText(state.dialogText, 'JSON скопирован');
    });
    el.closeDialog.addEventListener('click', () => {
      if (typeof el.jsonDialog.close === 'function') el.jsonDialog.close();
      else el.jsonDialog.removeAttribute('open');
    });
  }

  function init() {
    let draft = '';
    try {
      draft = localStorage.getItem(DRAFT_KEY) || '';
    } catch (err) { /* ignore */ }
    if (draft) el.text.value = draft;

    if (global.EonTheme) global.EonTheme.bindToggle(el.themeBtn);
    restoreToken();
    bindEvents();
    renderPublishStatus();
    updatePublishAvailability();
    renderQueue();
    loadExisting().then(() => maybeLoadQueueFromUrl());
  }

  // Небольшой отладочный интерфейс: пригодится для проверки ZIP и сборки из консоли.
  global.EonRecipeEditor = {
    state,
    parseText,
    buildOutput,
    makeZip,
    loadExisting,
    gitBlobSha,
    publishToGitHub
  };

  init();
})(window);
