/* Разбор текста рецептов из игры и обратная сборка текста. */
(function (global) {
  'use strict';
  const CK = global.EonChecklist = global.EonChecklist || {};
  const { normalizeCat, ICON_DEFAULT } = CK;

function parseRecipes(text) {
  const out = [];
  const errors = [];
  let current = null;
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');

  const headerRe = /^\s*Рецепт\s*[№#]?\s*(\d+)\s*[.):]?\s*(.*)$/i;
  const discordEmojiRe = /<a?:([A-Za-z0-9_]+):\d+>/g;
  const textEmojiRe = /:([A-Za-z0-9_]+):/g;

  function stripEmoji(line) {
    let icon = '';
    let result = String(line || '');
    result = result.replace(discordEmojiRe, (match, name) => {
      if (!icon) icon = name;
      return ' ';
    });
    result = result.replace(textEmojiRe, (match, name) => {
      if (!icon) icon = name;
      return ' ';
    });
    return { icon, text: result.replace(/\s+/g, ' ').trim() };
  }

  lines.forEach((rawLine, index) => {
    const source = rawLine.trim();
    if (!source) return;

    const cleaned = stripEmoji(source);
    const line = cleaned.text;
    if (!line) return;

    const header = line.match(headerRe);
    if (header) {
      const num = Number(header[1]);
      let rest = header[2].trim();
      let type = '';
      let rarity = '';
      const typeMatch = rest.match(/^\[([^\]]+)\]\s*(.*)$/);
      if (typeMatch) {
        type = typeMatch[1].trim();
        rest = typeMatch[2].trim();
      }
      const rarityMatch = rest.match(/^(.*?)\s*\[([^\]]+)\]\s*$/);
      if (rarityMatch) {
        rest = rarityMatch[1].trim();
        rarity = rarityMatch[2].trim();
      }
      current = {
        num,
        type,
        title: rest,
        rarity,
        ether: 0,
        etherGot: 0,
        items: []
      };
      if (!current.title) errors.push(`Строка ${index + 1}: у рецепта нет названия.`);
      out.push(current);
      return;
    }

    if (!current) {
      errors.push(`Строка ${index + 1}: строка вне рецепта — «${line.slice(0, 46)}».`);
      return;
    }

    const icon = cleaned.icon;
    let rest = line;

    if (icon.toLowerCase() === 'efir' || /^эфир(?:\s*:|\s+|$)/i.test(rest)) {
      const value = rest.replace(/^эфир\s*:?\s*/i, '');
      const digits = value.match(/\d+/);
      current.ether = digits ? Number(digits[0]) : 0;
      return;
    }

    let cat = 'Other';
    const catMatch = rest.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (catMatch) {
      cat = normalizeCat(catMatch[1]);
      rest = catMatch[2].trim();
    }

    let need = 1;
    let name = rest;
    let countMatch = name.match(/^(.*?)\s*\((\d+)\)\s*$/);
    if (countMatch) {
      name = countMatch[1].trim();
      need = Number(countMatch[2]);
    } else if ((countMatch = name.match(/^(.*?)\s*[×x]\s*(\d+)\s*$/i))) {
      name = countMatch[1].trim();
      need = Number(countMatch[2]);
    } else if ((countMatch = name.match(/^(.*?)\s+(\d+)\s*$/))) {
      name = countMatch[1].trim();
      need = Number(countMatch[2]);
    }

    const looksLikeItem = !!icon || !!catMatch || !!countMatch;
    if (!looksLikeItem) {
      errors.push(`Строка ${index + 1}: не понял строку «${line.slice(0, 46)}».`);
      return;
    }

    if (!name) {
      errors.push(`Строка ${index + 1}: у ингредиента нет названия.`);
      return;
    }
    if (!Number.isFinite(need) || need < 0) need = 0;

    current.items.push({
      name,
      cat,
      icon: icon || ICON_DEFAULT[cat] || 'Leaf_Coin',
      need: Math.floor(need),
      got: 0
    });
  });

  if (!out.length) errors.push('Не найдено ни одного заголовка вида «Рецепт 484. [Inst] Название [Д]».');
  return { recipes: out, errors };
}

function recipeToText(recipe) {
  const head = `Рецепт ${recipe.num}.${recipe.type ? ` [${recipe.type}]` : ''} ${recipe.title}${recipe.rarity ? ` [${recipe.rarity}]` : ''}`;
  const lines = [head, `:efir: Эфир: ${recipe.ether}`];
  recipe.items.forEach((item) => {
    const icon = item.icon || ICON_DEFAULT[item.cat] || 'Leaf_Coin';
    lines.push(`:${icon}:[${item.cat}] ${item.name} (${item.need})`);
  });
  return lines.join('\n');
}

  Object.assign(CK, { parseRecipes, recipeToText });
})(window);
