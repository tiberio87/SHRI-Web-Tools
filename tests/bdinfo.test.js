'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createBdInfo, parsePlaylists, pickMainPlaylist } = require('../server/services/bdinfo');
const { createPathGuard } = require('../server/paths');
const { createScene } = require('../server/services/scene');
const { createJobs } = require('../server/services/jobs');
const { fakeNet } = require('./helpers/fake-net');
const { tempDir, write } = require('./helpers/temp');

// Programma finto che si comporta come BDInfo da riga di comando.
const FAKE = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const args = process.argv.slice(2);
if (args[0] === '-l') {
  console.log('#   Group  Playlist File  Length    Estimated Bytes  Measured Bytes');
  console.log('1   1      00001.MPLS     00:01:00  1,000            -');
  console.log('2   2      00800.MPLS     02:00:00  30,000,000,000   -');
} else if (fs.existsSync(path.join(args.at(-2), 'LENTO'))) {
  setInterval(() => {}, 1000);
} else {
  console.log('Preparing to analyze the following:\\n00800.MPLS --> 00010.M2TS + 00011.M2TS');
  console.log('Please wait while we scan the disc...\\nScanning  50% - 00010.M2TS   00:00:10  |  00:00:10');
  fs.writeFileSync(path.join(args.at(-1), 'report.txt'), 'REPORT ' + args[1]);
}
`;

function setup(t) {
  const root = tempDir(t);
  write(root, { 'Disco/BDMV/STREAM/00010.m2ts': 'x', 'Altro/film.mkv': 'x', '../bdinfo': FAKE });
  const bin = path.join(root, '../bdinfo');
  fs.chmodSync(bin, 0o755);
  const progress = [];
  const bdinfo = createBdInfo({ guard: createPathGuard([root]), tools: { bdinfo: bin }, onProgress: (data) => progress.push(data) });
  return { root, disc: path.join(root, 'Disco'), bdinfo, progress };
}

test('BDInfo: elenco playlist e scelta della principale', () => {
  const list = parsePlaylists('1  1  00001.MPLS  00:01:00  1,000  -\r\n2: 00800.MPLS 02:00:00\naltro');
  assert.deepEqual(list.map((item) => [item.playlist, item.durationSeconds, item.estimated]), [['00001.MPLS', 60, 1000], ['00800.MPLS', 7200, 0]]);
  assert.equal(pickMainPlaylist([{ playlist: 'A', durationSeconds: 1, estimated: 0 }, { playlist: 'B', durationSeconds: 2, estimated: 0 }]), 'B');
  assert.equal(pickMainPlaylist([]), '');
});

test('BDInfo: report della playlist principale con avanzamento', async (t) => {
  const { bdinfo, disc, progress } = setup(t);
  const listed = await bdinfo.scan(await bdinfo.parse({ path: disc, requestId: 'a', listOnly: true }));
  assert.equal(listed.playlists.length, 2, listed.error);
  const result = await bdinfo.scan(await bdinfo.parse({ path: disc, requestId: 'b' }));
  assert.equal(result.text, 'REPORT 00800.MPLS', result.error);
  assert.ok(progress.some((item) => item.progress === 0.5 && item.totalM2ts === 2));
  assert.equal(progress.at(-1).stage, 'done');
});

test('BDInfo: si può interrompere', async (t) => {
  const { bdinfo, disc } = setup(t);
  fs.writeFileSync(path.join(disc, 'LENTO'), '');
  const running = bdinfo.scan(await bdinfo.parse({ path: disc, requestId: 'c', playlist: '00800.MPLS' }));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(bdinfo.cancel({ requestId: 'c' }).ok, true);
  assert.equal((await running).error, 'Operazione annullata.');
  assert.equal(bdinfo.cancel({ requestId: 'c' }).ok, false);
});

test('BDInfo: richieste non valide', async (t) => {
  const { bdinfo, disc, root } = setup(t);
  await assert.rejects(bdinfo.parse({ path: path.dirname(root), requestId: 'd' }), { status: 403 });
  await assert.rejects(bdinfo.parse({ path: path.join(root, 'Altro'), requestId: 'd' }), { status: 400 });
  await assert.rejects(bdinfo.parse({ path: disc, requestId: 'd', playlist: '--help' }), { status: 400 });
});

test('Scene: rileva la release e salva l\'NFO nella cartella di lavoro', async (t) => {
  const base = tempDir(t, 'data');
  const outputDir = path.join(base, 'jobs');
  const release = 'Test.Movie.2020.1080p.BluRay.x264-GRP';
  const calls = fakeNet(t, {
    '/search/r:': () => ({ resultsCount: 1, results: [{ release, imdbId: '0000001', hasNFO: 'yes' }] }),
    '/v1/nfo/': () => ({ release, nfo: ['grp-test.nfo'], nfolink: ['https://altrove.test/x.nfo'] }),
    'grp-test.nfo': () => 'NFO di prova'
  });
  const scene = createScene({ cacheDir: path.join(base, 'cache'), jobs: createJobs({ outputDir }) });
  const found = await scene.detect({ base: `${release}.mkv`, cacheDir: '/etc', outputDir: '/etc' });
  assert.equal(found.scene, true);
  assert.equal(path.dirname(found.nfoPath), path.join(base, 'cache', 'nfo'));
  assert.equal(found.imdb, 'tt0000001');
  assert.equal(calls.length, 3);
  assert.ok(calls.every(({ url }) => !url.includes('altrove')));
  await scene.detect({ base: `${release}.mkv` });
  assert.equal(calls.length, 3, 'la seconda volta risponde la cache');
  const nfo = await scene.readNfo({ nfoPath: found.nfoPath });
  assert.equal(Buffer.from(nfo.content, 'base64').toString(), 'NFO di prova');
  const saved = await scene.saveNfo({ nfoPath: found.nfoPath, jobDir: path.join(outputDir, 'Film'), fileName: '../x' });
  assert.equal(fs.readFileSync(saved.path, 'utf8'), 'NFO di prova');
  assert.equal(path.dirname(saved.path), path.join(outputDir, 'Film'));
  await assert.rejects(scene.readNfo({ nfoPath: path.join(base, 'cache/nfo/../../settings.nfo') }), { status: 403 });
  await assert.rejects(scene.detect({ base: '../../x' }), { status: 400 });
});
