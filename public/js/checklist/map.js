/* Карта мира: расположение и связи гексов, сопоставление локаций атласа с картой. */
(function (global) {
  'use strict';
  const CK = global.EonChecklist = global.EonChecklist || {};

  // Координаты и названия повторяют карту eonsveta.com/map.
  const MAP_LOCATIONS = [
    { id: 'hex-1',  q: 0,  r: 0,  name: 'Великая Башня' },
    { id: 'hex-2',  q: 0,  r: -3, name: 'Фьёнвинд (Нордвейги)' },
    { id: 'hex-3',  q: 0,  r: -2, name: 'Переправа Мертвых' },
    { id: 'hex-4',  q: 0,  r: -1, name: 'Брешь' },
    { id: 'hex-5',  q: 0,  r: 1,  name: 'Амабилис (Геллийцы)' },
    { id: 'hex-6',  q: 0,  r: 2,  name: 'Разорванное Чрево (Хами)' },
    { id: 'hex-7',  q: -1, r: -2, name: 'Фридхафн' },
    { id: 'hex-8',  q: -1, r: -1, name: 'Эфитласота' },
    { id: 'hex-9',  q: -1, r: 0,  name: 'Силва Луэс' },
    { id: 'hex-10', q: -1, r: 1,  name: 'Аква Сирена' },
    { id: 'hex-11', q: -1, r: 2,  name: 'Шепчущий Разлом' },
    { id: 'hex-12', q: -2, r: -1, name: 'Уэй-Атль' },
    { id: 'hex-13', q: -2, r: 0,  name: 'Фобелаукан' },
    { id: 'hex-14', q: -2, r: 1,  name: 'Уадж-Херит' },
    { id: 'hex-15', q: -2, r: 2,  name: 'Ремет-Ге' },
    { id: 'hex-16', q: -3, r: 0,  name: 'Тлауискатлан (Масуэтли)' },
    { id: 'hex-17', q: -3, r: 1,  name: 'Та-Джесерут' },
    { id: 'hex-18', q: -3, r: 2,  name: 'Аль-Джер-Ур (Сехемры)' },
    { id: 'hex-19', q: 1,  r: -3, name: 'Перевал Хельхейм' },
    { id: 'hex-20', q: 1,  r: -2, name: 'Древесный Щит' },
    { id: 'hex-21', q: 1,  r: -1, name: 'Цзюньмулинь' },
    { id: 'hex-22', q: 1,  r: 0,  name: 'Инвиктус' },
    { id: 'hex-23', q: 1,  r: 1,  name: 'Черная яма' },
    { id: 'hex-24', q: 2,  r: -3, name: 'Живой Лес (Древляне)' },
    { id: 'hex-25', q: 2,  r: -2, name: 'Топи Чернолесья' },
    { id: 'hex-26', q: 2,  r: -1, name: 'Цишиань' },
    { id: 'hex-27', q: 2,  r: 0,  name: 'Парящие Острова' },
    { id: 'hex-28', q: 3,  r: -3, name: 'Кровопутье' },
    { id: 'hex-29', q: 3,  r: -2, name: 'Сяньжэнь-лин (Аэри)' },
    { id: 'hex-30', q: 3,  r: -1, name: 'Тяньти' }
  ];

  const MAP_HEX_RADIUS = 45;
  const MAP_HEX_POINTS = Array.from({ length: 6 }, (_, i) => {
    const angle = (Math.PI / 180) * (60 * i);
    return `${MAP_HEX_RADIUS * Math.cos(angle)},${MAP_HEX_RADIUS * Math.sin(angle)}`;
  }).join(' ');

  // Немного раздвигаем узлы карты, чтобы подписи и номера ресурсов не сливались.
  const MAP_SPREAD = 1.2;

  function mapHexPosition(hex) {
    return {
      x: (195 / 2) * hex.q * MAP_SPREAD,
      y: 65 * Math.sqrt(3) * (hex.r + hex.q / 2) * MAP_SPREAD
    };
  }

  function mapNormalizeName(raw) {
    return String(raw || '')
      .replace(/\u00a0/g, ' ')
      .replace(/ё/g, 'е')
      .replace(/Ё/g, 'Е')
      .replace(/\s*-\s*/g, '-')
      .replace(/\s*\([^)]*\)\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  const mapByNorm = new Map();
  MAP_LOCATIONS.forEach((hex) => {
    mapByNorm.set(mapNormalizeName(hex.name), hex);
  });

  const MAP_LINKS = [];
  MAP_LOCATIONS.forEach((hex) => {
    [[1, 0], [0, 1], [-1, 1]].forEach(([dq, dr]) => {
      const other = MAP_LOCATIONS.find((item) => item.q === hex.q + dq && item.r === hex.r + dr);
      if (other) MAP_LINKS.push({ from: hex.id, to: other.id });
    });
  });

  // Соседство для маршрута: каждая связь проходима в обе стороны.
  const MAP_ADJACENCY = new Map();
  MAP_LOCATIONS.forEach((hex) => MAP_ADJACENCY.set(hex.id, []));
  MAP_LINKS.forEach((link) => {
    MAP_ADJACENCY.get(link.from).push(link.to);
    MAP_ADJACENCY.get(link.to).push(link.from);
  });

  // Кратчайший путь по связям карты: возвращает список id гексов от fromId до toId.
  function mapShortestPath(fromId, toId) {
    if (!MAP_ADJACENCY.has(fromId) || !MAP_ADJACENCY.has(toId)) return null;
    if (fromId === toId) return [fromId];
    const prev = new Map([[fromId, null]]);
    const queue = [fromId];
    for (let head = 0; head < queue.length; head += 1) {
      const current = queue[head];
      const neighbors = MAP_ADJACENCY.get(current) || [];
      for (let i = 0; i < neighbors.length; i += 1) {
        const next = neighbors[i];
        if (prev.has(next)) continue;
        prev.set(next, current);
        if (next === toId) {
          const path = [toId];
          let step = current;
          while (step != null) {
            path.push(step);
            step = prev.get(step);
          }
          path.reverse();
          return path;
        }
        queue.push(next);
      }
    }
    return null;
  }

  const MAP_GEOMETRY = (() => {
    const positions = {};
    MAP_LOCATIONS.forEach((hex) => { positions[hex.id] = mapHexPosition(hex); });
    const xs = Object.values(positions).map((point) => point.x);
    const ys = Object.values(positions).map((point) => point.y);
    const minX = Math.min(...xs) - 110;
    const maxX = Math.max(...xs) + 110;
    const minY = Math.min(...ys) - 70;
    const maxY = Math.max(...ys) + 80;
    return {
      positions,
      viewBox: `${minX} ${minY} ${maxX - minX} ${maxY - minY}`,
      width: maxX - minX,
      height: maxY - minY
    };
  })();

  function mapHexForLocationName(name) {
    return mapByNorm.get(mapNormalizeName(name)) || null;
  }

  function mapEntryLocations(entry) {
    if (!entry) return [];
    if (entry.allLocations) return MAP_LOCATIONS.slice();
    const result = [];
    const seen = new Set();
    (entry.locations || []).forEach((name) => {
      const hex = mapHexForLocationName(name);
      if (hex && !seen.has(hex.id)) {
        seen.add(hex.id);
        result.push(hex);
      }
    });
    return result;
  }

  function mapEntryInHex(entry, hex) {
    if (!entry || !hex) return false;
    if (entry.allLocations) return true;
    return (entry.locations || []).some((name) => {
      const match = mapHexForLocationName(name);
      return !!match && match.id === hex.id;
    });
  }

  function mapLocationEntries(hex) {
    return (CK.ATLAS || []).filter((entry) => mapEntryInHex(entry, hex));
  }

  // Ресурсы, доступные во всех локациях, на карте не отмечаем: они есть везде.
  function mapEntrySelectable(entry) {
    return !!entry && !entry.allLocations && mapEntryLocations(entry).length > 0;
  }

  // Золотое сечение по кругу оттенков даёт хорошо различимые цвета подряд.
  function mapResourceColor(index) {
    const hue = (18 + Number(index || 0) * 137.508) % 360;
    return `hsl(${hue.toFixed(1)} 67% 40%)`;
  }

  Object.assign(CK, {
    MAP_LOCATIONS,
    MAP_LINKS,
    MAP_ADJACENCY,
    mapShortestPath,
    MAP_HEX_POINTS,
    MAP_GEOMETRY,
    MAP_HEX_RADIUS,
    MAP_SPREAD,
    mapNormalizeName,
    mapHexForLocationName,
    mapEntryLocations,
    mapEntryInHex,
    mapLocationEntries,
    mapEntrySelectable,
    mapResourceColor
  });
})(window);
