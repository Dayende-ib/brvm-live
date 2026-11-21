const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { createTestContext } = require('./helpers');
const { squarify, buildItems, colorFor } = require('../public/heatmap.js');

const EPSILON = 1e-6;

function overlap(a, b) {
  const width = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return width > EPSILON && height > EPSILON ? width * height : 0;
}

describe('Carte du marché : algorithme treemap', () => {
  const rect = { x: 0, y: 0, w: 800, h: 450 };
  const weights = [6000, 3000, 2500, 1200, 900, 400, 400, 150, 60, 20];
  const items = weights.map((weight, index) => ({ weight, id: index }));

  it('donne à chaque élément une surface proportionnelle à son poids', () => {
    const boxes = squarify(items, rect);
    const total = weights.reduce((sum, weight) => sum + weight, 0);

    assert.equal(boxes.length, items.length);
    for (const box of boxes) {
      const expected = (box.item.weight / total) * rect.w * rect.h;
      assert.ok(Math.abs(box.w * box.h - expected) < 0.01, `surface de ${box.item.id}`);
    }
  });

  it('remplit exactement le cadre, sans chevauchement ni débordement', () => {
    const boxes = squarify(items, rect);

    const covered = boxes.reduce((sum, box) => sum + box.w * box.h, 0);
    assert.ok(Math.abs(covered - rect.w * rect.h) < 0.01);

    for (const box of boxes) {
      assert.ok(box.x >= -EPSILON && box.y >= -EPSILON);
      assert.ok(box.x + box.w <= rect.w + EPSILON && box.y + box.h <= rect.h + EPSILON);
    }
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        assert.equal(overlap(boxes[i], boxes[j]), 0, `cases ${i} et ${j}`);
      }
    }
  });

  it('place la plus grosse case en premier et garde des formes raisonnables', () => {
    const boxes = squarify(items, rect);
    assert.equal(boxes[0].item.id, 0);
    const biggest = boxes.reduce((best, box) => (box.w * box.h > best.w * best.h ? box : best));
    assert.equal(biggest.item.id, 0);
    assert.ok(Math.max(biggest.w / biggest.h, biggest.h / biggest.w) < 4);
  });

  it('gère un seul élément, un cadre vide et des poids nuls', () => {
    assert.deepEqual(squarify([{ weight: 5 }], rect).map(({ x, y, w, h }) => [x, y, w, h]), [[0, 0, 800, 450]]);
    assert.deepEqual(squarify([], rect), []);
    assert.deepEqual(squarify(items, { x: 0, y: 0, w: 0, h: 100 }), []);
    assert.deepEqual(squarify([{ weight: 0 }], rect), []);
  });
});

describe('Carte du marché : poids et couleurs', () => {
  const actions = [
    { symbole: 'AAA', volume: 1000, cloture: 100, variation_pct: 1 },
    { symbole: 'BBB', volume: 10, cloture: 50, variation_pct: -1 },
    { symbole: 'CCC', volume: null, cloture: 20, variation_pct: null },
    { symbole: 'DDD', volume: 0, cloture: null, variation_pct: 0 }
  ];

  it('classe par valeur échangée et garde les actions sans échange visibles', () => {
    const items = buildItems(actions, 'valeur');
    assert.deepEqual(items.map((item) => item.action.symbole), ['AAA', 'BBB', 'CCC', 'DDD']);
    assert.ok(items.every((item) => item.weight > 0), 'aucun poids nul : toutes les cases existent');
    assert.ok(items[0].weight > items[1].weight);
  });

  it('lisse l’écart de taille sans changer l’ordre', () => {
    const skewed = [
      { symbole: 'GROS', volume: 1_000_000, cloture: 100, variation_pct: 1 },
      { symbole: 'PETIT', volume: 100, cloture: 100, variation_pct: 1 }
    ];
    const proportional = buildItems(skewed, 'valeur');
    const smoothed = buildItems(skewed, 'lisse');

    assert.deepEqual(smoothed.map((item) => item.action.symbole), ['GROS', 'PETIT']);
    const ratio = (items) => items[0].weight / items[1].weight;
    assert.ok(ratio(smoothed) < ratio(proportional) / 2, 'écart nettement réduit');
    assert.deepEqual(buildItems(skewed).map((item) => item.weight), smoothed.map((item) => item.weight), 'réglage par défaut');
  });

  it('classe par volume ou donne le même poids à tous', () => {
    assert.equal(buildItems(actions, 'volume')[0].action.symbole, 'AAA');
    assert.deepEqual([...new Set(buildItems(actions, 'egal').map((item) => item.weight))], [1]);
  });

  it('donne le même poids à tous quand aucune action n’a été échangée', () => {
    const idle = actions.map((action) => ({ ...action, volume: 0 }));
    assert.deepEqual([...new Set(buildItems(idle, 'valeur').map((item) => item.weight))], [1]);
  });

  it('colore selon le signe et l’intensité de la variation', () => {
    const channels = (color) => color.match(/\d+/g).map(Number);
    const [, greenUp] = channels(colorFor(3));
    const [redDown] = channels(colorFor(-3));
    const [neutralRed, neutralGreen] = channels(colorFor(0));

    assert.ok(greenUp > neutralGreen, 'hausse : plus de vert');
    assert.ok(redDown > neutralRed, 'baisse : plus de rouge');
    assert.equal(colorFor(null), colorFor(0));
    assert.equal(colorFor(50), colorFor(5), 'intensité plafonnée à ±5 %');
    assert.notEqual(colorFor(1), colorFor(4));
  });
});

describe('Carte du marché : page d’accueil', () => {
  const ctx = createTestContext();
  after(() => ctx.cleanup());

  it('propose la bascule Tableau / Carte et charge le script', async () => {
    const page = await request(ctx.app).get('/').set('Accept', 'text/html');
    assert.equal(page.status, 200);
    assert.match(page.text, /data-view="carte"/);
    assert.match(page.text, /id="heatmap"/);
    assert.match(page.text, /<script src="\/heatmap\.js" defer>/);
    assert.match(page.text, /<tr>/, 'le tableau reste rendu côté serveur');
  });

  it('sert le script avec la CSP stricte (aucun style en ligne dans le HTML)', async () => {
    const script = await request(ctx.app).get('/heatmap.js');
    assert.equal(script.status, 200);
    assert.match(script.headers['content-type'], /javascript/);

    const page = await request(ctx.app).get('/').set('Accept', 'text/html');
    assert.ok(!/ style="/.test(page.text), 'pas d’attribut style (interdit par la CSP)');
  });
});
