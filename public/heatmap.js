(() => {
  'use strict';

  // Plage de couleur : au-delà de ±5 %, la teinte ne s'intensifie plus.
  const MAX_VARIATION = 5;
  // Plancher de surface (part du total) : une action sans échange reste visible et cliquable.
  const MIN_SHARE = 0.004;
  const GAP = 2;

  const NEUTRAL = [30, 38, 64];
  const POSITIVE = [22, 163, 74];
  const NEGATIVE = [220, 38, 38];

  // « lisse » applique une racine carrée : l'ordre des tailles est conservé mais une action très
  // échangée n'écrase plus les autres (elle garde la plus grosse case, sans occuper tout l'écran).
  const SIZE_MODES = {
    cap: {
      label: 'Capitalisation',
      note: 'Surface = capitalisation boursière (nombre de titres × cours), comme sur les cartes de marché classiques.',
      weight: (action) => action.capitalisation || 0
    },
    flot: {
      label: 'Capitalisation flottante',
      note: 'Surface = capitalisation flottante : la part des titres réellement disponibles à la vente.',
      weight: (action) => action.capitalisation_flottante || 0
    },
    lisse: {
      label: 'Valeur échangée (lissée)',
      note:
        'Surface = racine de la valeur échangée (volume × clôture) : la plus échangée a la plus grosse case, ' +
        'sans écraser les autres. La source ne fournit pas la capitalisation boursière.',
      weight: (action) => Math.sqrt((action.volume || 0) * (action.cloture || 0))
    },
    valeur: {
      label: 'Valeur échangée',
      note: 'Surface = valeur échangée (volume × clôture), proportionnelle. La source ne fournit pas la capitalisation boursière.',
      weight: (action) => (action.volume || 0) * (action.cloture || 0)
    },
    volume: {
      label: 'Volume',
      note: 'Surface = nombre de titres échangés.',
      weight: (action) => action.volume || 0
    },
    egal: {
      label: 'Égale',
      note: 'Toutes les actions ont la même surface.',
      weight: () => 1
    }
  };

  const numberFormatter = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
  const integerFormatter = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
  const decimalFormatter = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

  // Capitalisation lisible : « 32,7 Md FCFA » (milliards), « 19 329 Md FCFA », « 850 M FCFA ».
  // La devise est celle du marché affiché (FCFA pour la BRVM, ₦ pour le NGX).
  function formatCap(value, currency = 'FCFA') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
    if (value >= 1e9) {
      const billions = value / 1e9;
      return `${(billions >= 100 ? integerFormatter : decimalFormatter).format(billions)} Md ${currency}`;
    }
    if (value >= 1e6) return `${decimalFormatter.format(value / 1e6)} M ${currency}`;
    return `${integerFormatter.format(value)} ${currency}`;
  }

  function formatVariation(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
    return `${value > 0 ? '+' : ''}${numberFormatter.format(value)} %`;
  }

  // Couleur de fond selon la variation : gris neutre à 0 %, de plus en plus vif vers ±MAX_VARIATION.
  function colorFor(variation) {
    if (typeof variation !== 'number' || !Number.isFinite(variation) || variation === 0) {
      return `rgb(${NEUTRAL.join(',')})`;
    }
    const target = variation > 0 ? POSITIVE : NEGATIVE;
    const t = Math.min(Math.abs(variation) / MAX_VARIATION, 1) * 0.9 + 0.1;
    const mix = NEUTRAL.map((from, index) => Math.round(from + (target[index] - from) * t));
    return `rgb(${mix.join(',')})`;
  }

  // Treemap « squarified » (Bruls, Huizing, van Wijk) : chaque élément reçoit un rectangle dont
  // la surface est proportionnelle à son poids, en gardant des formes proches du carré.
  // items : [{ weight, ... }] triés par poids décroissant ; renvoie [{ item, x, y, w, h }].
  function squarify(items, rect) {
    const total = items.reduce((sum, item) => sum + item.weight, 0);
    if (items.length === 0 || total <= 0 || rect.w <= 0 || rect.h <= 0) return [];

    const scale = (rect.w * rect.h) / total;
    const nodes = items.map((item) => ({ item, area: item.weight * scale }));
    const placed = [];
    let { x, y, w, h } = rect;

    const sum = (row) => row.reduce((acc, node) => acc + node.area, 0);
    const worst = (row, side) => {
      const s = sum(row);
      const areas = row.map((node) => node.area);
      const max = Math.max(...areas);
      const min = Math.min(...areas);
      return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
    };

    function place(row) {
      const s = sum(row);
      if (w >= h) {
        // Colonne à gauche, éléments empilés verticalement.
        const colWidth = s / h;
        let offset = y;
        for (const node of row) {
          const height = node.area / colWidth;
          placed.push({ item: node.item, x, y: offset, w: colWidth, h: height });
          offset += height;
        }
        x += colWidth;
        w -= colWidth;
      } else {
        // Rangée en haut, éléments alignés horizontalement.
        const rowHeight = s / w;
        let offset = x;
        for (const node of row) {
          const width = node.area / rowHeight;
          placed.push({ item: node.item, x: offset, y, w: width, h: rowHeight });
          offset += width;
        }
        y += rowHeight;
        h -= rowHeight;
      }
    }

    let row = [];
    let index = 0;
    while (index < nodes.length) {
      const side = Math.min(w, h);
      const candidate = row.concat(nodes[index]);
      if (row.length === 0 || worst(candidate, side) <= worst(row, side)) {
        row = candidate;
        index += 1;
      } else {
        place(row);
        row = [];
      }
    }
    if (row.length > 0) place(row);

    return placed;
  }

  // Poids de chaque action pour le mode choisi, avec plancher de visibilité, du plus gros au plus petit.
  function buildItems(actions, mode) {
    const weigh = (SIZE_MODES[mode] || SIZE_MODES.lisse).weight;
    const raw = actions.map((action) => ({ action, raw: Math.max(0, weigh(action)) }));
    const total = raw.reduce((sum, entry) => sum + entry.raw, 0);
    // Aucune donnée de volume (ou mode « égale ») : tout le monde a le même poids.
    const floor = total > 0 ? total * MIN_SHARE : 1;
    return raw
      .map((entry) => ({ action: entry.action, weight: total > 0 ? Math.max(entry.raw, floor) : 1 }))
      .sort((a, b) => b.weight - a.weight || a.action.symbole.localeCompare(b.action.symbole));
  }

  function tileLabel(action, currency) {
    return (
      `${action.nom ? `${action.nom} (${action.symbole})` : action.symbole}\n` +
      `Clôture : ${typeof action.cloture === 'number' ? `${numberFormatter.format(action.cloture)} ${currency}` : '-'}\n` +
      `Variation : ${formatVariation(action.variation_pct)}\n` +
      `Volume : ${typeof action.volume === 'number' ? integerFormatter.format(action.volume) : '-'}` +
      (action.secteur ? `\nSecteur : ${action.secteur}` : '') +
      (typeof action.capitalisation === 'number' ? `\nCapitalisation : ${formatCap(action.capitalisation, currency)}` : '')
    );
  }

  // ctx : { currency, basePath } du marché affiché (devise, préfixe des fiches d'actions).
  function createTile(box, favorites, ctx) {
    const { action } = box.item;
    const link = document.createElement('a');
    link.className = 'tile';
    link.href = `${ctx.basePath}/${encodeURIComponent(action.symbole)}`;
    link.title = tileLabel(action, ctx.currency);
    link.setAttribute(
      'aria-label',
      `${action.symbole}, clôture ${
        typeof action.cloture === 'number' ? numberFormatter.format(action.cloture) : 'inconnue'
      } ${ctx.currency}, variation ${formatVariation(action.variation_pct)}`
    );

    const width = Math.max(0, box.w - GAP);
    const height = Math.max(0, box.h - GAP);
    link.style.left = `${box.x + GAP / 2}px`;
    link.style.top = `${box.y + GAP / 2}px`;
    link.style.width = `${width}px`;
    link.style.height = `${height}px`;
    link.style.backgroundColor = colorFor(action.variation_pct);
    if (favorites.has(action.symbole)) link.classList.add('is-fav');

    // Le texte n'apparaît que si la case est assez grande pour le contenir.
    if (width >= 34 && height >= 24) {
      const symbolSize = Math.max(10, Math.min(22, width / (action.symbole.length * 0.78), height / 2.6));
      const symbol = document.createElement('span');
      symbol.className = 'tile-symbol';
      symbol.textContent = action.symbole;
      symbol.style.fontSize = `${symbolSize.toFixed(1)}px`;
      link.append(symbol);

      if (height >= 42) {
        const variation = document.createElement('span');
        variation.className = 'tile-variation';
        variation.textContent = formatVariation(action.variation_pct);
        variation.style.fontSize = `${Math.max(9, symbolSize * 0.62).toFixed(1)}px`;
        link.append(variation);
      }
      if (height >= 64 && width >= 78 && typeof action.cloture === 'number') {
        const price = document.createElement('span');
        price.className = 'tile-price';
        price.textContent = numberFormatter.format(action.cloture);
        price.style.fontSize = `${Math.max(9, symbolSize * 0.55).toFixed(1)}px`;
        link.append(price);
      }
    }
    return link;
  }

  const GROUP_HEADER = 16;

  // Regroupe par secteur : les secteurs forment un premier treemap, les actions un second à
  // l'intérieur de chacun (comme la vue par secteur de Finviz). Sans secteur connu : « Autres ».
  function layoutGrouped(items, rect) {
    const groups = new Map();
    for (const item of items) {
      const name = item.action.secteur || 'Autres';
      if (!groups.has(name)) groups.set(name, { name, items: [], weight: 0 });
      const group = groups.get(name);
      group.items.push(item);
      group.weight += item.weight;
    }

    const ordered = [...groups.values()].sort((a, b) => b.weight - a.weight);
    return squarify(
      ordered.map((group) => ({ weight: group.weight, group })),
      rect
    ).map((box) => {
      // Étiquette du secteur seulement si le cadre est assez grand pour la contenir.
      const header = box.w >= 70 && box.h >= 44 ? GROUP_HEADER : 0;
      const inner = { x: box.x + 1, y: box.y + header + 1, w: box.w - 2, h: box.h - header - 2 };
      return { group: box.item.group, box, header, tiles: squarify(box.item.group.items, inner) };
    });
  }

  function createGroup(layout, share) {
    const element = document.createElement('div');
    element.className = 'group';
    element.style.left = `${layout.box.x}px`;
    element.style.top = `${layout.box.y}px`;
    element.style.width = `${layout.box.w}px`;
    element.style.height = `${layout.box.h}px`;
    element.title = layout.group.name;

    if (layout.header > 0) {
      const label = document.createElement('span');
      label.className = 'group-label';
      label.textContent = share === null ? layout.group.name : `${layout.group.name} · ${share} %`;
      element.append(label);
    }
    return element;
  }

  function render(
    container,
    actions,
    { mode = 'lisse', favorites = new Set(), group = false, currency = 'FCFA', basePath = '/action' } = {}
  ) {
    const ctx = { currency, basePath };
    const width = container.clientWidth;
    // Plus haut que large sur mobile pour garder des cases lisibles.
    const baseHeight = width < 560 ? Math.max(420, width * 1.15) : Math.min(640, Math.max(380, width * 0.5));
    // Plus de sociétés (le NGX en compte ~150, la BRVM ~50) : la carte s'allonge pour garder des cases lisibles.
    const density = Math.min(1.8, Math.max(1, Math.sqrt(actions.length / 60)));
    const height = Math.round(baseHeight * density);
    container.style.height = `${height}px`;

    if (actions.length === 0 || width === 0) {
      container.replaceChildren();
      return;
    }

    const items = buildItems(actions, mode);
    const rect = { x: 0, y: 0, w: width, h: height };
    const fragment = document.createDocumentFragment();

    if (group && items.some((item) => item.action.secteur)) {
      const layouts = layoutGrouped(items, rect);
      const total = items.reduce((sum, item) => sum + item.weight, 0);
      // La part d'un secteur n'a de sens que pour les modes proportionnels à une capitalisation.
      const showShare = mode === 'cap' || mode === 'flot';
      for (const layout of layouts) {
        const share = showShare ? Math.round((layout.group.weight / total) * 100) : null;
        fragment.append(createGroup(layout, share));
      }
      for (const layout of layouts) {
        for (const box of layout.tiles) fragment.append(createTile(box, favorites, ctx));
      }
    } else {
      for (const box of squarify(items, rect)) fragment.append(createTile(box, favorites, ctx));
    }
    container.replaceChildren(fragment);
  }

  const api = {
    squarify,
    layoutGrouped,
    buildItems,
    colorFor,
    formatCap,
    SIZE_MODES,
    MAX_VARIATION,
    render
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    window.brvmHeatmap = api;
  }
})();
