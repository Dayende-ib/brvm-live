const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { createTestContext, FIXTURE } = require('./helpers');
const { createMarket } = require('../src/market');
const { createCoursCache } = require('../src/cache');
const {
  parseCapitalisations,
  parseSectorLinks,
  parseSectorSymbols,
  sectorUrl,
  createReferentielScrapers
} = require('../src/referentiel');
const { layoutGrouped, buildItems } = require('../public/heatmap.js');

// Page imitant la structure réelle de brvm.org/fr/capitalisations/0.
function capPage(rows = DEFAULT_ROWS) {
  const body = rows
    .map(
      ([symbole, nom, titres, cours, flottante, globale, poids]) => `
      <tr><td>${symbole}</td><td>${nom}</td><td class="text-right">${titres}</td><td class="text-right">${cours}</td>
      <td class="text-right">${flottante}</td><td class="text-right">${globale}</td><td class="text-right">${poids}</td></tr>`
    )
    .join('');
  return `<html><body>
    <ul class="menu">
      <li><a href="/fr/capitalisations/0">Tous</a></li>
      <li><a href="/fr/capitalisations/198">Services Financiers</a></li>
      <li><a href="/fr/capitalisations/200">Télécommunications</a></li>
      <li><a href="/en/capitalisations/0">EN</a></li>
    </ul>
    <p>Dernière mise à jour : Vendredi, 20 novembre, 2026 - 22:45</p>
    <table><thead><tr><th>Top 5</th><th>Cours</th><th>Variation</th></tr></thead><tbody><tr><td>UNLC</td><td>44 000</td><td>7,37%</td></tr></tbody></table>
    <table><tr><th>Activités du marché</th></tr>
      <tr><td>Valeur des transactions</td><td>4 610 810 763 FCFA</td><td></td></tr>
      <tr><td>Capitalisation Actions</td><td>19 328 818 938 929 FCFA</td><td></td></tr>
      <tr><td>Capitalisation des obligations</td><td>13 424 990 989 851 FCFA</td><td></td></tr>
      <tr><td>BRVM-C</td><td class="text-right">492,89</td><td class="text-right">-0,21% <span></span></td><td></td></tr>
      <tr><td>BRVM-30</td><td class="text-right">238,73</td><td class="text-right">-0,29%</td><td></td></tr>
    </table>
    <table><thead><tr><th>Code obligation</th><th>Nom</th><th>Nombre de titres</th><th>Cours du jour</th>
      <th>Capitalisation flottante</th><th>Capitalisation globale</th><th>Capitalisation globale (%)</th></tr></thead>
      <tbody>${body}</tbody></table>
  </body></html>`;
}

const DEFAULT_ROWS = [
  ['ABJC', "SERVAIR ABIDJAN COTE D'IVOIRE", '10 912 000', '3 000', '6 547 140 000', '32 736 000 000', '0,17'],
  ['SNTS', 'SONATEL', '100 000 000', '20 000', '30 000 000 000', '2 000 000 000 000', '20,90']
];

describe('Référentiel : capitalisations', () => {
  it('lit les sociétés, la capitalisation et les indices', () => {
    const data = parseCapitalisations(capPage(), 'https://www.brvm.org/fr/capitalisations/0');

    assert.equal(data.maj, 'Vendredi, 20 novembre, 2026 - 22:45');
    assert.deepEqual(data.societes[0], {
      symbole: 'ABJC',
      nom: "SERVAIR ABIDJAN COTE D'IVOIRE",
      titres: 10912000,
      cours: 3000,
      cap_flottante: 6547140000,
      cap_globale: 32736000000,
      poids_pct: 0.17
    });
    assert.equal(data.marche.capitalisation_actions, 19328818938929);
    assert.equal(data.marche.capitalisation_obligations, 13424990989851);
    assert.equal(data.marche.valeur_transactions, 4610810763);
    assert.deepEqual(data.marche.indices, [
      { nom: 'BRVM-C', valeur: 492.89, variation_pct: -0.21 },
      { nom: 'BRVM-30', valeur: 238.73, variation_pct: -0.29 }
    ]);
  });

  it('distingue la capitalisation globale de son pourcentage', () => {
    const [abjc] = parseCapitalisations(capPage(), 'x').societes;
    assert.equal(abjc.cap_globale, 32736000000);
    assert.equal(abjc.poids_pct, 0.17);
  });

  it('refuse une page sans tableau de capitalisations', () => {
    assert.throws(() => parseCapitalisations('<html><body><table><tr><td>x</td></tr></table></body></html>', 'x'), /introuvable/);
  });

  it('découvre les secteurs dans le menu et ignore la page « Tous » et les autres langues', () => {
    assert.deepEqual(parseSectorLinks(capPage()), [
      { id: '198', nom: 'Services Financiers' },
      { id: '200', nom: 'Télécommunications' }
    ]);
    assert.deepEqual(parseSectorSymbols(capPage()), ['ABJC', 'SNTS']);
    assert.equal(sectorUrl('https://www.brvm.org/fr/capitalisations/0', 198), 'https://www.brvm.org/fr/capitalisations/198');
  });
});

describe('Référentiel : scraping des secteurs', () => {
  const config = {
    capSourceUrl: 'https://www.brvm.org/fr/capitalisations/0',
    scrapeRetries: 1,
    scrapeTimeoutMs: 1000,
    scrapeRequestDelayMs: 10000
  };

  it('espace les requêtes du délai demandé par brvm.org', async () => {
    const urls = [];
    const delays = [];
    const pages = {
      'https://www.brvm.org/fr/capitalisations/0': capPage(),
      'https://www.brvm.org/fr/capitalisations/198': capPage([DEFAULT_ROWS[0]]),
      'https://www.brvm.org/fr/capitalisations/200': capPage([DEFAULT_ROWS[1]])
    };
    const { scrapeSectors } = createReferentielScrapers({
      config,
      fetchImpl: async (url) => {
        urls.push(url);
        return pages[url];
      },
      delay: async (ms) => {
        delays.push(ms);
      }
    });

    const data = await scrapeSectors();
    assert.equal(urls.length, 3, 'page principale + un secteur chacun');
    assert.deepEqual(delays, [10000, 10000]);
    assert.deepEqual(
      data.secteurs.map((secteur) => [secteur.nom, secteur.symboles]),
      [
        ['Services Financiers', ['ABJC']],
        ['Télécommunications', ['SNTS']]
      ]
    );
  });

  it('retente une requête en échec puis abandonne avec une erreur claire', async () => {
    let calls = 0;
    const { scrapeCapitalisations } = createReferentielScrapers({
      config,
      fetchImpl: async () => {
        calls += 1;
        throw new Error('réseau indisponible');
      },
      delay: async () => {}
    });

    await assert.rejects(scrapeCapitalisations(), (error) => {
      assert.equal(error.code, 'SCRAPE_FAILED');
      return true;
    });
    assert.equal(calls, 2, '1 essai + 1 nouvelle tentative');
  });
});

function fakeCaches({ withSectors = true } = {}) {
  const cap = parseCapitalisations(
    capPage([
      ['ABJC', 'SERVAIR', '1 000', '3 000', '300 000', '3 000 000', '10'],
      ['ONTBF', 'ONTANG', '2 000', '15 000', '0', '30 000 000', '90']
    ]),
    'x'
  );
  const sectors = {
    secteurs: [
      { nom: 'Consommation Discrétionnaire', symboles: ['ABJC'] },
      { nom: 'Télécommunications', symboles: ['ONTBF'] }
    ]
  };
  return {
    capCache: { peek: () => ({ data: cap }) },
    sectorCache: withSectors ? { peek: () => ({ data: sectors }) } : { peek: () => null }
  };
}

describe('Marché : enrichissement des cours', () => {
  const actions = FIXTURE.actions; // ABJC clôture 3 400 · ONTBF 15 100 · SNTS 19 800

  it('recalcule la capitalisation avec le dernier cours', () => {
    const market = createMarket(fakeCaches());
    const [abjc, ontbf, snts] = market.enrich(actions);

    assert.equal(abjc.nombre_titres, 1000);
    assert.equal(abjc.capitalisation, 3_400_000, '1 000 titres × 3 400 (et non 3 000 de la page)');
    assert.equal(ontbf.capitalisation, 30_200_000);
    assert.equal(abjc.secteur, 'Consommation Discrétionnaire');
    assert.equal(snts.capitalisation, null, 'société absente de la page des capitalisations');
    assert.equal(snts.secteur, null);
  });

  it('applique le ratio de capital flottant à la capitalisation du jour', () => {
    const [abjc, ontbf] = createMarket(fakeCaches()).enrich(actions);
    assert.equal(abjc.capitalisation_flottante, 340_000, '10 % de flottant');
    assert.equal(ontbf.capitalisation_flottante, 0);
  });

  it('calcule le poids de chaque société dans le marché', () => {
    const enriched = createMarket(fakeCaches()).enrich(actions);
    const total = enriched.reduce((sum, action) => sum + (action.poids_pct ?? 0), 0);
    assert.ok(Math.abs(total - 100) < 0.05);
    assert.ok(enriched[1].poids_pct > enriched[0].poids_pct);
  });

  it('fonctionne sans secteurs, et sans aucune donnée de référence', () => {
    assert.equal(createMarket(fakeCaches({ withSectors: false })).enrich(actions)[0].secteur, null);
    assert.equal(createMarket().enrich(actions), actions, 'renvoie les cours tels quels');
    assert.equal(createMarket().summary(), null);
  });

  it('résume le marché avec la capitalisation recalculée et les indices', () => {
    const market = createMarket(fakeCaches());
    const summary = market.summary(market.enrich(actions));
    assert.equal(summary.capitalisation_actions, 33_600_000);
    assert.equal(summary.capitalisation_obligations, 13424990989851);
    assert.deepEqual(summary.indices.map((indice) => indice.nom), ['BRVM-C', 'BRVM-30']);
  });
});

describe('Marché : cache à clé séparée', () => {
  it('stocke chaque jeu de données sous sa propre clé', async () => {
    const store = new Map();
    const db = {
      getCache: (key) => store.get(key) ?? null,
      setCache: (key, value, updatedAt) => store.set(key, { value, updatedAt })
    };
    const make = (key, value) =>
      createCoursCache({ db, key, scraper: async () => value, logger: null, ttlMs: 1000, maxStaleMs: 5000 });

    await make('cours', { actions: [1] }).get();
    await make('capitalisations', { societes: [2] }).get();

    assert.deepEqual([...store.keys()].sort(), ['capitalisations', 'cours']);
    assert.deepEqual(store.get('capitalisations').value, { societes: [2] });
  });
});

describe('Marché : API et pages', () => {
  const ctx = createTestContext({
    env: { PUBLIC_URL: 'https://brvm.example.com' },
    market: createMarket(fakeCaches())
  });
  after(() => ctx.cleanup());

  it('ajoute secteur, capitalisation et résumé de marché à /api/cours', async () => {
    const response = await request(ctx.app).get('/api/cours');
    const abjc = response.body.actions.find((action) => action.symbole === 'ABJC');

    assert.equal(abjc.secteur, 'Consommation Discrétionnaire');
    assert.equal(abjc.capitalisation, 3_400_000);
    assert.equal(response.body.marche.indices[0].nom, 'BRVM-C');
    assert.ok(typeof response.body.marche.capitalisation_actions === 'number');
  });

  it('laisse le CSV inchangé', async () => {
    const response = await request(ctx.app).get('/api/cours?format=csv');
    assert.ok(response.text.startsWith('﻿symbole,nom,volume,cours_veille,ouverture,cloture,variation_pct\r\n'));
  });

  it('affiche capitalisation et indices sur l’accueil', async () => {
    const response = await request(ctx.app).get('/');
    assert.match(response.text, /Capitalisation/);
    assert.match(response.text, /<span class="indice-nom">BRVM-C<\/span>/);
    assert.match(response.text, /-0,21 %/);
  });

  it('affiche la fiche société avec secteur et capitalisation', async () => {
    const response = await request(ctx.app).get('/action/ABJC');
    assert.equal(response.status, 200);
    assert.match(response.text, /Fiche de la société ABJC/);
    assert.match(response.text, /Consommation Discrétionnaire/);
    assert.match(response.text, /3,4 M FCFA/);
    assert.match(response.text, /sur 2 pour la capitalisation/);
  });

  it('reste fonctionnel sans données de référence', async () => {
    const bare = createTestContext();
    try {
      const page = await request(bare.app).get('/action/ABJC');
      assert.equal(page.status, 200);
      assert.ok(!page.text.includes('Fiche de la société'));
      const api = await request(bare.app).get('/api/cours');
      assert.ok(!('marche' in api.body));
      assert.ok(!('capitalisation' in api.body.actions[0]));
    } finally {
      bare.cleanup();
    }
  });
});

describe('Carte du marché : capitalisation et secteurs', () => {
  const actions = [
    { symbole: 'A', capitalisation: 600, capitalisation_flottante: 100, secteur: 'Finance' },
    { symbole: 'B', capitalisation: 300, capitalisation_flottante: 0, secteur: 'Finance' },
    { symbole: 'C', capitalisation: 100, capitalisation_flottante: 50, secteur: 'Énergie' },
    { symbole: 'D', capitalisation: 50, capitalisation_flottante: 50, secteur: null }
  ];

  it('classe par capitalisation ou capitalisation flottante', () => {
    assert.deepEqual(buildItems(actions, 'cap').map((item) => item.action.symbole), ['A', 'B', 'C', 'D']);
    const floating = buildItems(actions, 'flot');
    assert.equal(floating[0].action.symbole, 'A');
    assert.ok(floating.every((item) => item.weight > 0), 'flottant nul : case minimale conservée');
  });

  it('regroupe les actions par secteur dans des cadres sans chevauchement', () => {
    const rect = { x: 0, y: 0, w: 600, h: 400 };
    const layouts = layoutGrouped(buildItems(actions, 'cap'), rect);

    assert.deepEqual(layouts.map((layout) => layout.group.name).sort(), ['Autres', 'Finance', 'Énergie']);
    assert.equal(layouts[0].group.name, 'Finance', 'le plus gros secteur en premier');

    for (const layout of layouts) {
      for (const tile of layout.tiles) {
        assert.ok(tile.x >= layout.box.x - 1e-6 && tile.y >= layout.box.y - 1e-6);
        assert.ok(tile.x + tile.w <= layout.box.x + layout.box.w + 1e-6);
        assert.ok(tile.y + tile.h <= layout.box.y + layout.box.h + 1e-6);
      }
    }
    const tiles = layouts.reduce((count, layout) => count + layout.tiles.length, 0);
    assert.equal(tiles, actions.length);
  });

  it('réserve une étiquette seulement aux cadres assez grands', () => {
    const layouts = layoutGrouped(buildItems(actions, 'cap'), { x: 0, y: 0, w: 600, h: 400 });
    assert.ok(layouts[0].header > 0);
    const tiny = layoutGrouped(buildItems(actions, 'cap'), { x: 0, y: 0, w: 80, h: 60 });
    assert.ok(tiny.some((layout) => layout.header === 0));
  });
});
