const { escapeHtml } = require('./utils/html');

const SITE_NAME = 'BRVM Live';
const SOURCE_URL = 'https://www.brvm.org/fr/cours-actions/0';
const OG_IMAGE = { path: '/og-image.png', width: 1546, height: 798, alt: 'Tableau des cours des actions de la BRVM sur BRVM Live' };

const numberFormatter = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const integerFormatter = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const dateTimeFormatters = new Map();

function dateTimeFormatter(timeZone) {
  if (!dateTimeFormatters.has(timeZone)) {
    dateTimeFormatters.set(
      timeZone,
      new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone })
    );
  }
  return dateTimeFormatters.get(timeZone);
}

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function formatNumber(value) {
  return isNumber(value) ? numberFormatter.format(value) : '-';
}

function formatVolume(value) {
  return isNumber(value) ? integerFormatter.format(value) : '-';
}

function formatVariation(value) {
  if (!isNumber(value)) return '-';
  return `${value > 0 ? '+' : ''}${numberFormatter.format(value)} %`;
}

function variationClass(value) {
  if (!isNumber(value) || value === 0) return 'neutral';
  return value > 0 ? 'positive' : 'negative';
}

// Date et heure dans le fuseau du marché (Abidjan par défaut ; Lagos pour le NGX).
function formatDateTime(ms, market = null) {
  const timeZone = market?.timeZone ?? 'Africa/Abidjan';
  const label = market?.timeZoneLabel ?? 'heure d’Abidjan';
  return ms ? `${dateTimeFormatter(timeZone).format(new Date(ms))} (${label})` : '-';
}

// URL publique du site : PUBLIC_URL en priorité, sinon l'hôte de la requête.
function siteUrl(config, req) {
  if (config.publicUrl) return config.publicUrl;
  return `${req.protocol}://${req.get('host')}`;
}

function actionPath(symbole, market = null) {
  return `${market?.actionBase ?? '/action'}/${encodeURIComponent(symbole)}`;
}

// JSON-LD sûr à insérer dans le HTML (aucun "</script>" possible).
function jsonLd(data) {
  const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  return `<script type="application/ld+json">${json}</script>`;
}

function headTags({ title, description, url, type = 'website', robots = 'index, follow', structuredData = [] }) {
  const origin = new URL(url).origin;
  const image = `${origin}${OG_IMAGE.path}`;
  const tags = [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    `<meta name="robots" content="${escapeHtml(robots)}">`,
    `<link rel="canonical" href="${escapeHtml(url)}">`,
    `<meta property="og:site_name" content="${SITE_NAME}">`,
    `<meta property="og:locale" content="fr_FR">`,
    `<meta property="og:type" content="${escapeHtml(type)}">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:url" content="${escapeHtml(url)}">`,
    `<meta property="og:image" content="${escapeHtml(image)}">`,
    `<meta property="og:image:type" content="image/png">`,
    `<meta property="og:image:width" content="${OG_IMAGE.width}">`,
    `<meta property="og:image:height" content="${OG_IMAGE.height}">`,
    `<meta property="og:image:alt" content="${escapeHtml(OG_IMAGE.alt)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${escapeHtml(title)}">`,
    `<meta name="twitter:description" content="${escapeHtml(description)}">`,
    `<meta name="twitter:image" content="${escapeHtml(image)}">`,
    `<meta name="twitter:image:alt" content="${escapeHtml(OG_IMAGE.alt)}">`,
    ...structuredData.map(jsonLd)
  ];
  return tags.join('\n  ');
}

function marketSummary(actions) {
  const hausses = actions.filter((action) => action.variation_pct > 0).length;
  const baisses = actions.filter((action) => action.variation_pct < 0).length;
  const volume = actions.reduce((sum, action) => sum + (isNumber(action.volume) ? action.volume : 0), 0);
  return { total: actions.length, hausses, baisses, stables: actions.length - hausses - baisses, volume };
}

function metricCard(label, value, detail) {
  return `<article class="metric">
        <p class="metric-label">${escapeHtml(label)}</p>
        <p class="metric-value">${escapeHtml(value)}</p>
        <p class="metric-detail">${escapeHtml(detail)}</p>
      </article>`;
}

// Capitalisation lisible : « 32,7 Md FCFA » (milliards), « 19 329 Md FCFA », « 850 M FCFA ».
function formatCapitalisation(value, currency = 'FCFA') {
  if (!isNumber(value)) return '-';
  if (value >= 1e9) {
    const billions = value / 1e9;
    const formatter = billions >= 100 ? integerFormatter : numberFormatter;
    return `${formatter.format(billions)} Md ${currency}`;
  }
  if (value >= 1e6) return `${numberFormatter.format(value / 1e6)} M ${currency}`;
  return `${integerFormatter.format(value)} ${currency}`;
}

function marketMetrics(actions, marche = null, market = null) {
  const summary = marketSummary(actions);
  const cards = [
    metricCard('Actions cotées', integerFormatter.format(summary.total), 'dans le tableau'),
    metricCard('Hausses', integerFormatter.format(summary.hausses), 'variation positive'),
    metricCard('Baisses', integerFormatter.format(summary.baisses), 'variation négative'),
    metricCard('Volume total', integerFormatter.format(summary.volume), 'titres échangés')
  ];
  if (marche && isNumber(marche.capitalisation_actions)) {
    cards.push(
      metricCard('Capitalisation', formatCapitalisation(marche.capitalisation_actions, market?.currency), 'des actions cotées')
    );
  }
  return cards.join('\n      ');
}

// Indices BRVM (composite, BRVM-30, prestige) : valeur et variation du jour.
function indicesList(marche) {
  return (marche?.indices ?? [])
    .map(
      (indice) => `<li>
        <span class="indice-nom">${escapeHtml(indice.nom)}</span>
        <strong>${formatNumber(indice.valeur)}</strong>
        <span class="badge ${variationClass(indice.variation_pct)}">${formatVariation(indice.variation_pct)}</span>
      </li>`
    )
    .join('\n      ');
}

// Lignes du tableau rendues côté serveur ; app.js les remplace ensuite (étoiles, tri, recherche).
function actionRows(actions, market = null) {
  return actions
    .slice()
    .sort((a, b) => a.symbole.localeCompare(b.symbole, 'fr'))
    .map(
      (action) => `<tr>
              <td class="symbole"><a href="${actionPath(action.symbole, market)}">${escapeHtml(action.symbole)}</a></td>
              <td class="nom">${escapeHtml(action.nom)}</td>
              <td class="numeric">${formatVolume(action.volume)}</td>
              <td class="numeric">${formatNumber(action.cours_veille)}</td>
              <td class="numeric">${formatNumber(action.ouverture)}</td>
              <td class="numeric">${formatNumber(action.cloture)}</td>
              <td class="numeric"><span class="badge ${variationClass(action.variation_pct)}">${formatVariation(action.variation_pct)}</span></td>
            </tr>`
    )
    .join('\n            ');
}

function organizationLd(baseUrl) {
  return {
    '@type': 'Organization',
    name: SITE_NAME,
    url: `${baseUrl}/`,
    logo: `${baseUrl}/favicon.svg`
  };
}

function homeStructuredData({ baseUrl, updatedAt, total, market }) {
  const page = `${baseUrl}${market.sitePath}`;
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: SITE_NAME,
      url: page,
      inLanguage: 'fr',
      description: `Cours des actions ${market.atFull}.`
    },
    {
      '@context': 'https://schema.org',
      '@type': 'Dataset',
      name: market.datasetName,
      description: market.datasetDescription(total),
      url: page,
      inLanguage: 'fr',
      isAccessibleForFree: true,
      keywords: market.keywords,
      spatialCoverage: market.spatialCoverage,
      ...(updatedAt ? { dateModified: new Date(updatedAt).toISOString() } : {}),
      isBasedOn: market.sourceUrl,
      creator: organizationLd(baseUrl),
      distribution: [
        {
          '@type': 'DataDownload',
          encodingFormat: 'application/json',
          contentUrl: `${baseUrl}${market.coursApi}`
        },
        {
          '@type': 'DataDownload',
          encodingFormat: 'text/csv',
          contentUrl: `${baseUrl}${market.coursApi}?format=csv`
        }
      ]
    }
  ];
}

function breadcrumbLd(baseUrl, items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: `${baseUrl}${item.path}`
    }))
  };
}

module.exports = {
  SITE_NAME,
  SOURCE_URL,
  OG_IMAGE,
  formatNumber,
  formatVolume,
  formatVariation,
  variationClass,
  formatDateTime,
  formatCapitalisation,
  indicesList,
  siteUrl,
  actionPath,
  jsonLd,
  headTags,
  marketSummary,
  marketMetrics,
  actionRows,
  homeStructuredData,
  breadcrumbLd
};
