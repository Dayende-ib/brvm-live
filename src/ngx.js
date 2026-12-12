const { z } = require('zod');
const { USER_AGENT, sleep } = require('./scraper');

// Nigerian Exchange (NGX) : lecture de l'API JSON publique utilisée par la page « Equities price list »
// de ngxgroup.com. Deux sources : les cours du jour et l'annuaire des sociétés (noms, titres, 52 semaines).
// Les cours sont normalisés dans le même format que ceux de la BRVM (symbole, nom, volume, cours_veille,
// ouverture, cloture, variation_pct) pour réutiliser les pages, l'API, la carte et l'historique.

function number(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function text(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

const ACRONYMS = new Set(['ict', 'reit']);
const CONNECTORS = new Set(['and', 'of', 'the']);

// « FINANCIAL SERVICES » -> « Financial Services » ; « OIL AND GAS » -> « Oil and Gas » ; « ICT » reste « ICT ».
function titleCase(value) {
  return text(value)
    .toLowerCase()
    .split(' ')
    .map((word, index) => {
      if (ACRONYMS.has(word)) return word.toUpperCase();
      if (index > 0 && CONNECTORS.has(word)) return word;
      return word.replace(/(^|[/-])([a-zà-ÿ])/g, (_, separator, letter) => `${separator}${letter.toUpperCase()}`);
    })
    .join(' ');
}

function round(value, digits = 2) {
  return Number(value.toFixed(digits));
}

// Variation du jour calculée avec la veille et la clôture (plus fiable que PercChange, souvent vide).
function variationOf(row) {
  const previous = number(row.PrevClosingPrice);
  const close = number(row.ClosePrice);
  if (previous !== null && previous > 0 && close !== null) return round(((close - previous) / previous) * 100);
  return number(row.PercChange);
}

const actionSchema = z.object({
  symbole: z.string().min(1).max(20),
  nom: z.string().max(200),
  volume: z.number().nullable(),
  cours_veille: z.number().nullable(),
  ouverture: z.number().nullable(),
  cloture: z.number(),
  variation_pct: z.number().nullable(),
  plus_haut: z.number().nullable(),
  plus_bas: z.number().nullable(),
  transactions: z.number().nullable(),
  valeur: z.number().nullable(),
  secteur: z.string().nullable(),
  compartiment: z.string().nullable()
});

const equitiesSchema = z.object({
  source: z.string(),
  maj: z.string().nullable(),
  scrapedAt: z.string(),
  actions: z.array(actionSchema).min(1)
});

const societeSchema = z.object({
  symbole: z.string().min(1).max(20),
  nom: z.string().max(200),
  isin: z.string().nullable(),
  titres: z.number().nullable(),
  capitalisation: z.number().nullable(),
  secteur: z.string().nullable(),
  activite: z.string().nullable(),
  site_web: z.string().nullable(),
  plus_haut_52s: z.number().nullable(),
  plus_bas_52s: z.number().nullable()
});

const directorySchema = z.object({
  source: z.string(),
  scrapedAt: z.string(),
  societes: z.array(societeSchema).min(1)
});

function parseEquities(json, source) {
  if (!Array.isArray(json) || json.length === 0) {
    throw new Error('Réponse du NGX inattendue : liste des cours vide ou absente.');
  }

  const seen = new Set();
  const actions = [];
  let latest = null;

  for (const row of json) {
    const symbole = text(row?.Symbol).toUpperCase();
    const close = number(row?.ClosePrice);
    if (!symbole || close === null || seen.has(symbole)) continue;
    seen.add(symbole);

    const day = typeof row.TradeDate === 'string' ? row.TradeDate.slice(0, 10) : null;
    if (day && (!latest || day > latest)) latest = day;

    actions.push({
      symbole,
      nom: text(row.Company2) || symbole,
      volume: number(row.Volume),
      cours_veille: number(row.PrevClosingPrice),
      ouverture: number(row.OpeningPrice),
      cloture: close,
      variation_pct: variationOf(row),
      plus_haut: number(row.HighPrice),
      plus_bas: number(row.LowPrice),
      transactions: number(row.Trades),
      valeur: number(row.Value),
      secteur: text(row.Sector) ? titleCase(row.Sector) : null,
      compartiment: text(row.Market) || null
    });
  }

  if (actions.length === 0) throw new Error('Aucune ligne de cotation exploitable dans la réponse du NGX.');

  return equitiesSchema.parse({
    source,
    maj: latest,
    scrapedAt: new Date().toISOString(),
    actions
  });
}

// Site web de la société : accepté seulement s'il ressemble à un nom de domaine, jamais recopié tel quel.
function cleanWebsite(value) {
  const raw = text(value).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(\/[\w\-./%]*)?$/i.test(raw) ? raw.toLowerCase() : null;
}

function parseDirectory(json, source) {
  if (!Array.isArray(json) || json.length === 0) {
    throw new Error('Réponse du NGX inattendue : annuaire des sociétés vide ou absent.');
  }

  const seen = new Set();
  const societes = [];
  for (const row of json) {
    const symbole = text(row?.Symbol).toUpperCase();
    if (!symbole || seen.has(symbole)) continue;
    seen.add(symbole);

    societes.push({
      symbole,
      nom: text(row.CompanyName) || symbole,
      isin: text(row.InternationSecIN) || null,
      titres: number(row.SharesOutstanding),
      capitalisation: number(row.MarketCap),
      secteur: text(row.Sector) ? titleCase(row.Sector) : null,
      activite: text(row.NatureofBusiness) || null,
      site_web: cleanWebsite(row.Website),
      plus_haut_52s: number(row.HIGH52WK_PRICE),
      plus_bas_52s: number(row.LOW52WK_PRICE)
    });
  }

  return directorySchema.parse({ source, scrapedAt: new Date().toISOString(), societes });
}

async function fetchJson(url, { timeoutMs, userAgent }) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'follow',
    headers: { 'User-Agent': userAgent, Accept: 'application/json', 'Accept-Language': 'en' }
  });

  if (!response.ok) {
    const error = new Error(`ngxgroup.com a répondu HTTP ${response.status}`);
    error.httpStatus = response.status;
    error.retryable = response.status >= 500 || response.status === 429;
    throw error;
  }
  return response.json();
}

function createNgxScrapers({ config, logger, fetchImpl = fetchJson, delay = sleep }) {
  async function fetchWithRetries(url) {
    let lastError;
    for (let attempt = 0; attempt <= config.scrapeRetries; attempt += 1) {
      try {
        return await fetchImpl(url, { timeoutMs: config.scrapeTimeoutMs, userAgent: USER_AGENT });
      } catch (error) {
        lastError = error;
        if (error.retryable === false || attempt === config.scrapeRetries) break;
        const wait = 400 * 3 ** attempt;
        logger?.warn('Scraping NGX : nouvelle tentative', { attempt: attempt + 1, delayMs: wait, error: error.message });
        await delay(wait);
      }
    }
    const wrapped = new Error(`Impossible de récupérer les données du NGX : ${lastError.message}`);
    wrapped.code = 'SCRAPE_FAILED';
    wrapped.cause = lastError;
    throw wrapped;
  }

  async function scrapeEquities() {
    return parseEquities(await fetchWithRetries(config.ngx.sourceUrl), config.ngx.sourceUrl);
  }

  async function scrapeDirectory() {
    return parseDirectory(await fetchWithRetries(config.ngx.directoryUrl), config.ngx.directoryUrl);
  }

  return { scrapeEquities, scrapeDirectory };
}

// Enrichit les cours du NGX avec l'annuaire : nom complet, nombre de titres, capitalisation recalculée
// avec le dernier cours, plus haut et plus bas sur 52 semaines. Même interface que src/market.js.
function createNgxMarket({ directoryCache = null } = {}) {
  function directory() {
    const data = directoryCache?.peek?.()?.data;
    return new Map((data?.societes ?? []).map((societe) => [societe.symbole, societe]));
  }

  function enrich(actions) {
    const societes = directory();

    const enriched = actions.map((action) => {
      const societe = societes.get(action.symbole.toUpperCase());
      const titres = societe?.titres ?? null;
      const capitalisation =
        titres !== null && typeof action.cloture === 'number' ? titres * action.cloture : (societe?.capitalisation ?? null);

      return {
        ...action,
        nom: societe?.nom || action.nom,
        secteur: action.secteur ?? societe?.secteur ?? null,
        nombre_titres: titres,
        capitalisation: capitalisation === null ? null : Math.round(capitalisation),
        poids_pct: null,
        isin: societe?.isin ?? null,
        activite: societe?.activite ?? null,
        site_web: societe?.site_web ?? null,
        plus_haut_52s: societe?.plus_haut_52s ?? null,
        plus_bas_52s: societe?.plus_bas_52s ?? null
      };
    });

    const total = enriched.reduce((sum, action) => sum + (action.capitalisation ?? 0), 0);
    if (total > 0) {
      for (const action of enriched) {
        if (action.capitalisation !== null) action.poids_pct = round((action.capitalisation / total) * 100);
      }
    }
    return enriched;
  }

  // Résumé du marché : capitalisation totale, valeur et nombre de transactions du jour.
  function summary(enrichedActions = []) {
    if (enrichedActions.length === 0) return null;
    const sum = (field) => enrichedActions.reduce((total, action) => total + (action[field] ?? 0), 0);
    const capitalisation = sum('capitalisation');
    return {
      capitalisation_actions: capitalisation > 0 ? Math.round(capitalisation) : null,
      valeur_transactions: Math.round(sum('valeur')),
      nombre_transactions: sum('transactions'),
      indices: []
    };
  }

  return { enrich, summary };
}

module.exports = {
  createNgxScrapers,
  createNgxMarket,
  parseEquities,
  parseDirectory,
  cleanWebsite,
  titleCase
};
