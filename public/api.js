(() => {
  'use strict';

  // Page de documentation : sans ce script, tous les exemples restent lisibles (amélioration progressive).

  const PLACEHOLDER = 'https://votre-domaine.tld';
  const PREVIEW_LINES = 200;
  const origin = window.location.origin && window.location.origin !== 'null' ? window.location.origin : PLACEHOLDER;
  const $ = (id) => document.getElementById(id);
  const all = (selector, root = document) => [...root.querySelectorAll(selector)];
  const status = $('copy-status');

  all('code').forEach((code) => {
    if (code.textContent.includes(PLACEHOLDER)) {
      code.textContent = code.textContent.split(PLACEHOLDER).join(origin);
    }
  });

  function readPreference(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function savePreference(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Stockage indisponible : le choix n'est simplement pas mémorisé.
    }
  }

  // --- Copie ---------------------------------------------------------------------------------

  function announce(message) {
    if (status) status.textContent = message;
  }

  function feedback(button, label) {
    const original = button.dataset.originalLabel || button.textContent;
    button.dataset.originalLabel = original;
    button.textContent = label;
    button.disabled = true;
    window.setTimeout(() => {
      button.textContent = original;
      button.disabled = false;
    }, 1800);
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();

    try {
      return document.execCommand('copy');
    } finally {
      document.body.removeChild(textarea);
    }
  }

  all('.copy-btn').forEach((button) => {
    button.addEventListener('click', async () => {
      const target = $(button.dataset.copy);
      if (!target) return;

      try {
        const copied = await copyText(target.textContent);
        feedback(button, copied ? 'Copié !' : 'Échec');
        announce(copied ? 'Copié dans le presse-papiers.' : 'Copie impossible, sélectionnez le texte manuellement.');
      } catch {
        feedback(button, 'Échec');
        announce('Copie impossible, sélectionnez le texte manuellement.');
      }
    });
  });

  // --- Onglets -------------------------------------------------------------------------------

  all('[data-tabs]').forEach((group, groupIndex) => {
    const list = group.querySelector('.tab-list');
    const tabs = all('[data-tab]', list);
    const panels = all('[data-panel]', group);

    function select(tab) {
      tabs.forEach((other) => {
        const active = other === tab;
        other.setAttribute('aria-selected', String(active));
        other.tabIndex = active ? 0 : -1;
      });
      panels.forEach((panel) => {
        panel.hidden = panel.dataset.panel !== tab.dataset.tab;
      });
    }

    list.setAttribute('role', 'tablist');
    list.hidden = false;
    tabs.forEach((tab) => {
      const panel = panels.find((item) => item.dataset.panel === tab.dataset.tab);
      tab.id = `tab-${groupIndex}-${tab.dataset.tab}`;
      panel.id = `panel-${groupIndex}-${tab.dataset.tab}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', panel.id);
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      tab.addEventListener('click', () => select(tab));
    });

    // Flèches gauche et droite entre les onglets (usage clavier).
    list.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const current = tabs.indexOf(document.activeElement);
      if (current === -1) return;
      event.preventDefault();
      const next = tabs[(current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      select(next);
      next.focus();
    });

    select(tabs[0]);
  });

  // --- Marché des exemples (BRVM / NGX) ------------------------------------------------------

  const marketSwitch = document.querySelector('[data-market-switch]');
  const swappable = all('[data-swap]');
  swappable.forEach((element) => {
    element.dataset.original = element.textContent;
  });

  function toNgx(text) {
    return text
      .replace(/\/api\/cours/g, '/api/ngx/cours')
      .replace(/\/api\/historique/g, '/api/ngx/historique')
      .replace(/ONTBF/g, 'DANGCEM');
  }

  function setMarket(market) {
    swappable.forEach((element) => {
      element.textContent = market === 'ngx' ? toNgx(element.dataset.original) : element.dataset.original;
    });
    all('[data-only]').forEach((element) => {
      element.hidden = element.dataset.only !== market;
    });
    all('[data-market]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.market === market));
    });
    if ($('try-market')) {
      $('try-market').value = market;
      updateTry();
    }
  }

  // --- Essai en direct -----------------------------------------------------------------------

  const form = $('try-form');
  const DEFAULT_SYMBOL = { brvm: 'SNTS', ngx: 'DANGCEM' };
  let previousMarket = 'brvm';

  function currentRequest() {
    const market = $('try-market') ? $('try-market').value : 'brvm';
    const endpoint = $('try-endpoint').value;
    const symbol = $('try-symbol').value.trim().toUpperCase();
    const days = $('try-days').value.trim();
    const format = $('try-format').value;
    const base = market === 'ngx' ? '/api/ngx' : '/api';
    const params = new URLSearchParams();

    if (endpoint === 'visites') return { path: '/api/visites' };
    if (endpoint === 'health') return { path: '/health' };

    const path = `${base}/${endpoint === 'historique' ? 'historique' : 'cours'}`;
    if (endpoint === 'symbole' || endpoint === 'historique') params.set('symbole', symbol);
    if (endpoint === 'historique' && days) params.set('jours', days);
    if (format === 'csv') params.set('format', 'csv');
    const query = params.toString();
    return {
      path: query ? `${path}?${query}` : path,
      missingSymbol: (endpoint === 'symbole' || endpoint === 'historique') && !symbol
    };
  }

  function updateTry() {
    if (!form) return;
    const market = $('try-market') ? $('try-market').value : 'brvm';
    const endpoint = $('try-endpoint').value;
    const needsSymbol = endpoint === 'symbole' || endpoint === 'historique';

    form.querySelector('[data-field="symbol"]').hidden = !needsSymbol;
    form.querySelector('[data-field="days"]').hidden = endpoint !== 'historique';
    form.querySelector('[data-field="format"]').hidden = endpoint === 'visites' || endpoint === 'health';
    if ($('try-market')) $('try-market').disabled = endpoint === 'visites' || endpoint === 'health';

    if (market !== previousMarket) {
      $('try-symbol').value = DEFAULT_SYMBOL[market];
      $('try-symbol').setAttribute('list', `symbols-${market}`);
      previousMarket = market;
    }

    // La commande affichée ne contient jamais la clé saisie, seulement un repère.
    const key = $('try-key').value ? ' -H "X-API-Key: votre-cle-api"' : '';
    $('try-curl').textContent = `curl -s "${origin}${currentRequest().path}"${key}`;
  }

  function formatSize(bytes) {
    return bytes < 1024 ? `${bytes} o` : `${(bytes / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Ko`;
  }

  function preview(text) {
    let formatted = text;
    try {
      formatted = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // Réponse non JSON (CSV ou message texte) : affichée telle quelle.
    }
    const lines = formatted.split(/\r?\n/);
    if (lines.length <= PREVIEW_LINES) return formatted;
    return `${lines.slice(0, PREVIEW_LINES).join('\n')}\n… ${lines.length - PREVIEW_LINES} lignes non affichées`;
  }

  const SHOWN_HEADERS = [
    'content-type',
    'x-data-source',
    'x-data-updated-at',
    'cache-control',
    'ratelimit',
    'ratelimit-policy',
    'warning'
  ];

  function showResult({ label, kind, time, size, headers, body }) {
    $('try-result').hidden = false;
    const badge = $('try-status');
    badge.textContent = label;
    badge.className = `badge ${kind}`;
    $('try-time').textContent = time;
    $('try-size').textContent = size;

    const list = $('try-headers');
    list.replaceChildren();
    headers.forEach(([name, value]) => {
      const term = document.createElement('dt');
      term.textContent = name;
      const detail = document.createElement('dd');
      detail.textContent = value;
      list.append(term, detail);
    });
    $('try-body').textContent = body;
  }

  async function sendRequest(event) {
    event.preventDefault();
    const { path, missingSymbol } = currentRequest();
    if (missingSymbol) {
      $('try-symbol').focus();
      showResult({ label: 'Symbole requis', kind: 'negative', time: '', size: '', headers: [], body: 'Indiquez un symbole, par exemple SNTS.' });
      return;
    }

    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    submit.textContent = 'Envoi…';

    const headers = { Accept: 'application/json, text/csv' };
    const key = $('try-key').value.trim();
    if (key) headers['X-API-Key'] = key;

    const started = performance.now();
    try {
      const response = await fetch(path, { headers, cache: 'no-store' });
      const text = await response.text();
      showResult({
        label: `${response.status} ${response.ok ? 'OK' : 'Erreur'}`,
        kind: response.ok ? 'positive' : 'negative',
        time: `${Math.round(performance.now() - started)} ms`,
        size: formatSize(new Blob([text]).size),
        headers: SHOWN_HEADERS.filter((name) => response.headers.has(name)).map((name) => [name, response.headers.get(name)]),
        body: preview(text)
      });
    } catch (error) {
      showResult({ label: 'Échec réseau', kind: 'negative', time: '', size: '', headers: [], body: error.message });
    } finally {
      submit.disabled = false;
      submit.textContent = 'Envoyer la requête';
    }
  }

  if (form) {
    $('essayer').hidden = false;
    form.addEventListener('submit', sendRequest);
    form.addEventListener('input', updateTry);
    form.addEventListener('change', updateTry);
  }

  if (marketSwitch) {
    marketSwitch.hidden = false;
    all('[data-market]').forEach((button) => {
      button.addEventListener('click', () => {
        savePreference('brvm:doc-marche', button.dataset.market);
        setMarket(button.dataset.market);
      });
    });
    setMarket(readPreference('brvm:doc-marche') === 'ngx' ? 'ngx' : 'brvm');
  } else {
    updateTry();
  }

  // --- Sommaire ------------------------------------------------------------------------------

  const links = all('.doc-nav a');
  const sections = links.map((link) => document.querySelector(link.getAttribute('href'))).filter(Boolean);

  // Section courante : la dernière dont le titre a dépassé la zone des barres fixes.
  function highlight() {
    const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
    let current = sections[0];
    for (const section of sections) {
      if (atBottom || section.getBoundingClientRect().top <= 160) current = section;
    }
    links.forEach((link) => {
      if (current && link.getAttribute('href') === `#${current.id}`) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
  }

  let scheduled = false;
  window.addEventListener('scroll', () => {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(() => {
      scheduled = false;
      highlight();
    });
  }, { passive: true });
  highlight();

  // Un lien direct vers un endpoint l'ouvre.
  function openTarget() {
    const target = window.location.hash && document.getElementById(window.location.hash.slice(1));
    if (target && target.tagName === 'DETAILS') target.open = true;
  }
  window.addEventListener('hashchange', openTarget);
  openTarget();
})();
