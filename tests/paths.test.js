'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createPathGuard, assertValidName, isInside } = require('../server/paths');
const { createFiles } = require('../server/services/files');
const { findDiscFolder, scanPath } = require('../server/services/media');
const { loadConfig } = require('../server/config');
const { tempDir, write } = require('./helpers/temp');

function setup(t) {
  const root = tempDir(t);
  const outside = path.join(path.dirname(root), 'media-privata');
  write(root, { 'film/a.mkv': 'a', 'b.mkv': 'b' });
  write(outside, { 'segreto.mkv': 's' });
  return { root, outside, guard: createPathGuard([root]) };
}

test('risolve i percorsi dentro le cartelle configurate', async (t) => {
  const { root, guard } = setup(t);
  assert.equal(await guard.resolveExisting(path.join(root, 'film/a.mkv')), path.join(root, 'film/a.mkv'));
  assert.equal(await guard.resolveExisting(root), root);
});

test('blocca path traversal, cartelle con prefisso simile e input non validi', async (t) => {
  const { root, outside, guard } = setup(t);
  for (const input of [`${root}/../media-privata/segreto.mkv`, `${root}/film/../../media-privata`, outside, '/etc/passwd', '/']) {
    await assert.rejects(guard.resolveExisting(input), { status: 403 }, input);
  }
  for (const input of ['', 'b.mkv', '../b.mkv', `${root}/b.mkv\0.txt`, undefined, null, 3, {}, [root]]) {
    await assert.rejects(guard.resolveExisting(input), { status: 400 }, String(input));
  }
  await assert.rejects(guard.resolveExisting(`${root}/manca`), { status: 404 });
});

test('blocca i symlink che escono, a ogni livello, e accetta quelli interni', async (t) => {
  const { root, outside, guard } = setup(t);
  fs.symlinkSync(outside, path.join(root, 'fuga'));
  fs.symlinkSync(path.join(outside, 'segreto.mkv'), path.join(root, 'fuga.mkv'));
  fs.symlinkSync(path.join(root, 'fuga'), path.join(root, 'doppia-fuga'));
  fs.symlinkSync(path.join(root, 'film'), path.join(root, 'interno'));
  for (const name of ['fuga', 'fuga/segreto.mkv', 'fuga.mkv', 'doppia-fuga/segreto.mkv']) {
    await assert.rejects(guard.resolveExisting(path.join(root, name)), { status: 403 }, name);
  }
  assert.equal(await guard.resolveExisting(path.join(root, 'interno/a.mkv')), path.join(root, 'film/a.mkv'));
});

test('uno spostamento non può cambiare cartella, uscire o toccare la radice', async (t) => {
  const { root, outside, guard } = setup(t);
  await guard.assertSafeMove(path.join(root, 'b.mkv'), path.join(root, 'c.mkv'));
  await assert.rejects(guard.assertSafeMove(path.join(root, 'b.mkv'), path.join(outside, 'b.mkv')));
  await assert.rejects(guard.assertSafeMove(path.join(root, 'b.mkv'), path.join(root, 'film/b.mkv')));
  await assert.rejects(guard.assertSafeMove(root, `${root}-2`));
  // La cartella viene sostituita con un symlink dopo il controllo iniziale.
  fs.renameSync(path.join(root, 'film'), path.join(root, 'film-vero'));
  fs.symlinkSync(outside, path.join(root, 'film'));
  await assert.rejects(guard.assertSafeMove(path.join(root, 'film/segreto.mkv'), path.join(root, 'film/x.mkv')), { status: 403 });
});

test('un nuovo nome è un solo componente', () => {
  assert.equal(assertValidName('Film (2020) è.mkv'), 'Film (2020) è.mkv');
  for (const name of ['', ' ', '.', '..', '../x', 'a/b', 'a\\b', 'a\0b', 'a\nb', undefined, 'è'.repeat(128)]) {
    assert.throws(() => assertValidName(name), { status: 400 }, String(name));
  }
});

test('isInside non confonde i prefissi', () => {
  assert.ok(isInside('/media', '/media/a'));
  assert.ok(isInside('/media', '/media/..a'));
  assert.ok(!isInside('/media', '/media2'));
  assert.ok(!isInside('/media/a', '/media'));
});

test('l’esploratore elenca in ordine e segnala i collegamenti che escono', async (t) => {
  const { root, outside, guard } = setup(t);
  write(root, { 'Ep 10.mkv': '1', 'Ep 2.mkv': '1', 'note.txt': 'x', '.nascosto': 'x' });
  fs.symlinkSync(outside, path.join(root, 'fuga'));
  const result = await createFiles({ guard }).list(root);
  assert.deepEqual(result.entries.map((entry) => entry.name), ['film', 'b.mkv', 'Ep 2.mkv', 'Ep 10.mkv', 'fuga', 'note.txt']);
  assert.deepEqual(result.entries.find((entry) => entry.name === 'fuga'), { name: 'fuga', kind: 'blocked' });
  assert.equal(result.parent, '');
  assert.equal(result.entries.find((entry) => entry.name === 'note.txt').video, false);
});

test('l’analisi di una cartella non segue BDMV o VIDEO_TS verso l’esterno', async (t) => {
  const { root, outside } = setup(t);
  write(outside, { 'STREAM/00001.m2ts': 'x' });
  fs.mkdirSync(path.join(root, 'disco'));
  fs.symlinkSync(outside, path.join(root, 'disco/BDMV'));
  fs.symlinkSync(outside, path.join(root, 'disco/VIDEO_TS'));
  assert.deepEqual((await scanPath(path.join(root, 'disco'))).videoFiles, []);
});

test('configurazione: password obbligatoria e cartella dati separata dai media', (t) => {
  const root = tempDir(t);
  const data = path.join(path.dirname(root), 'data');
  const env = { SHRI_MEDIA_DIRS: root, SHRI_DATA_DIR: data, SHRI_PASSWORD: 'password-di-test' };
  assert.deepEqual(loadConfig(env).roots, [root]);
  assert.throws(() => loadConfig({ ...env, SHRI_PASSWORD: '' }), /SHRI_PASSWORD/);
  assert.throws(() => loadConfig({ ...env, SHRI_PASSWORD: 'corta' }), /SHRI_PASSWORD/);
  assert.throws(() => loadConfig({ ...env, SHRI_DATA_DIR: path.join(root, 'data') }), /cartella dati/);
  assert.throws(() => loadConfig({ ...env, SHRI_MEDIA_DIRS: path.dirname(root) }), /cartella dati/);
  assert.throws(() => loadConfig({ ...env, SHRI_MEDIA_DIRS: `${root}/manca` }), /non utilizzabile/);
  fs.writeFileSync(path.join(path.dirname(root), 'pw'), 'da-un-file-segreto\n');
  assert.equal(loadConfig({ ...env, SHRI_PASSWORD_FILE: path.join(path.dirname(root), 'pw') }).password, 'da-un-file-segreto');
});

test('disco: BDMV, VIDEO_TS e il loro contenuto portano alla cartella della release', () => {
  const isRoot = (item) => item === '/media';
  assert.equal(findDiscFolder('/media/Film/BDMV', isRoot), '/media/Film');
  assert.equal(findDiscFolder('/media/Film/BDMV/STREAM/00010.m2ts', isRoot), '/media/Film');
  assert.equal(findDiscFolder('/media/Film/video_ts', isRoot), '/media/Film');
  assert.equal(findDiscFolder('/media/Film', isRoot), '');
  assert.equal(findDiscFolder('/media/BDMV/STREAM', isRoot), '', 'una cartella configurata non è una release');
});

test('ricerca: per nome, prima le cartelle, senza seguire i collegamenti né uscire', async (t) => {
  const { root, outside, guard } = setup(t);
  write(root, { 'Happy.Film.2020/Happy.Film.2020.mkv': '1', 'altro/happy.film.nfo': '1', '.happy.film/x.mkv': '1' });
  write(outside, { 'happy film segreto.mkv': '1' });
  fs.symlinkSync(outside, path.join(root, 'fuga'));
  fs.symlinkSync(root, path.join(root, 'altro', 'giro happy film'));
  const { search } = createFiles({ guard });
  const { entries, truncated } = await search({ query: 'happy film' });
  assert.equal(truncated, false);
  assert.equal(entries[0].name, 'Happy.Film.2020');
  assert.deepEqual(entries.slice(1).map((entry) => entry.name).sort(), ['Happy.Film.2020.mkv', 'giro happy film', 'happy.film.nfo']);
  const scoped = await search({ query: 'happy', path: path.join(root, 'altro') });
  assert.ok(!scoped.entries.some((entry) => entry.name === 'Happy.Film.2020.mkv'));
  await assert.rejects(search({ query: 'happy', path: outside }), { status: 403 });
  await assert.rejects(search({ query: 'a' }), { status: 400 });
});
