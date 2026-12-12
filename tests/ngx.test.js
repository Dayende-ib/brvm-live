const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { createTestContext } = require('./helpers');
const {
  parseEquities,
  parseDirectory,
  cleanWebsite,
  titleCase,
  createNgxScrapers,
  createNgxMarket
} = require('../src/ngx');
const { parseMajDay } = require('../src/history');
const { isTrackedPath } = require('../src/middleware/visits');

// Lignes imitant la réponse de https://doclib.ngxgroup.com/REST/api/statistics/equities/
const RAW_EQUITIES = [
  { Symbol: 'DANGCEM', PrevClosingPrice: 1190.7, OpeningPrice: 1190.7, HighPrice: null, LowPrice: null, ClosePrice: 1190.7, Change: null, PercChange: null, Trades: 844, Volume: 271102, Value: 290733357.7, Market: 'Premium Board', Sector: 'INDUSTRIAL GOODS', Company2: 'DANGCEM ', TradeDate: '2026-12-11T00:00:00' },
  { Symbol: 'ZENITHBANK', PrevClosingPrice: 100, OpeningPrice: 100, HighPrice: 110, LowPrice: 99, ClosePrice: 110, Change: 10, PercChange: null, Trades: 50, Volume: 1000, Value: 110000, Market: 'Premium Board', Sector: 'FINANCIAL SERVICES', Company2: 'ZENITHBANK ', TradeDate: '2026-12-11T00:00:00' },
  { Symbol: 'ACCESSCORP', PrevClosingPrice: 24.65, OpeningPrice: 24.65, HighPrice: 24.65, LowPrice: 24.1, ClosePrice: 24.1, Change: -0.55, PercChange: -2.23, Trades: 10, Volume: 500, Value: 12050, Market: 'Main Board', Sector: 'FINANCIAL SERVICES', Company2: 'ACCESSCORP ', TradeDate: '2026-12-10T00:00:00' },
  { Symbol: 'DANGCEM', ClosePrice: 1, TradeDate: '2026-12-11T00:00:00' }, // doublon
  { Symbol: 'SANSCOURS', ClosePrice: null, TradeDate: '2026-12-11T00:00:00' }, // pas de cours
  { Symbol: '', ClosePrice: 5 }
];

const RAW_DIRECTORY = [
  { Symbol: 'DANGCEM', CompanyName: 'DANGOTE CEMENT PLC', InternationSecIN: 'NGDANGCEM008', SharesOutstanding: 1000, MarketCap: 999, Sector: 'INDUSTRIAL GOODS', NatureofBusiness: 'Production and Sale of Cement', Website: 'www.dangotecement.com', HIGH52WK_PRICE: 1490, LOW52WK_PRICE: 609 },
  { Symbol: 'ZENITHBANK', CompanyName: 'ZENITH BANK PLC', SharesOutstanding: 2000, MarketCap: 1, Sector: 'FINANCIAL SERVICES', Website: 'javascript:alert(1)', HIGH52WK_PRICE: null, LOW52WK_PRICE: null }
];

function ngxData() {
  return parseEquities(RAW_EQUITIES, 'https://doclib.ngxgroup.com/x');
}

function fakeNgx() {
  const data = ngxData();
  const directory = parseDirectory(RAW_DIRECTORY, 'x');
  const cache = {
    get: async () => ({ data, updatedAt: Date.now(), ageMs: 0, stale: false, source: 'cache' }),
    peek: () => ({ data, updatedAt: Date.now(), ageMs: 0, stale: false }),
    status: () => ({ present: true, updatedAt: Date.now(), ageMs: 0, actions: data.actions.length, maj: data.maj })
  };
  return { cache, market: createNgxMarket({ directoryCache: { peek: () => ({ data: directory }) } }) };
}

describe('NGX : lecture des cours', () => {
  it('normalise les cours dans le format commun avec les extrêmes du jour', () => {
    const data = ngxData();
    assert.equal(data.actions.length, 3, 'doublon, cours manquant et symbole vide écartés');
    assert.equal(data.maj, '2026-12-11', 'séance la plus récente');

    const zenith = data.actions.find((action) => action.symbole === 'ZENITHBANK');
    assert.deepEqual(
      [zenith.cloture, zenith.cours_veille, zenith.plus_haut, zenith.plus_bas, zenith.transactions, zenith.valeur],
      [110, 100, 110, 99, 50, 110000]
    );
    assert.equal(zenith.secteur, 'Financial Services');
    assert.equal(zenith.compartiment, 'Premium Board');
  });

  it('calcule la variation avec la veille et la clôture', () => {
    const [dangcem, zenith, access] = ngxData().actions;
    assert.equal(dangcem.variation_pct, 0);
    assert.equal(zenith.variation_pct, 10);
    assert.equal(access.variation_pct, -2.23);
  });

  it('refuse une réponse vide ou inattendue', () => {
    assert.throws(() => parseEquities([], 'x'), /vide/);
    assert.throws(() => parseEquities({ erreur: 1 }, 'x'), /vide|absente/);
    assert.throws(() => parseEquities([{ Symbol: 'A', ClosePrice: null }], 'x'), /Aucune ligne/);
  });

  it('met les noms de secteur en forme', () => {
    assert.equal(titleCase('OIL AND GAS'), 'Oil and Gas');
    assert.equal(titleCase('  ICT '), 'ICT');
    assert.equal(titleCase('CONSUMER GOODS'), 'Consumer Goods');
  });

  it('lit la date ISO de séance', () => {
    assert.equal(parseMajDay('2026-12-11T00:00:00'), '2026-12-11');
    assert.equal(parseMajDay('2026-13-40'), null);
  });
});

describe('NGX : annuaire et enrichissement', () => {
  it('n’accepte comme site web qu’un nom de domaine', () => {
    assert.equal(cleanWebsite('www.dangotecement.com'), 'www.dangotecement.com');
    assert.equal(cleanWebsite('https://Example.com/a/'), 'example.com/a');
    assert.equal(cleanWebsite('javascript:alert(1)'), null);
    assert.equal(cleanWebsite('"><script>'), null);
    assert.equal(cleanWebsite(null), null);
  });

  it('ajoute nom, titres, capitalisation recalculée et 52 semaines', () => {
    const { market } = fakeNgx();
    const [dangcem, zenith] = market.enrich(ngxData().actions);

    assert.equal(dangcem.nom, 'DANGOTE CEMENT PLC');
    assert.equal(dangcem.nombre_titres, 1000);
    assert.equal(dangcem.capitalisation, 1190700, '1 000 titres × 1 190,7 ₦ (et non MarketCap de l’annuaire)');
    assert.equal(dangcem.plus_haut_52s, 1490);
    assert.equal(dangcem.site_web, 'www.dangotecement.com');
    assert.equal(zenith.site_web, null, 'adresse non valide ignorée');
    assert.equal(zenith.capitalisation, 220000);

    const total = [dangcem, zenith].reduce((sum, action) => sum + action.poids_pct, 0);
    assert.ok(Math.abs(total - 100) < 0.5);
  });

  it('fonctionne sans annuaire et résume le marché', () => {
    const market = createNgxMarket();
    const actions = market.enrich(ngxData().actions);
    assert.equal(actions[0].nom, 'DANGCEM');
    assert.equal(actions[0].capitalisation, null);

    const summary = fakeNgx().market.summary(fakeNgx().market.enrich(ngxData().actions));
    assert.equal(summary.nombre_transactions, 904);
    assert.deepEqual(summary.indices, []);
    assert.equal(market.summary([]), null);
  });
});

describe('NGX : scraping', () => {
  const config = {
    scrapeRetries: 1,
    scrapeTimeoutMs: 1000,
    ngx: { sourceUrl: 'https://doclib.example/equities', directoryUrl: 'https://doclib.example/directory' }
  };

  it('lit les deux sources', async () => {
    const urls = [];
    const { scrapeEquities, scrapeDirectory } = createNgxScrapers({
      config,
      fetchImpl: async (url) => {
        urls.push(url);
        return url.endsWith('equities') ? RAW_EQUITIES : RAW_DIRECTORY;
      }
    });
    assert.equal((await scrapeEquities()).actions.length, 3);
    assert.equal((await scrapeDirectory()).societes.length, 2);
    assert.deepEqual(urls, [config.ngx.sourceUrl, config.ngx.directoryUrl]);
  });

  it('retente puis abandonne avec une erreur claire', async () => {
    let calls = 0;
    const { scrapeEquities } = createNgxScrapers({
      config,
      delay: async () => {},
      fetchImpl: async () => {
        calls += 1;
        throw new Error('réseau indisponible');
      }
    });
    await assert.rejects(scrapeEquities(), (error) => error.code === 'SCRAPE_FAILED');
    assert.equal(calls, 2);
  });

  it('ne retente pas une erreur définitive', async () => {
    let calls = 0;
    const { scrapeEquities } = createNgxScrapers({
      config,
      delay: async () => {},
      fetchImpl: async () => {
        calls += 1;
        throw Object.assign(new Error('HTTP 404'), { retryable: false });
      }
    });
    await assert.rejects(scrapeEquities());
    assert.equal(calls, 1);
  });
});

describe('NGX : API', () => {
  const ctx = createTestContext({ ngx: fakeNgx() });
  after(() => ctx.cleanup());

  it('renvoie les cours enrichis avec résumé du marché', async () => {
    const response = await request(ctx.app).get('/api/ngx/cours');
    assert.equal(response.status, 200);
    assert.equal(response.body.nombre, 3);
    assert.equal(response.body.maj, '2026-12-11');

    const dangcem = response.body.actions.find((action) => action.symbole === 'DANGCEM');
    assert.equal(dangcem.nom, 'DANGOTE CEMENT PLC');
    assert.equal(dangcem.secteur, 'Industrial Goods');
    assert.equal(dangcem.compartiment, 'Premium Board');
    assert.ok(response.body.marche.capitalisation_actions > 0);
    assert.equal(response.headers['x-robots-tag'], 'noindex');
  });

  it('filtre par symbole et exporte en CSV', async () => {
    const one = await request(ctx.app).get('/api/ngx/cours?symbole=zenithbank');
    assert.equal(one.body.nombre, 1);
    assert.equal((await request(ctx.app).get('/api/ngx/cours?symbole=INCONNU')).status, 404);

    const csv = await request(ctx.app).get('/api/ngx/cours?format=csv');
    assert.match(csv.headers['content-disposition'], /cours-ngx-\d{4}-\d{2}-\d{2}\.csv/);
    assert.ok(csv.text.startsWith('﻿symbole,nom,volume,cours_veille,ouverture,cloture,variation_pct'));
  });

  it('expose l’historique du NGX avec les extrêmes du jour', async () => {
    ctx.db.recordNgxQuotes('2026-12-10', [{ ...ngxData().actions[1], cloture: 100, plus_haut: 105, plus_bas: 98 }]);
    ctx.db.recordNgxQuotes('2026-12-11', [ngxData().actions[1]]);

    const json = await request(ctx.app).get('/api/ngx/historique?symbole=zenithbank');
    assert.equal(json.status, 200);
    assert.equal(json.body.nombre, 2);
    assert.equal(json.body.seances[1].plus_haut, 110);
    assert.equal(json.body.seances[1].valeur, 110000);

    const csv = await request(ctx.app).get('/api/ngx/historique?symbole=ZENITHBANK&format=csv');
    assert.ok(csv.text.startsWith('﻿jour,cours_veille,ouverture,cloture,variation_pct,volume,plus_haut,plus_bas,transactions,valeur'));
    assert.match(csv.headers['content-disposition'], /historique-ngx-ZENITHBANK\.csv/);

    assert.equal((await request(ctx.app).get('/api/ngx/historique?symbole=INCONNU')).status, 404);
    assert.equal((await request(ctx.app).get('/api/ngx/historique')).status, 400);
  });

  it('garde l’historique de la BRVM séparé', async () => {
    assert.equal((await request(ctx.app).get('/api/historique?symbole=ZENITHBANK')).status, 404);
  });
});

describe('NGX : pages', () => {
  const ctx = createTestContext({
    ngx: fakeNgx(),
    env: { PUBLIC_URL: 'https://brvm.example.com', USER_ACCOUNTS: 'true' }
  });
  after(() => ctx.cleanup());

  it('affiche la page du marché avec le tableau rendu côté serveur', async () => {
    const page = await request(ctx.app).get('/ngx').set('Accept', 'text/html');
    assert.equal(page.status, 200);
    assert.ok(!page.text.includes('{{'), 'aucun marqueur de modèle restant');
    assert.match(page.text, /<title>Cours NGX en direct/);
    assert.match(page.text, /<h1>Cours des actions du NGX<\/h1>/);
    assert.match(page.text, /<link rel="canonical" href="https:\/\/brvm.example.com\/ngx">/);
    assert.match(page.text, /<body[^>]*data-marche="ngx" data-api="\/api\/ngx\/cours" data-fiche="\/ngx\/action" data-devise="₦"/);
    assert.match(page.text, /href="\/ngx\/action\/DANGCEM">DANGCEM<\/a>/);
    assert.match(page.text, /DANGOTE CEMENT PLC/);
    assert.match(page.text, /href="\/api\/ngx\/cours\?format=csv"/);
    assert.match(page.text, /À propos des cours du NGX/);
    assert.match(page.text, /Capitalisation/);
  });

  it('n’affiche aucune interface de compte sur le NGX, même si les comptes sont activés', async () => {
    const page = await request(ctx.app).get('/ngx').set('Accept', 'text/html');
    assert.match(page.text, /data-comptes="off"/);
    assert.ok(!page.text.includes('data-auth-area'));

    const brvm = await request(ctx.app).get('/').set('Accept', 'text/html');
    assert.match(brvm.text, /data-comptes="on"/);
  });

  it('ajoute le NGX au menu et garde la BRVM sur l’accueil', async () => {
    const brvm = await request(ctx.app).get('/').set('Accept', 'text/html');
    assert.match(brvm.text, /<a href="\/" aria-current="page">BRVM<\/a>/);
    assert.match(brvm.text, /<a href="\/ngx">NGX<\/a>/);
    const ngx = await request(ctx.app).get('/ngx').set('Accept', 'text/html');
    assert.match(ngx.text, /<a href="\/ngx" aria-current="page">NGX<\/a>/);
    const doc = await request(ctx.app).get('/api.html');
    assert.match(doc.text, /<a href="\/ngx">NGX<\/a>/);
  });

  it('affiche la fiche d’une action en naira avec ses données de société', async () => {
    const page = await request(ctx.app).get('/ngx/action/DANGCEM');
    assert.equal(page.status, 200);
    assert.match(page.text, /<h1>DANGOTE CEMENT PLC \(DANGCEM\)<\/h1>/);
    assert.match(page.text, /Action cotée à la bourse nigériane/);
    assert.match(page.text, /link rel="canonical" href="https:\/\/brvm.example.com\/ngx\/action\/DANGCEM"/);
    assert.match(page.text, /1[\s\u00a0\u202f]?190,7 <span class="unit">₦<\/span>/);
    assert.ok(!page.text.includes('FCFA'), 'aucune mention du franc CFA');
    assert.match(page.text, /Fiche de la société DANGCEM/);
    assert.match(page.text, /Production and Sale of Cement/);
    assert.match(page.text, /Premium Board/);
    assert.match(page.text, /Plus haut sur 52 semaines/);
    assert.match(page.text, /NGDANGCEM008/);
    assert.match(page.text, /href="https:\/\/www.dangotecement.com"/);
    assert.match(page.text, /href="\/ngx\/action\/ZENITHBANK"/);
    assert.match(page.text, /href="\/api\/ngx\/cours\?symbole=DANGCEM"/);
  });

  it('redirige et refuse comme les fiches de la BRVM', async () => {
    const redirect = await request(ctx.app).get('/ngx/action/dangcem');
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.location, '/ngx/action/DANGCEM');
    assert.equal((await request(ctx.app).get('/ngx/action/INCONNU')).status, 404);
    assert.equal((await request(ctx.app).get('/ngx/action/%3Cscript%3E')).status, 404);
  });

  it('documente le NGX avec sa bascule d’exemples et ses symboles', async () => {
    const doc = await request(ctx.app).get('/api.html');
    assert.ok(!doc.text.includes('{{'));
    assert.match(doc.text, /data-market="ngx"/);
    assert.match(doc.text, /\/api\/ngx\/cours/);
    assert.match(doc.text, /\/api\/ngx\/historique/);
    assert.match(doc.text, /<datalist id="symbols-ngx"><option value="ACCESSCORP">/);
  });

  it('liste le NGX dans le sitemap et mesure ses pages', async () => {
    const sitemap = await request(ctx.app).get('/sitemap.xml');
    assert.match(sitemap.text, /<loc>https:\/\/brvm.example.com\/ngx<\/loc>/);
    assert.match(sitemap.text, /<loc>https:\/\/brvm.example.com\/ngx\/action\/DANGCEM<\/loc>/);
    assert.match(sitemap.text, /<loc>https:\/\/brvm.example.com\/action\/ABJC<\/loc>/);

    assert.ok(isTrackedPath('/ngx'));
    assert.ok(isTrackedPath('/ngx/action/DANGCEM'));
    assert.ok(!isTrackedPath('/ngx/autre'));
  });

  it('indique le jour de séance en français', async () => {
    const page = await request(ctx.app).get('/ngx/action/DANGCEM');
    assert.match(page.text, /mise à jour NGX : 11 déc\. 2026/);
    assert.match(page.text, /heure de Lagos/);
  });
});

describe('NGX : désactivé', () => {
  const ctx = createTestContext();
  after(() => ctx.cleanup());

  it('n’expose ni pages, ni API, ni lien de menu', async () => {
    assert.equal((await request(ctx.app).get('/ngx').set('Accept', 'text/html')).status, 404);
    assert.equal((await request(ctx.app).get('/ngx/action/DANGCEM')).status, 404);
    assert.equal((await request(ctx.app).get('/api/ngx/cours')).status, 404);

    const home = await request(ctx.app).get('/').set('Accept', 'text/html');
    assert.ok(!home.text.includes('href="/ngx"'));
    const sitemap = await request(ctx.app).get('/sitemap.xml');
    assert.ok(!sitemap.text.includes('/ngx'));
  });
});
