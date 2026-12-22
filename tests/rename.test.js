'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createPathGuard } = require('../server/paths');
const { createRename } = require('../server/services/rename');
const { tempDir, write, tree } = require('./helpers/temp');

function setup(t, files, options = {}) {
  const root = tempDir(t);
  const dataDir = path.join(path.dirname(root), 'data');
  fs.mkdirSync(dataDir);
  write(root, files);
  const create = (extra = {}) => createRename({ guard: createPathGuard([root]), dataDir, ...extra });
  return { root, dataDir, create, service: create(options) };
}

const SEASON = { 'serie/a.mkv': 'uno', 'serie/b.mkv': 'due', 'serie/Extra/c.mkv': 'tre' };

function seasonPayload(root, overrides = {}) {
  return {
    targetPath: path.join(root, 'serie'),
    renameFiles: true,
    renameFolder: true,
    folderName: 'Serie.S01',
    fileRenames: [
      { path: path.join(root, 'serie/a.mkv'), baseName: 'Serie.S01E01' },
      { path: path.join(root, 'serie/b.mkv'), baseName: 'Serie.S01E02' },
      { path: path.join(root, 'serie/Extra/c.mkv'), baseName: 'Serie.S01E03' }
    ],
    ...overrides
  };
}

async function previewAndApply(service, payload) {
  const { planId } = await service.preview(payload);
  return service.apply({ ...payload, planId });
}

test('l’anteprima non tocca il disco e mostra file e cartella', async (t) => {
  const { root, service } = setup(t, SEASON);
  const plan = await service.preview(seasonPayload(root));
  assert.equal(plan.blocked, false);
  assert.deepEqual(plan.ops.map((op) => op.type), ['file', 'file', 'file', 'folder']);
  assert.deepEqual(tree(root), Object.keys(SEASON).sort());
  assert.deepEqual(service.history().entries, []);
});

test('rinomina una stagione con la cartella e la annulla, anche dopo un riavvio', async (t) => {
  const { root, service, create } = setup(t, SEASON);
  const result = await previewAndApply(service, seasonPayload(root));
  assert.equal(result.ok, true);
  assert.deepEqual(tree(root), ['Serie.S01/Extra/Serie.S01E03.mkv', 'Serie.S01/Serie.S01E01.mkv', 'Serie.S01/Serie.S01E02.mkv']);
  assert.equal(fs.readFileSync(path.join(root, 'Serie.S01/Serie.S01E02.mkv'), 'utf8'), 'due');

  const restarted = create();
  const [entry] = restarted.history().entries;
  assert.equal(entry.status, 'done');
  await restarted.undo(entry.id);
  assert.deepEqual(tree(root), Object.keys(SEASON).sort());
  assert.equal(fs.readFileSync(path.join(root, 'serie/b.mkv'), 'utf8'), 'due');
  assert.equal(restarted.history().entries[0].status, 'undone');
  await assert.rejects(restarted.undo(entry.id), { status: 404 });
});

test('rinomina un file singolo mantenendo l’estensione', async (t) => {
  const { root, service } = setup(t, { 'film.v2.MKV': 'x' });
  const target = path.join(root, 'film.v2.MKV');
  const result = await previewAndApply(service, {
    targetPath: target,
    renameFiles: true,
    fileRenames: [{ path: target, baseName: 'Film.2020.1080p' }]
  });
  assert.equal(result.ok, true);
  assert.deepEqual(tree(root), ['Film.2020.1080p.MKV']);
});

test('nomi duplicati nel piano: blocca tutto, nessun file perso', async (t) => {
  const { root, service } = setup(t, SEASON);
  const payload = seasonPayload(root, {
    renameFolder: false,
    fileRenames: ['a', 'b'].map((name) => ({ path: path.join(root, `serie/${name}.mkv`), baseName: 'Serie.S01' }))
  });
  const plan = await service.preview(payload);
  assert.equal(plan.blocked, true);
  assert.match(plan.warnings[0], /stesso nome.*a\.mkv, b\.mkv/);
  assert.equal((await service.apply({ ...payload, planId: plan.planId })).ok, false);
  assert.deepEqual(tree(root), Object.keys(SEASON).sort());
});

test('un file già a posto conta come duplicato', async (t) => {
  const { root, service } = setup(t, { 'serie/Serie.S01.mkv': 'buono', 'serie/x.mkv': 'altro' });
  const plan = await service.preview({
    targetPath: path.join(root, 'serie'),
    renameFiles: true,
    fileRenames: ['Serie.S01', 'x'].map((name) => ({ path: path.join(root, `serie/${name}.mkv`), baseName: 'Serie.S01' }))
  });
  assert.equal(plan.blocked, true);
});

test('non sovrascrive file, cartelle o symlink rotti già esistenti', async (t) => {
  const { root, service } = setup(t, { ...SEASON, 'serie/Serie.S01E01.mkv': 'prezioso', 'Serie.S01/x.mkv': 'x' });
  fs.symlinkSync('/non/esiste', path.join(root, 'serie/Serie.S01E02.mkv'));
  const plan = await service.preview(seasonPayload(root));
  assert.equal(plan.blocked, true);
  assert.deepEqual(plan.warnings, ['Esiste già: Serie.S01E01.mkv', 'Esiste già: Serie.S01E02.mkv', 'Esiste già: Serie.S01']);
  await service.apply({ ...seasonPayload(root), planId: plan.planId });
  assert.equal(fs.readFileSync(path.join(root, 'serie/Serie.S01E01.mkv'), 'utf8'), 'prezioso');
});

test('distingue maiuscole e minuscole, e gli hardlink sono file diversi', async (t) => {
  const { root, service } = setup(t, { 'serie/a.mkv': '1' });
  const from = path.join(root, 'serie/a.mkv');
  const payload = { targetPath: from, renameFiles: true, fileRenames: [{ path: from, baseName: 'A' }] };
  fs.linkSync(from, path.join(root, 'serie/A.mkv'));
  assert.equal((await service.preview(payload)).blocked, true);
  fs.rmSync(path.join(root, 'serie/A.mkv'));
  assert.equal((await previewAndApply(service, payload)).ok, true);
  assert.deepEqual(tree(root), ['serie/A.mkv']);
});

test('rifiuta percorsi esterni, nomi con separatori e la radice', async (t) => {
  const { root, service } = setup(t, { ...SEASON, 'altro.mkv': 'x' });
  const file = path.join(root, 'serie/a.mkv');
  const preview = (overrides) => service.preview(seasonPayload(root, overrides));
  await assert.rejects(preview({ targetPath: '/etc' }), { status: 403 });
  await assert.rejects(preview({ fileRenames: [{ path: '/etc/passwd', baseName: 'x' }] }), { status: 403 });
  await assert.rejects(preview({ fileRenames: [{ path: path.join(root, 'altro.mkv'), baseName: 'x' }] }), { status: 400 });
  await assert.rejects(preview({ fileRenames: [{ path: file, baseName: '../../fuga' }] }), { status: 400 });
  await assert.rejects(preview({ folderName: '../fuga' }), { status: 400 });
  await assert.rejects(preview({ folderName: '..' }), { status: 400 });
  assert.equal((await preview({ targetPath: root, fileRenames: [] })).blocked, true);
});

test('se il disco cambia dopo l’anteprima l’applicazione si ferma', async (t) => {
  const { root, service } = setup(t, SEASON);
  const payload = seasonPayload(root);
  await assert.rejects(service.apply(payload), { status: 409 });
  const { planId } = await service.preview(payload);
  fs.writeFileSync(path.join(root, 'serie/a.mkv'), 'contenuto nuovo');
  await assert.rejects(service.apply({ ...payload, planId }), { status: 409 });
  assert.deepEqual(tree(root), Object.keys(SEASON).sort());
});

test('un errore a metà riporta tutto com’era', async (t) => {
  let calls = 0;
  const rename = async (from, to) => {
    calls += 1;
    if (calls === 3) {
      throw Object.assign(new Error('no'), { code: 'EACCES' });
    }
    return fs.promises.rename(from, to);
  };
  const { root, service } = setup(t, SEASON, { rename });
  const result = await previewAndApply(service, seasonPayload(root));
  assert.equal(result.ok, false);
  assert.match(result.warnings[0], /c\.mkv: permesso negato.*riportato/);
  assert.deepEqual(tree(root), Object.keys(SEASON).sort());
  assert.deepEqual(service.history().entries, []);
});

test('un’interruzione a metà resta annullabile', async (t) => {
  // Il processo muore dopo la prima rinomina: il registro resta "pending".
  let calls = 0;
  const rename = (from, to) => (++calls === 2 ? new Promise(() => {}) : fs.promises.rename(from, to));
  const { root, service, create } = setup(t, SEASON, { rename });
  previewAndApply(service, seasonPayload(root));
  while (calls < 2) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(tree(root).includes('serie/Serie.S01E01.mkv'));
  const restarted = create();
  const [entry] = restarted.history().entries;
  assert.equal(entry.status, 'pending');
  await restarted.undo(entry.id);
  assert.deepEqual(tree(root), Object.keys(SEASON).sort());
});

test('annullamento: funziona dopo la scrittura dei tag, rifiuta file sostituiti o nomi occupati', async (t) => {
  const { root, service } = setup(t, SEASON);
  const { id } = await previewAndApply(service, seasonPayload(root));
  const episode = path.join(root, 'Serie.S01/Serie.S01E01.mkv');

  fs.mkdirSync(path.join(root, 'serie'));
  await assert.rejects(service.undo(id), /esiste già "serie"/);
  fs.rmdirSync(path.join(root, 'serie'));

  fs.writeFileSync(path.join(root, 'Serie.S01/a.mkv'), 'nuovo');
  await assert.rejects(service.undo(id), /esiste già "a\.mkv"/);
  fs.rmSync(path.join(root, 'Serie.S01/a.mkv'));

  fs.renameSync(episode, `${episode}.bak`);
  fs.writeFileSync(episode, 'un altro file');
  await assert.rejects(service.undo(id), /sostituito/);
  fs.renameSync(`${episode}.bak`, episode);
  assert.equal(service.history().entries[0].status, 'done');

  fs.appendFileSync(episode, ' + tag'); // come mkvpropedit: stesso inode, contenuto diverso
  await service.undo(id);
  assert.equal(fs.readFileSync(path.join(root, 'serie/a.mkv'), 'utf8'), 'uno + tag');
});
