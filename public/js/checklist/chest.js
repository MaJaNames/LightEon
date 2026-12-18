/* Текст содержимого сундуков: разбор списка как в Showoff и двусторонняя связь с инвентарём. */
(function (global) {
  'use strict';
  const CK = global.EonChecklist = global.EonChecklist || {};
  const { RARITY, RARITY_BY_ICON, normalizeCat, MAX_RESOURCE } = CK;

  let applyingChest = false;

  function rarityCode(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (RARITY[raw]) return raw;
    const upper = raw.toUpperCase();
    if (RARITY[upper]) return upper;
    const lower = raw.toLowerCase();
    const found = Object.keys(RARITY).find((code) => String(RARITY[code]).toLowerCase() === lower);
    return found || '';
  }

  function coinIconForRarity(code) {
    if (!code) return '';
    return Object.keys(RARITY_BY_ICON).find((icon) => RARITY_BY_ICON[icon] === code) || '';
  }

  function splitTextLines(text) {
    const parts = String(text || '').split(/(\r\n|\n|\r)/);
    const lines = [];
    for (let i = 0; i < parts.length; i += 2) {
      lines.push({ text: parts[i], sep: parts[i + 1] || '' });
    }
    return lines;
  }

  function joinTextLines(lines) {
    return lines.map((line) => line.text + line.sep).join('');
  }

  // Разбирает одну строку формата Showoff:
  // «1. Сундук No2 · [Ore] Золото шутов [Д] x594».
  function parseChestItem(rawLine) {
    const raw = String(rawLine == null ? '' : rawLine);
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const lead = raw.length - raw.trimStart().length;

    const amountMatch = trimmed.match(/\s*[x×х]\s*(\d+)\s*$/i);
    if (!amountMatch) return null;
    const amountText = amountMatch[1];
    const trailing = (amountMatch[0].match(/\s*$/) || [''])[0].length;
    const amountStart = lead + amountMatch.index + amountMatch[0].length - trailing - amountText.length;

    let rest = trimmed.slice(0, amountMatch.index).trimEnd();
    let num = '';
    const numMatch = rest.match(/^(\d+)\.\s*(.+)$/);
    if (numMatch) {
      num = numMatch[1];
      rest = numMatch[2];
    }

    const catStart = rest.indexOf('[');
    if (catStart < 0) return null;
    const catEnd = rest.indexOf(']', catStart);
    if (catEnd < 0) return null;
    const rarityStart = rest.lastIndexOf('[');
    if (rarityStart <= catEnd) return null;
    const rarityEnd = rest.indexOf(']', rarityStart);
    if (rarityEnd < 0) return null;

    const catRaw = rest.slice(catStart + 1, catEnd).trim();
    const rarityRaw = rest.slice(rarityStart + 1, rarityEnd).trim();
    const name = rest.slice(catEnd + 1, rarityStart).trim();
    const source = rest.slice(0, catStart).trim().replace(/[·•|:,\s-]+$/g, '').trim();
    if (!catRaw || !rarityRaw || !name) return null;

    const cat = normalizeCat(catRaw);
    const code = rarityCode(rarityRaw);
    const icon = coinIconForRarity(code);
    const keyItem = { name, cat, icon };
    const key = CK.itemKey ? CK.itemKey(keyItem) : `${cat}|${name.toLowerCase()}`;
    return {
      type: 'item',
      num,
      source,
      cat,
      catRaw,
      name,
      rarity: rarityRaw,
      rarityCode: code,
      icon,
      key,
      amount: Math.max(0, Math.floor(Number(amountText) || 0)),
      amountText,
      amountStart,
      amountDigits: amountText.length
    };
  }

  function parseChestText(text) {
    const rawLines = String(text || '').split(/\r\n|\n|\r/);
    const nonEmpty = rawLines
      .map((rawLine) => ({ rawLine, trimmed: rawLine.trim() }))
      .filter((entry) => entry.trimmed);
    const blocks = [];
    const items = [];
    nonEmpty.forEach((entry, index) => {
      const item = parseChestItem(entry.rawLine);
      if (item) {
        blocks.push(item);
        items.push(item);
        return;
      }
      const line = entry.trimmed;
      if (index === 0 && !/^[-—–]/.test(line)) blocks.push({ type: 'title', text: line });
      else if (/^[-—–]/.test(line)) blocks.push({ type: 'sub', text: line });
      else blocks.push({ type: 'text', text: line });
    });
    return { blocks, items, lines: nonEmpty.length };
  }

  function chestTotals(parsedOrItems) {
    const items = Array.isArray(parsedOrItems)
      ? parsedOrItems
      : (parsedOrItems && Array.isArray(parsedOrItems.items) ? parsedOrItems.items : []);
    const totals = new Map();
    items.forEach((item) => {
      if (!item || !item.key) return;
      totals.set(item.key, (totals.get(item.key) || 0) + Math.max(0, Math.floor(Number(item.amount) || 0)));
    });
    return totals;
  }

  function chestStatusText(parsed) {
    const value = parsed || parseChestText((CK.state && CK.state.chestText) || '');
    if (!value.lines) return 'Вставьте список — количества из него попадут в инвентарь.';
    if (!value.items.length) return 'Строки не распознаны. Пример: [Ore] Золото шутов [Д] x594';
    const totals = chestTotals(value);
    const itemsLabel = CK.plural
      ? CK.plural(value.items.length, 'позиция', 'позиции', 'позиций')
      : 'позиций';
    const resourcesLabel = CK.plural
      ? CK.plural(totals.size, 'ресурс', 'ресурса', 'ресурсов')
      : 'ресурсов';
    const linesPart = value.items.length < value.lines
      ? ` из ${value.lines} ${value.lines === 1 ? 'строки' : 'строк'}`
      : '';
    return `Распознано ${value.items.length} ${itemsLabel}${linesPart} · ${totals.size} ${resourcesLabel}`;
  }

  function updateChestStatus(parsed) {
    const el = typeof document !== 'undefined' ? document.getElementById('chestStatus') : null;
    if (!el) return;
    const value = parsed || parseChestText((CK.state && CK.state.chestText) || '');
    el.textContent = chestStatusText(value);
    el.classList.toggle('warn', !!(value.lines && !value.items.length));
  }

  function syncChestTextarea(text) {
    const area = typeof document !== 'undefined' ? document.getElementById('chestText') : null;
    if (area && area.value !== text) {
      const scrollTop = area.scrollTop;
      area.value = text;
      area.scrollTop = scrollTop;
    }
    updateChestStatus();
  }

  // Обновляет в тексте количества для указанных ресурсов, сохраняя остальные строки.
  function syncChestTextForKeys(keys) {
    const state = CK.state;
    if (!state || typeof state.chestText !== 'string' || !state.chestText) return false;
    const wanted = keys instanceof Set ? keys : new Set(Array.isArray(keys) ? keys : [keys]);
    const lines = splitTextLines(state.chestText);
    const groups = new Map();
    lines.forEach((line, index) => {
      const item = parseChestItem(line.text);
      if (!item || !item.key || !wanted.has(item.key)) return;
      let rows = groups.get(item.key);
      if (!rows) {
        rows = [];
        groups.set(item.key, rows);
      }
      rows.push({ lineIndex: index, item, amount: item.amount });
    });
    if (!groups.size) return false;

    let changed = false;
    groups.forEach((rows, key) => {
      const rawHave = state.inventory ? Number(state.inventory[key]) : 0;
      const desired = Number.isFinite(rawHave) && rawHave > 0 ? Math.floor(rawHave) : 0;
      const sum = rows.reduce((total, row) => total + row.amount, 0);
      const delta = desired - sum;
      if (!delta) return;

      if (delta > 0) {
        rows[0].amount += delta;
      } else {
        let need = -delta;
        rows.forEach((row) => {
          if (need <= 0) return;
          const take = Math.min(row.amount, need);
          row.amount -= take;
          need -= take;
        });
      }

      rows.forEach((row) => {
        const line = lines[row.lineIndex];
        const start = row.item.amountStart;
        const end = start + row.item.amountDigits;
        const oldDigits = line.text.slice(start, end);
        const nextDigits = String(row.amount);
        if (nextDigits === oldDigits) return;
        line.text = line.text.slice(0, start) + nextDigits + line.text.slice(end);
        changed = true;
      });
    });

    if (!changed) return false;
    state.chestText = joinTextLines(lines);
    syncChestTextarea(state.chestText);
    return true;
  }

  function syncChestTextWithInventory() {
    const state = CK.state;
    if (!state) return false;
    if (typeof state.chestText !== 'string' || !state.chestText) {
      syncChestTextarea(typeof state.chestText === 'string' ? state.chestText : '');
      return false;
    }
    const parsed = parseChestText(state.chestText);
    const keys = new Set(parsed.items.map((item) => item.key).filter(Boolean));
    const changed = keys.size ? syncChestTextForKeys(keys) : false;
    if (!changed) syncChestTextarea(state.chestText);
    return changed;
  }

  function applyChestTextToInventory(text) {
    const parsed = parseChestText(text);
    const totals = chestTotals(parsed);
    if (!totals.size) return { parsed, applied: 0 };
    applyingChest = true;
    try {
      totals.forEach((amount, key) => {
        if (typeof CK.setInvAmount === 'function') {
          CK.setInvAmount(key, Math.min(amount, MAX_RESOURCE || amount));
        }
      });
    } finally {
      applyingChest = false;
    }
    if (typeof CK.syncAllFromInventory === 'function') CK.syncAllFromInventory();
    return { parsed, applied: totals.size };
  }

  function onInventoryAmountChanged(key) {
    if (applyingChest || !key) return;
    syncChestTextForKeys([key]);
  }

  Object.assign(CK, {
    parseChestItem,
    parseChestText,
    chestTotals,
    chestStatusText,
    updateChestStatus,
    syncChestTextForKeys,
    syncChestTextWithInventory,
    applyChestTextToInventory,
    onInventoryAmountChanged
  });
})(window);
