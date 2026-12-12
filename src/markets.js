// Profils des marchés suivis. Tout ce qui diffère d'un marché à l'autre (adresses, devise, textes)
// est ici : les pages, l'API et le JavaScript de la page d'accueil sont partagés.

const BRVM = {
  id: 'brvm',
  name: 'BRVM',
  navLabel: 'BRVM',
  homeLabel: 'Cours BRVM',
  currency: 'FCFA',
  pagePath: '/',
  actionBase: '/action',
  coursApi: '/api/cours',
  historyApi: '/api/historique',
  timeZone: 'Africa/Abidjan',
  timeZoneLabel: 'heure d’Abidjan',
  sourceName: 'brvm.org',
  sourceUrl: 'https://www.brvm.org/fr/cours-actions/0',
  companySourceUrl: 'https://www.brvm.org/fr/capitalisations/0',
  at: 'à la BRVM',
  atFull: 'à la Bourse Régionale des Valeurs Mobilières',
  ofName: 'de la BRVM',
  sitePath: '/',
  indicesLabel: 'Indices BRVM',
  ogAlt: 'Tableau des cours des actions de la BRVM sur BRVM Live',
  keywords: ['BRVM', 'bourse', 'actions', 'UEMOA', 'Abidjan', 'cours de bourse', 'FCFA'],
  homeTitle: 'Cours BRVM en direct : toutes les actions de la Bourse d’Abidjan | BRVM Live',
  homeDescription: (total) =>
    `Cours de clôture, variations et volumes des ${total || ''} actions cotées à la BRVM ` +
    '(Bourse Régionale des Valeurs Mobilières), mis à jour automatiquement. Export CSV et API gratuite.',
  heroEyebrow: 'Bourse Régionale des Valeurs Mobilières',
  heroTitle: 'Cours des actions de la BRVM',
  lede: ({ total, ttl, sourceLink }) =>
    `Cours de clôture, variations et volumes des ${total} actions cotées à la Bourse d’Abidjan, ` +
    `d’après les données publiques de ${sourceLink}, rafraîchies toutes les ${ttl}.`,
  caption: 'Cours des actions de la BRVM',
  datasetName: 'Cours des actions de la BRVM',
  datasetDescription: (total) =>
    `Cours de la veille, d’ouverture et de clôture, variation en pourcentage et volume échangé ` +
    `des ${total || ''} actions cotées à la Bourse Régionale des Valeurs Mobilières (BRVM), ` +
    'mis à jour automatiquement à partir du site officiel brvm.org.',
  spatialCoverage: 'UEMOA (Afrique de l’Ouest)'
};

const NGX = {
  id: 'ngx',
  name: 'NGX',
  navLabel: 'NGX',
  homeLabel: 'Cours NGX',
  currency: '₦',
  pagePath: '/ngx',
  actionBase: '/ngx/action',
  coursApi: '/api/ngx/cours',
  historyApi: '/api/ngx/historique',
  timeZone: 'Africa/Lagos',
  timeZoneLabel: 'heure de Lagos',
  sourceName: 'ngxgroup.com',
  sourceUrl: 'https://ngxgroup.com/exchange/data/equities-price-list/',
  companySourceUrl: 'https://ngxgroup.com/exchange/trade/equities/listed-companies/',
  at: 'à la bourse nigériane (NGX)',
  atFull: 'à la Nigerian Exchange (NGX), la bourse de Lagos',
  ofName: 'du NGX',
  sitePath: '/ngx',
  indicesLabel: 'Indices NGX',
  ogAlt: 'Tableau des cours des actions du NGX sur BRVM Live',
  keywords: ['NGX', 'Nigerian Exchange', 'bourse', 'actions', 'Nigeria', 'Lagos', 'naira', 'cours de bourse'],
  homeTitle: 'Cours NGX en direct : toutes les actions de la bourse de Lagos | BRVM Live',
  homeDescription: (total) =>
    `Cours de clôture, variations, volumes et capitalisations des ${total || ''} actions cotées à la Nigerian ` +
    'Exchange (NGX, Lagos), en naira, mis à jour automatiquement. Export CSV et API gratuite.',
  heroEyebrow: 'Nigerian Exchange · Lagos',
  heroTitle: 'Cours des actions du NGX',
  lede: ({ total, ttl, sourceLink }) =>
    `Cours de clôture, variations et volumes des ${total} actions cotées à la bourse de Lagos, en naira, ` +
    `d’après les données publiques de ${sourceLink}, rafraîchies toutes les ${ttl}.`,
  caption: 'Cours des actions du NGX',
  datasetName: 'Cours des actions du NGX',
  datasetDescription: (total) =>
    `Cours de la veille, d’ouverture, de clôture, plus haut, plus bas, variation en pourcentage et volume ` +
    `des ${total || ''} actions cotées à la Nigerian Exchange (NGX), en naira, ` +
    'mis à jour automatiquement à partir du site officiel ngxgroup.com.',
  spatialCoverage: 'Nigeria'
};

const MARKETS = { brvm: BRVM, ngx: NGX };

module.exports = { MARKETS, BRVM, NGX };
