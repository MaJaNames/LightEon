/* Калькулятор инкубации: перевод эссенций и ядер в инкубационный потенциал (ИП). */
(function (global) {
  'use strict';

  // ess — ИП за 100 эссенций, core — ИП за 10 ядер (исправленные значения).
  const RARITIES = [
    { id: 'Wood',   name: 'Дерево', color: '#5f9367', ess: 1,  core: 3 },
    { id: 'Bronze', name: 'Бронза', color: '#b07a45', ess: 2,  core: 6 },
    { id: 'Silver', name: 'Серебро', color: '#808b99', ess: 4,  core: 12 },
    { id: 'Gold',   name: 'Золото', color: '#c0912f', ess: 7,  core: 21 },
    { id: 'Sky',    name: 'Небо',   color: '#4a8fae', ess: 12, core: 36 }
  ];

  const LIMITS = {
    cores: { min: 10, max: 30 },
    ess:   { min: 200, max: 600 }
  };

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
  const limitsEl = document.getElementById('limitsInfo');
  const resetBtn = document.getElementById('resetBtn');

  function rarityIndex(id) {
    return RARITIES.findIndex((rarity) => rarity.id === id);
  }

  function uniqueId(prefix, rarity) {
    return prefix + '-' + rarity.id;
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

  function recalculate() {
    let totalEss = 0;
    let totalCores = 0;
    let exactTotal = 0;
    let hasInvalid = false;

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

      totalEss += ess.value;
      totalCores += cores.value;

      const essIp = ess.value / 100 * rarity.ess * factor;
      const coreIp = cores.value / 10 * rarity.core * factor;
      const rowIp = essIp + coreIp;
      exactTotal += rowIp;

      const resultEl = row.querySelector('[data-result]');
      resultEl.innerHTML = `Эссенции: <b>${formatNumber(essIp)}</b> ИП · Ядра: <b>${formatNumber(coreIp)}</b> ИП · Всего: <b>${formatNumber(rowIp)}</b> ИП`;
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

    renderLimits(totalEss, totalCores, hasInvalid);
  }

  function renderLimits(totalEss, totalCores, hasInvalid) {
    const coresOk = totalCores >= LIMITS.cores.min && totalCores <= LIMITS.cores.max;
    const essOk = totalEss >= LIMITS.ess.min && totalEss <= LIMITS.ess.max;
    const hasAny = totalEss > 0 || totalCores > 0;
    let status = '';
    if (hasInvalid) {
      status = '<span class="limit-warn">Проверьте введённые значения: нужны неотрицательные числа.</span>';
    } else if (hasAny && (!coresOk || !essOk)) {
      status = '<span class="limit-warn">Вне лимитов одного запуска.</span>';
    } else if (hasAny) {
      status = '<span class="limit-ok">В пределах лимитов запуска.</span>';
    }
    limitsEl.innerHTML =
      `<span class="limit-item">Ядра: <b>${formatNumber(totalCores)}</b> (${LIMITS.cores.min}–${LIMITS.cores.max})</span>` +
      `<span class="limit-item">Эссенции: <b>${formatNumber(totalEss)}</b> (${LIMITS.ess.min}–${LIMITS.ess.max})</span>` +
      status;
  }

  function setTarget(rarityId) {
    if (rarityIndex(rarityId) < 0 || state.target === rarityId) return;
    state.target = rarityId;
    picker.querySelectorAll('.rarity-btn').forEach((btn) => {
      const active = btn.dataset.rarity === rarityId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });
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
    recalculate();
  });

  resetBtn.addEventListener('click', () => {
    RARITIES.forEach((rarity) => {
      state.amounts[rarity.id] = { ess: '', cores: '' };
    });
    buildRows();
    recalculate();
  });

  buildRows();
  recalculate();
})(window);
