/* Калькулятор инкубации: перевод эссенций и ядер в инкубационный потенциал (ИП). */
(function (global) {
  'use strict';

  // ess — ИП за 100 эссенций, core — ИП за 10 ядер (исправленные значения).
  // minIp / baseChance / bonus / capChance / time — параметры цели из методички.
  const RARITIES = [
    { id: 'Wood',   name: 'Дерево', color: '#5f9367', ess: 1,  core: 3,  minIp: 5,  baseChance: 100, bonus: 0,    capChance: 100, time: '24 часа' },
    { id: 'Bronze', name: 'Бронза', color: '#b07a45', ess: 2,  core: 6,  minIp: 10, baseChance: 20,  bonus: 5,    capChance: 80,  time: '48 часов' },
    { id: 'Silver', name: 'Серебро', color: '#808b99', ess: 4,  core: 12, minIp: 20, baseChance: 15,  bonus: 2,    capChance: 55,  time: '72 часа' },
    { id: 'Gold',   name: 'Золото', color: '#c0912f', ess: 7,  core: 21, minIp: 35, baseChance: 8,   bonus: 1,    capChance: 30,  time: '120 часов' },
    { id: 'Sky',    name: 'Небо',   color: '#4a8fae', ess: 12, core: 36, minIp: 60, baseChance: 3,   bonus: 0.25, capChance: 12,  time: '168 часов' }
  ];

  // Лимиты считаются отдельно по каждому типу материала, а не суммой по разным редкостям.
  const LIMITS = {
    cores: { min: 10, max: 30 },
    ess:   { min: 200, max: 600 }
  };

  const STORAGE_KEY = 'eon-incubation-v1';
  const CHECKLIST_KEY = 'eon-recipe-checklist-v1';
  const RARITY_CODES = { Wood: 'Д', Bronze: 'Б', Silver: 'С', Gold: 'З', Sky: 'Н' };

  const state = {
    target: 'Wood',
    amounts: {}
  };
  RARITIES.forEach((rarity) => { state.amounts[rarity.id] = { ess: '', cores: '' }; });

  const picker = document.getElementById('rarityPicker');
  const rowsEl = document.getElementById('materialRows');
  const hintEl = document.getElementById('allowedHint');
  const totalIpEl = document.getElementById('totalIp');
  const totalExactEl = document.getElementById('totalExact');
  const chanceValueEl = document.getElementById('chanceValue');
  const chanceDetailEl = document.getElementById('chanceDetail');
  const chanceAdviceEl = document.getElementById('chanceAdvice');
  const limitsEl = document.getElementById('limitsInfo');
  const resetBtn = document.getElementById('resetBtn');
  const invFillBtn = document.getElementById('invFillBtn');
  const invFillNote = document.getElementById('invFillNote');

  function rarityIndex(id) {
    return RARITIES.findIndex((rarity) => rarity.id === id);
  }

  function uniqueId(prefix, rarity) {
    return prefix + '-' + rarity.id;
  }

  function sanitizeAmountInput(value) {
    return String(value == null ? '' : value).replace(/\s+/g, '').slice(0, 30);
  }

  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      return data && typeof data === 'object' ? data : null;
    } catch (err) {
      return null;
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: 1,
        target: state.target,
        amounts: state.amounts
      }));
    } catch (err) { /* localStorage может быть недоступен */ }
  }

  function applySaved() {
    const saved = loadSaved();
    if (!saved) return;
    if (rarityIndex(saved.target) >= 0) state.target = saved.target;
    const amounts = saved.amounts && typeof saved.amounts === 'object' ? saved.amounts : {};
    RARITIES.forEach((rarity) => {
      const src = amounts[rarity.id];
      if (!src || typeof src !== 'object') return;
      state.amounts[rarity.id] = {
        ess: sanitizeAmountInput(src.ess),
        cores: sanitizeAmountInput(src.cores)
      };
    });
  }

  function syncRarityPicker() {
    picker.querySelectorAll('.rarity-btn').forEach((btn) => {
      const active = btn.dataset.rarity === state.target;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });
  }

  function parseAmount(raw) {
    const text = String(raw == null ? '' : raw).trim().replace(/\s+/g, '').replace(',', '.');
    if (!text) return { value: 0, valid: true };
    const number = Number(text);
    if (!Number.isFinite(number) || number < 0) return { value: 0, valid: false };
    return { value: number, valid: true };
  }

  function formatNumber(value, maxDigits) {
    const digits = typeof maxDigits === 'number' ? maxDigits : 2;
    if (!Number.isFinite(value)) return '0';
    const factor = Math.pow(10, digits);
    const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
    return rounded.toLocaleString('ru-RU', { maximumFractionDigits: digits });
  }

  // Округляем вверх до сотых, чтобы подсказка гарантированно покрывала нехватку ИП.
  function formatMaterialAmount(value) {
    return formatNumber(Math.ceil(value * 100 - 1e-9) / 100, 2);
  }

  function allowedMaterials() {
    const index = rarityIndex(state.target);
    const list = [{ rarity: RARITIES[index], factor: 1 }];
    if (index > 0) list.push({ rarity: RARITIES[index - 1], factor: 0.5 });
    return list;
  }

  function buildRows() {
    const items = allowedMaterials().map(({ rarity, factor }) => {
      const badge = factor === 1
        ? 'Целевая редкость · полный ИП'
        : 'На ступень ниже · половина ИП';
      const data = state.amounts[rarity.id];
      const essId = uniqueId('ess', rarity);
      const coreId = uniqueId('core', rarity);
      return `<article class="mat-row" data-rarity="${rarity.id}" data-factor="${factor}">
        <div class="mat-head">
          <div class="mat-name"><span class="rarity-dot" style="background:${rarity.color}"></span>${rarity.name}</div>
          <span class="mat-badge">${badge}</span>
        </div>
        <div class="mat-grid">
          <label class="field" for="${essId}">
            <span>Эссенции, шт.</span>
            <input class="mat-input" id="${essId}" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="0" data-kind="ess" value="${escapeAttr(data.ess)}">
          </label>
          <label class="field" for="${coreId}">
            <span>Ядра, шт.</span>
            <input class="mat-input" id="${coreId}" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="0" data-kind="cores" value="${escapeAttr(data.cores)}">
          </label>
        </div>
        <div class="mat-result" data-result></div>
        <div class="mat-limit" data-limit></div>
      </article>`;
    }).join('');
    rowsEl.innerHTML = items;

    const target = RARITIES[rarityIndex(state.target)];
    hintEl.textContent = target.id === 'Wood'
      ? 'Для древесной цели доступны только древесные материалы.'
      : `Доступны материалы: ${target.name} (полный ИП) и ${RARITIES[rarityIndex(state.target) - 1].name} (×0,5).`;
  }

  function escapeAttr(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function outsideLimit(value, limit) {
    return value > 0 && (value < limit.min || value > limit.max);
  }

  function recalculate() {
    let exactTotal = 0;
    let hasInvalid = false;
    let hasLimitIssue = false;
    let hasAny = false;
    let hasTargetAny = false;

    rowsEl.querySelectorAll('.mat-row').forEach((row) => {
      const rarity = RARITIES[rarityIndex(row.dataset.rarity)];
      const factor = Number(row.dataset.factor) || 1;
      const essInput = row.querySelector('[data-kind="ess"]');
      const coresInput = row.querySelector('[data-kind="cores"]');
      const ess = parseAmount(essInput.value);
      const cores = parseAmount(coresInput.value);

      essInput.classList.toggle('is-invalid', !ess.valid);
      coresInput.classList.toggle('is-invalid', !cores.valid);
      if (!ess.valid || !cores.valid) hasInvalid = true;
      if (ess.value > 0 || cores.value > 0) {
        hasAny = true;
        if (factor === 1) hasTargetAny = true;
      }

      const essIp = ess.value / 100 * rarity.ess * factor;
      const coreIp = cores.value / 10 * rarity.core * factor;
      const rowIp = essIp + coreIp;
      exactTotal += rowIp;

      const resultEl = row.querySelector('[data-result]');
      resultEl.innerHTML = `Эссенции: <b>${formatNumber(essIp)}</b> ИП · Ядра: <b>${formatNumber(coreIp)}</b> ИП · Всего: <b>${formatNumber(rowIp)}</b> ИП`;

      const warnings = [];
      // Лимиты действуют только на материалы целевой редкости:
      // у ресурсов на ступень ниже минимума и максимума нет.
      if (factor === 1) {
        if (outsideLimit(ess.value, LIMITS.ess)) {
          warnings.push(`эссенции: ${formatNumber(ess.value)} (нужно ${LIMITS.ess.min}–${LIMITS.ess.max})`);
        }
        if (outsideLimit(cores.value, LIMITS.cores)) {
          warnings.push(`ядра: ${formatNumber(cores.value)} (нужно ${LIMITS.cores.min}–${LIMITS.cores.max})`);
        }
      }
      if (warnings.length) hasLimitIssue = true;
      row.querySelector('[data-limit]').textContent = warnings.length
        ? `Вне лимита для этого типа — ${warnings.join('; ')}`
        : (factor !== 1 && (ess.value > 0 || cores.value > 0) ? 'Без минимума и максимума' : '');
    });

    const roundedTotal = Math.round(exactTotal + Number.EPSILON);
    totalIpEl.textContent = formatNumber(roundedTotal, 0);
    if (Math.abs(exactTotal - roundedTotal) > 1e-9) {
      totalExactEl.textContent = `Точно: ${formatNumber(exactTotal)} ИП → округлено до ${formatNumber(roundedTotal, 0)}`;
    } else if (exactTotal > 0) {
      totalExactEl.textContent = `Точно: ${formatNumber(exactTotal)} ИП`;
    } else {
      totalExactEl.textContent = '';
    }

    renderChance(roundedTotal);
    renderLimits(hasInvalid, hasLimitIssue, hasAny, hasTargetAny);
  }

  function materialsNeededText(target, needIp) {
    const ess = needIp / (target.ess / 100);
    const cores = needIp / (target.core / 10);
    return `${formatMaterialAmount(ess)} эссенций или ${formatMaterialAmount(cores)} ядер «${target.name}»`;
  }

  function renderAdvice(ip, target) {
    if (!chanceAdviceEl) return;
    const hasBonus = target.bonus > 0;
    const capIp = hasBonus
      ? target.minIp + (target.capChance - target.baseChance) / target.bonus
      : target.minIp;
    let text = '';
    if (ip < target.minIp) {
      const missing = target.minIp - ip;
      text = `До минимума (${formatNumber(target.minIp, 0)} ИП) не хватает ${formatNumber(missing, 2)} ИП — это примерно ${materialsNeededText(target, missing)}.`;
    } else if (hasBonus) {
      if (ip < capIp - 1e-9) {
        const missing = capIp - ip;
        text = `До максимального шанса (${formatNumber(target.capChance, 0)}%) не хватает ${formatNumber(missing, 2)} ИП — это примерно ${materialsNeededText(target, missing)}.`;
      } else {
        text = `Шанс на максимуме (${formatNumber(target.capChance, 0)}%): лишний ИП его не увеличивает.`;
      }
    } else {
      text = `Шанс на максимуме (${formatNumber(target.capChance, 0)}%).`;
    }
    chanceAdviceEl.textContent = text;
  }

  function renderChance(ip) {
    const target = RARITIES[rarityIndex(state.target)];
    if (ip < target.minIp) {
      chanceValueEl.textContent = '—';
      chanceDetailEl.textContent = ip > 0
        ? `Цель «${target.name}»: нужно минимум ${target.minIp} ИП (не хватает ${formatNumber(target.minIp - ip, 0)})`
        : `Цель «${target.name}»: минимум ${target.minIp} ИП`;
      renderAdvice(ip, target);
      return;
    }
    const rawChance = target.baseChance + target.bonus * Math.max(0, ip - target.minIp);
    const chance = Math.min(target.capChance, rawChance);
    chanceValueEl.textContent = `${formatNumber(chance)}%`;
    let detail;
    if (target.bonus > 0) {
      detail = `${target.baseChance}%`;
      if (ip > target.minIp) {
        detail += ` + (${formatNumber(ip, 0)} − ${target.minIp}) × ${formatNumber(target.bonus)} п.п.`;
      }
      if (rawChance > target.capChance) detail += ` = ${formatNumber(rawChance)}%, но не выше ${target.capChance}%`;
      else detail += ` = ${formatNumber(chance)}%`;
      detail += ` · Время: ${target.time}`;
    } else {
      detail = `Время: ${target.time}`;
    }
    chanceDetailEl.textContent = detail;
    renderAdvice(ip, target);
  }

  function renderLimits(hasInvalid, hasLimitIssue, hasAny, hasTargetAny) {
    let status = '';
    if (hasInvalid) {
      status = '<span class="limit-warn">Проверьте введённые значения: нужны неотрицательные числа.</span>';
    } else if (hasLimitIssue) {
      status = '<span class="limit-warn">Есть значения вне лимитов для целевой редкости.</span>';
    } else if (hasTargetAny) {
      status = '<span class="limit-ok">В пределах лимитов.</span>';
    } else if (hasAny) {
      status = '<span class="limit-ok">Для ресурсов на ступень ниже лимитов нет.</span>';
    }
    limitsEl.innerHTML =
      `<span class="limit-item">Для целевой редкости: эссенции <b>${LIMITS.ess.min}–${LIMITS.ess.max}</b>, ядра <b>${LIMITS.cores.min}–${LIMITS.cores.max}</b>. Ресурсы на ступень ниже — без минимума и максимума</span>` +
      status;
  }

  function setTarget(rarityId) {
    if (rarityIndex(rarityId) < 0 || state.target === rarityId) return;
    state.target = rarityId;
    syncRarityPicker();
    if (invFillNote) invFillNote.hidden = true;
    saveState();
    buildRows();
    recalculate();
  }

  function readChecklistInventory() {
    try {
      const raw = localStorage.getItem(CHECKLIST_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || typeof data.inventory !== 'object' || Array.isArray(data.inventory)) return null;
      return data.inventory;
    } catch (err) {
      return null;
    }
  }

  function inventoryAmount(inv, rarityId, name) {
    const code = RARITY_CODES[rarityId];
    if (!code || !inv) return 0;
    const key = `atlas|${code}|${name.toLowerCase()}`;
    const amount = Math.floor(Number(inv[key]) || 0);
    return Number.isFinite(amount) && amount > 0 ? amount : 0;
  }

  function fillFromInventory() {
    const target = RARITIES[rarityIndex(state.target)];
    const inv = readChecklistInventory();
    if (!inv) {
      if (invFillNote) {
        invFillNote.hidden = false;
        invFillNote.textContent = 'Инвентарь чек-листа не найден в этом браузере: откройте чек-лист и заполните запас.';
      }
      return;
    }
    let filled = 0;
    const parts = [];
    allowedMaterials().forEach(({ rarity }) => {
      const ess = inventoryAmount(inv, rarity.id, 'Эссенция эфира');
      const cores = inventoryAmount(inv, rarity.id, 'Ядро существа');
      state.amounts[rarity.id] = {
        ess: ess > 0 ? String(ess) : '',
        cores: cores > 0 ? String(cores) : ''
      };
      if (ess > 0 || cores > 0) {
        filled += 1;
        parts.push(`${rarity.name}: ${formatNumber(ess, 0)} эсс., ${formatNumber(cores, 0)} ядер`);
      }
    });
    if (invFillNote) {
      invFillNote.hidden = false;
      invFillNote.textContent = filled
        ? `Подставлено из инвентаря чек-листа — ${parts.join('; ')}.`
        : `В инвентаре чек-листа нет эссенций или ядер для цели «${target.name}».`;
    }
    saveState();
    buildRows();
    recalculate();
  }

  picker.addEventListener('click', (event) => {
    const btn = event.target.closest('.rarity-btn');
    if (!btn) return;
    setTarget(btn.dataset.rarity);
  });

  picker.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = Array.from(picker.querySelectorAll('.rarity-btn'));
    let index = buttons.findIndex((btn) => btn.dataset.rarity === state.target);
    if (event.key === 'ArrowLeft') index = (index - 1 + buttons.length) % buttons.length;
    else if (event.key === 'ArrowRight') index = (index + 1) % buttons.length;
    else if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = buttons.length - 1;
    const next = buttons[index];
    setTarget(next.dataset.rarity);
    next.focus();
  });

  rowsEl.addEventListener('input', (event) => {
    const input = event.target.closest('.mat-input');
    if (!input) return;
    const row = input.closest('.mat-row');
    const rarityId = row.dataset.rarity;
    const kind = input.dataset.kind;
    state.amounts[rarityId][kind] = input.value;
    saveState();
    recalculate();
  });

  resetBtn.addEventListener('click', () => {
    RARITIES.forEach((rarity) => {
      state.amounts[rarity.id] = { ess: '', cores: '' };
    });
    if (invFillNote) invFillNote.hidden = true;
    saveState();
    buildRows();
    recalculate();
  });

  if (invFillBtn) invFillBtn.addEventListener('click', fillFromInventory);

  applySaved();
  syncRarityPicker();
  buildRows();
  recalculate();
})(window);
