import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= {};
globalThis.document ??= { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
const { areTitlesSimilar } = await import('../app/renderer/title-match.js');
const { inferRelease } = await import('../app/renderer/parsing-tools.js');

test('titoli: un seguito numerato e il suo sottotitolo sono lo stesso film', () => {
  assert.equal(areTitlesSimilar('Come un gatto in Tangenziale 2', 'Come un gatto in tangenziale - Ritorno a Coccia di Morto'), true);
  assert.equal(areTitlesSimilar('Perché no', 'Perche no'), true);
  assert.equal(areTitlesSimilar('Tutto il mio folle amore', 'Altro titolo'), false);
  assert.equal(areTitlesSimilar('Gatti', 'Il ritorno dei gatti'), false);
  assert.equal(areTitlesSimilar('Dune', 'Dune - Parte due'), true);
  assert.equal(areTitlesSimilar('Il gatto nero', 'Il padrino parte seconda'), false);
});

test('disco senza MediaInfo: la sorgente si ricava dalla risoluzione', () => {
  const infer = (resolution, name = 'Film 2021 FULL DISC') => inferRelease({ type: 'Full Disc', resolution, names: [name] });
  assert.deepEqual(infer('1080p'), { format: 'Full Disc', source: 'BluRay' });
  assert.equal(infer('1080i').source, 'BluRay');
  assert.equal(infer('2160p').source, 'UHD BluRay');
  assert.equal(infer('576i').source, '');
  assert.equal(inferRelease({ type: 'Encode', resolution: '1080p', names: ['Film 2021'] }).source, '');
});
