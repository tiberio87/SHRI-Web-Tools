'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createPathGuard } = require('../server/paths');
const { createJobs } = require('../server/services/jobs');
const { calculatePieceLength, createTorrents, parseMkbrrLine } = require('../server/services/torrents');
const { tempDir, tree, write } = require('./helpers/temp');

const PASSKEY = 'pid0123456789';

// mkbrr finto: scrive un file riconoscibile e mostra l'avanzamento.
const FAKE_MKBRR = `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[1].includes('Rotto')) { console.error('errore con ' + args[3]); process.exit(1); }
if (args[1].includes('Lento')) { setInterval(() => {}, 1000); return; }
process.stdout.write('\\x1b[2KHashing pieces [====>    ] [1s:2s] 40% \\r');
console.log('Wrote x.torrent');
require('fs').writeFileSync(args[args.indexOf('-o') + 1], 'd8:announce ' + args.join('|'));
`;

function setup(t, { mkbrr = false } = {}) {
  const root = tempDir(t);
  const outputDir = path.join(root, '../jobs');
  write(root, { 'Serie/E01.mkv': 'a'.repeat(50000), 'Serie/E02.mkv': 'b'.repeat(70000), 'Rotto/a.mkv': 'x', 'Lento/a.mkv': 'x', '../mkbrr': FAKE_MKBRR });
  fs.mkdirSync(outputDir);
  const bin = path.join(root, '../mkbrr');
  fs.chmodSync(bin, 0o755);
  const progress = [];
  const torrents = createTorrents({
    guard: createPathGuard([root]),
    jobs: createJobs({ outputDir }),
    tools: { mkbrr: mkbrr ? bin : '' },
    getPasskey: () => PASSKEY,
    onProgress: (data) => progress.push(data)
  });
  const dir = path.join(outputDir, 'Job');
  const create = async (name, requestId = name) =>
    torrents.create(await torrents.parse({ targetPath: path.join(root, name), outputDir: dir, requestId }));
  return { root, outputDir, dir, torrents, progress, create };
}

async function decode(file) {
  const { default: bencode } = await import('bencode');
  return bencode.decode(fs.readFileSync(file));
}
const text = (value) => Buffer.from(value).toString();

test('torrent con Node: privato, announce del server, avanzamento reale', async (t) => {
  const { create, progress, outputDir } = setup(t);
  const result = await create('Serie');
  assert.equal(result.ok, true, result.error);
  assert.equal(result.generator, 'node');
  const torrent = await decode(result.outputPath);
  assert.equal(text(torrent.announce), `https://shareisland.org/announce/${PASSKEY}`);
  assert.equal(torrent.info.private, 1);
  assert.equal(text(torrent.info.name), 'Serie');
  assert.deepEqual(torrent.info.files.map((file) => [text(file.path[0]), file.length]), [['E01.mkv', 50000], ['E02.mkv', 70000]]);
  const values = progress.map((item) => item.progress).filter((value) => typeof value === 'number');
  assert.deepEqual(values, [...values].sort((a, b) => a - b));
  assert.ok(values.some((value) => value > 0 && value < 0.9), String(values));
  assert.deepEqual(tree(outputDir), ['Job/BASE.json', 'Job/BASE.torrent']);
  assert.ok(!fs.readFileSync(path.join(outputDir, 'Job/BASE.json'), 'utf8').includes(PASSKEY));
});

test('torrent con mkbrr, e con Node se mkbrr fallisce', async (t) => {
  const { create, progress } = setup(t, { mkbrr: true });
  const result = await create('Serie');
  assert.equal(result.generator, 'mkbrr', result.error);
  assert.ok(progress.some((item) => item.progress === 0.4));
  const fallback = await create('Rotto');
  assert.equal(fallback.ok, true, fallback.error);
  assert.equal(fallback.generator, 'node');
  assert.ok(!JSON.stringify(progress).includes(PASSKEY), 'il PID non arriva al browser');
});

test('torrent: si può interrompere senza lasciare residui', async (t) => {
  const { create, torrents, outputDir } = setup(t, { mkbrr: true });
  const running = create('Lento');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(torrents.cancel({ requestId: 'Lento' }).ok, true);
  assert.deepEqual(await running, { ok: false, error: 'Operazione annullata.' });
  assert.deepEqual(tree(outputDir), []);
});

test('torrent: non è più valido se i file cambiano, e si può rigenerare', async (t) => {
  const { create, torrents, root, dir } = setup(t);
  const targetPath = path.join(root, 'Serie');
  const { outputPath } = await create('Serie');
  assert.equal((await torrents.find({ dir, targetPath })).torrentPath, outputPath);
  assert.equal(await torrents.resolveForUpload({ torrentPath: outputPath, targetPath }), outputPath);
  fs.renameSync(path.join(targetPath, 'E01.mkv'), path.join(targetPath, 'E01.ITA.mkv'));
  assert.equal((await torrents.find({ dir, targetPath })).torrentPath, '');
  await assert.rejects(torrents.resolveForUpload({ torrentPath: outputPath, targetPath }), { status: 409 });
  assert.equal((await create('Serie', 'di-nuovo')).ok, true);
  assert.equal((await torrents.find({ dir, targetPath })).torrentPath, outputPath);
  // Stessa dimensione, contenuto riscritto: basta la data di modifica.
  fs.writeFileSync(path.join(targetPath, 'E02.mkv'), 'c'.repeat(70000));
  assert.equal((await torrents.find({ dir, targetPath })).torrentPath, '');
});

test('torrent: solo dalle cartelle configurate, anche con i collegamenti', async (t) => {
  const { create, torrents, root, outputDir, dir } = setup(t);
  const parse = (targetPath, output = dir) => torrents.parse({ targetPath, outputDir: output, requestId: 'x' });
  await assert.rejects(parse(outputDir), { status: 403 });
  await assert.rejects(parse(root), { status: 400 });
  await assert.rejects(parse(path.join(root, 'Serie'), root), { status: 403 });
  write(path.join(root, '../fuori'), { 'segreto.txt': 'x' });
  fs.symlinkSync(path.join(root, '../fuori'), path.join(root, 'Serie/extra'));
  const result = await create('Serie');
  assert.equal(result.ok, false);
  assert.match(result.error, /fuori dalle cartelle/);
});

test('dimensione dei pezzi e righe di mkbrr', () => {
  assert.equal(calculatePieceLength(1), 16 * 1024);
  for (const gigabytes of [1, 50, 400, 1500]) {
    const bytes = gigabytes * 1024 ** 3;
    assert.ok(Math.ceil(bytes / calculatePieceLength(bytes)) <= 100000, String(gigabytes));
  }
  assert.deepEqual(parseMkbrrLine('Hashing pieces [==> ] 12%'), { progress: 0.12, stage: 'hashing', logLine: 'Hashing pieces 12%' });
  assert.equal(parseMkbrrLine('altro'), null);
});

test('torrent: dimensione massima dei pezzi, con mkbrr e con Node', async (t) => {
  const MIB = 1024 * 1024;
  assert.equal(calculatePieceLength(4e12, MIB), MIB);
  assert.equal(calculatePieceLength(4e12, 32 * MIB), 32 * MIB);
  const { root, dir, torrents } = setup(t, { mkbrr: true });
  const payload = { targetPath: path.join(root, 'Serie'), outputDir: dir, requestId: 'r', maxPieceMiB: 8 };
  const result = await torrents.create(await torrents.parse(payload));
  assert.match(fs.readFileSync(result.outputPath, 'utf8'), /--max-piece-length\|23/);
  await assert.rejects(torrents.parse({ ...payload, maxPieceMiB: 5 }), /pezzi/);
});
