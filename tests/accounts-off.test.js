const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { createTestContext } = require('./helpers');
const { loadConfig } = require('../src/config');

describe('Comptes visiteurs : configuration', () => {
  it('sont désactivés par défaut', () => {
    assert.equal(loadConfig({ NODE_ENV: 'test' }).userAccounts, false);
    assert.equal(loadConfig({ NODE_ENV: 'test', USER_ACCOUNTS: 'true' }).userAccounts, true);
  });
});

describe('Comptes visiteurs désactivés', () => {
  const ctx = createTestContext({ env: { USER_ACCOUNTS: 'false', PUBLIC_URL: 'https://brvm.example.com' } });
  after(() => ctx.cleanup());

  const ACCOUNT_UI = /Connexion|Créer un compte|data-auth-area|\/inscription|\/connexion|Mon compte|Mes favoris/;

  it('masque connexion et inscription sur toutes les pages publiques', async () => {
    for (const path of ['/', '/api.html', '/action/SNTS', '/confidentialite']) {
      const page = await request(ctx.app).get(path).set('Accept', 'text/html');
      assert.equal(page.status, 200, path);
      assert.ok(!ACCOUNT_UI.test(page.text.replace(/id="favorites-filter"[\s\S]*?<\/button>/, '')), `${path} sans interface de compte`);
    }
  });

  it('indique au script de la page que les comptes sont désactivés', async () => {
    const home = await request(ctx.app).get('/').set('Accept', 'text/html');
    assert.match(home.text, /<body data-comptes="off">/);
    assert.ok(!/\{\{/.test(home.text), 'aucun marqueur de modèle restant');
  });

  it('répond 404 aux routes de comptes', async () => {
    for (const path of ['/inscription', '/connexion', '/compte']) {
      assert.equal((await request(ctx.app).get(path).set('Accept', 'text/html')).status, 404, path);
    }
    assert.equal((await request(ctx.app).post('/inscription').type('form').send({})).status, 404);
    assert.equal((await request(ctx.app).get('/api/session')).status, 404);
    assert.equal((await request(ctx.app).post('/api/favoris').send({ symbole: 'ABJC' })).status, 404);
  });

  it('n’annonce pas les comptes dans la page de confidentialité', async () => {
    const page = await request(ctx.app).get('/confidentialite');
    assert.ok(!page.text.includes('Comptes utilisateurs'));
    assert.ok(!page.text.includes('brvm_user'));
    assert.match(page.text, /Mesure d’audience/);
  });

  it('laisse l’administration fonctionner, sans la carte « Comptes »', async () => {
    const agent = request.agent(ctx.app);
    const login = await agent
      .post('/admin/login')
      .type('form')
      .send({ username: 'admin', password: 'mot-de-passe-de-test-123' });
    assert.equal(login.status, 303);

    const dashboard = await agent.get('/admin');
    assert.equal(dashboard.status, 200);
    assert.ok(!dashboard.text.includes('inscriptions publiques'));
  });
});

describe('Comptes visiteurs activés', () => {
  const ctx = createTestContext({ env: { USER_ACCOUNTS: 'true' } });
  after(() => ctx.cleanup());

  it('affiche connexion et inscription', async () => {
    const home = await request(ctx.app).get('/').set('Accept', 'text/html');
    assert.match(home.text, /<body data-comptes="on">/);
    assert.match(home.text, /href="\/connexion"/);
    assert.match(home.text, /href="\/inscription"/);
    assert.equal((await request(ctx.app).get('/inscription')).status, 200);
  });
});
