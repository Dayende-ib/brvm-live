const cheerio = require('cheerio');
const { z } = require('zod');
const {
  fetchHtml,
  extractMaj,
  normalizeText,
  toNumber,
  sleep,
  USER_AGENT
} = require('./scraper');

// Données de référence de brvm.org : capitalisations (page /fr/capitalisations/0) et secteurs
// (pages /fr/capitalisations/<id>, une par secteur). Elles changent peu : le cours, lui, vient de
// la page des cours, qui est plus fraîche.

const societeSchema = z.object({
  symbole: z.string().trim().min(1).max(20),
  nom: z.string().trim().max(200),
  titres: z.number().nullable(),
  cours: z.number().nullable(),
  cap_flottante: z.number().nullable(),
  cap_globale: z.number().nullable(),
  poids_pct: z.number().nullable()
});

const indiceSchema = z.object({
  nom: z.string().trim().min(1).max(40),
  valeur: z.number().nullable(),
  variation_pct: z.number().nullable()
});

const capPayloadSchema = z.object({
  source: z.string(),
  maj: z.string().nullable(),
  scrapedAt: z.string(),
  societes: z.array(societeSchema).min(1),
  marche: z.object({
    capitalisation_actions: z.number().nullable(),
    capitalisation_obligations: z.number().nullable(),
    valeur_transactions: z.number().nullable(),
    indices: z.array(indiceSchema)
  })
});

const sectorsPayloadSchema = z.object({
  source: z.string(),
  scrapedAt: z.string(),
  secteurs: z.array(z.object({ nom: z.string().min(1), symboles: z.array(z.string()).min(1) })).min(1)
});

// En-tête normalisé (sans accents ni casse) ; les parenthèses sont conservées pour distinguer
// « capitalisation globale » de « capitalisation globale (%) ».
function norm(value) {
  return normalizeText(value)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

const CAP_COLUMNS = {
  'code obligation': 'symbole',
  symbole: 'symbole',
  nom: 'nom',
  'nombre de titres': 'titres',
  'cours du jour': 'cours',
  'capitalisation flottante': 'cap_flottante',
  'capitalisation globale': 'cap_globale',
  'capitalisation globale (%)': 'poids_pct'
};

function findCapTable($) {
  let found = null;
  $('table').each((_, table) => {
    const headers = $(table)
      .find('th')
      .map((__, th) => norm($(th).text()))
      .get();
    if (!headers.includes('capitalisation flottante') || !headers.includes('capitalisation globale')) return;

    const indexes = {};
    headers.forEach((header, index) => {
      const field = CAP_COLUMNS[header];
      if (field && indexes[field] === undefined) indexes[field] = index;
    });
    if (indexes.symbole === undefined || indexes.cap_globale === undefined) return;
    found = { table, indexes };
  });
  return found;
}

function parseCapTable($, found) {
  const { table, indexes } = found;
  const societes = [];
  $(table)
    .find('tbody tr')
    .each((_, row) => {
      const cells = $(row)
        .find('td')
        .map((__, cell) => normalizeText($(cell).text()))
        .get();
      const symbole = cells[indexes.symbole];
      if (!symbole) return;
      societes.push({
        symbole,
        nom: cells[indexes.nom] || '',
        titres: toNumber(cells[indexes.titres]),
        cours: toNumber(cells[indexes.cours]),
        cap_flottante: toNumber(cells[indexes.cap_flottante]),
        cap_globale: toNumber(cells[indexes.cap_globale]),
        poids_pct: toNumber(cells[indexes.poids_pct])
      });
    });
  return societes;
}

// Tableau « Activités du marché » : valeur des transactions, capitalisations et indices.
function parseMarket($) {
  const marche = {
    capitalisation_actions: null,
    capitalisation_obligations: null,
    valeur_transactions: null,
    indices: []
  };

  $('table').each((_, table) => {
    const title = norm($(table).find('th').first().text());
    if (title !== 'activites du marche') return;

    $(table)
      .find('tr')
      .each((__, row) => {
        const cells = $(row)
          .children('td')
          .map((___, cell) => normalizeText($(cell).text()))
          .get();
        if (cells.length < 2) return;

        const label = norm(cells[0]);
        const value = toNumber(cells[1]);
        if (label.startsWith('valeur des transactions')) marche.valeur_transactions = value;
        else if (label === 'capitalisation actions') marche.capitalisation_actions = value;
        else if (label.startsWith('capitalisation des obligations')) marche.capitalisation_obligations = value;
        else if (/^brvm[-\w]*$/i.test(cells[0])) {
          marche.indices.push({
            nom: cells[0].toUpperCase(),
            valeur: value,
            variation_pct: toNumber(cells[2])
          });
        }
      });
  });
  return marche;
}

function parseCapitalisations(html, source) {
  const $ = cheerio.load(html);
  const found = findCapTable($);
  if (!found) {
    throw new Error('Tableau des capitalisations introuvable : la structure du site a peut-être changé.');
  }

  const societes = parseCapTable($, found);
  if (societes.length === 0) throw new Error('Aucune société exploitable dans le tableau des capitalisations.');

  return capPayloadSchema.parse({
    source,
    maj: extractMaj($),
    scrapedAt: new Date().toISOString(),
    societes,
    marche: parseMarket($)
  });
}

// Liens des secteurs du menu : /fr/capitalisations/<id> (hors /0, la page « Tous »).
function parseSectorLinks(html) {
  const $ = cheerio.load(html);
  const links = new Map();
  $('a[href]').each((_, anchor) => {
    const match = ($(anchor).attr('href') || '').match(/^\/fr\/capitalisations\/(\d+)$/);
    const name = normalizeText($(anchor).text());
    if (match && match[1] !== '0' && name && !links.has(match[1])) links.set(match[1], name);
  });
  return [...links].map(([id, nom]) => ({ id, nom }));
}

function parseSectorSymbols(html) {
  const $ = cheerio.load(html);
  const found = findCapTable($);
  if (!found) return [];
  return parseCapTable($, found).map((societe) => societe.symbole);
}

function sectorUrl(capUrl, id) {
  return capUrl.replace(/\/\d+\/?$/, `/${id}`);
}

function createReferentielScrapers({ config, logger, fetchImpl = fetchHtml, delay = sleep }) {
  async function fetchWithRetries(url) {
    let lastError;
    for (let attempt = 0; attempt <= config.scrapeRetries; attempt += 1) {
      try {
        return await fetchImpl(url, { timeoutMs: config.scrapeTimeoutMs, userAgent: USER_AGENT });
      } catch (error) {
        lastError = error;
        if (error.retryable === false || attempt === config.scrapeRetries) break;
        const wait = 400 * 3 ** attempt;
        logger?.warn('Scraping BRVM (référentiel) : nouvelle tentative', {
          url,
          attempt: attempt + 1,
          delayMs: wait,
          error: error.message
        });
        await delay(wait);
      }
    }
    const wrapped = new Error(`Impossible de récupérer ${url} : ${lastError.message}`);
    wrapped.code = 'SCRAPE_FAILED';
    wrapped.cause = lastError;
    throw wrapped;
  }

  async function scrapeCapitalisations() {
    const html = await fetchWithRetries(config.capSourceUrl);
    return parseCapitalisations(html, config.capSourceUrl);
  }

  // Une requête pour la page principale puis une par secteur, espacées du délai demandé par brvm.org.
  async function scrapeSectors() {
    const mainHtml = await fetchWithRetries(config.capSourceUrl);
    const links = parseSectorLinks(mainHtml);
    if (links.length === 0) {
      throw new Error('Liens des secteurs introuvables : la structure du site a peut-être changé.');
    }

    const secteurs = [];
    for (const link of links) {
      if (config.scrapeRequestDelayMs > 0) await delay(config.scrapeRequestDelayMs);
      const html = await fetchWithRetries(sectorUrl(config.capSourceUrl, link.id));
      const symboles = parseSectorSymbols(html);
      if (symboles.length > 0) secteurs.push({ nom: link.nom, symboles });
    }

    return sectorsPayloadSchema.parse({
      source: config.capSourceUrl,
      scrapedAt: new Date().toISOString(),
      secteurs
    });
  }

  return { scrapeCapitalisations, scrapeSectors };
}

module.exports = {
  createReferentielScrapers,
  parseCapitalisations,
  parseSectorLinks,
  parseSectorSymbols,
  sectorUrl
};
