'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createStats } = require('../server/services/stats');
const { channel } = require('../server/services/outbound');
const { profileUpload } = require('../server/services/upload-profile');
const { createUsage } = require('../server/usage');
const { tempDir } = require('./helpers/temp');

const quiet = { error() {} };

const MEDIAINFO = `General
Complete name                            : /data/segreto/Film.mkv
File size                                : 20.0 GiB
Duration                                 : 1 h 45 min

Video
Format                                   : HEVC
HDR format                               : Dolby Vision, Version 1.0, Profile 8.1, dvhe.08.06, BL+RPU, HDR10 compatible / SMPTE ST 2086, HDR10 compatible
Transfer characteristics                 : PQ

Audio #1
Format                                   : E-AC-3 JOC
Commercial name                          : Dolby Digital Plus with Dolby Atmos

Audio #2
Format                                   : AC-3
`;

const ENTRY = {
  createdAt: Date.UTC(2026, 11, 20, 10), status: 'success', moderation: false, category: 'MOVIE', type: 'WEB-DL', resolution: '2160p', size: 1000,
  title: 'Film Segreto 2026 2160p AMZN WEB-DL DDP5.1 Atmos DV HDR H.265-GRUPPO', sourceName: 'Film.Segreto.mkv', mediainfo: MEDIAINFO,
  ids: { tmdb: '4242' }, screenshots: [{ host: 'imgbb' }, { host: 'imgbb' }]
};

test('profilo: dal report MediaInfo solo categorie e numeri', async () => {
  const profile = await profileUpload(ENTRY);
  assert.deepEqual(profile, {
    at: ENTRY.createdAt, outcome: 'success', category: 'MOVIE', type: 'WEB-DL', resolution: '2160p',
    video: 'HEVC (H.265)', audio: 'DD+ Atmos', hdr: 'DV + HDR10', seconds: 6300, service: 'AMZN', bytes: 1000, shots: { imgbb: 2 }
  });
  assert.doesNotMatch(JSON.stringify(profile), /segreto|4242|GRUPPO/i, 'niente che identifichi il file');
});

test('profilo: HDR, BDInfo, stagioni, titolo senza report e dati mancanti', async () => {
  const hdr = async (format, transfer = 'PQ') => (await profileUpload({ mediainfo: `Video\nFormat : HEVC\n${format ? `HDR format : ${format}\n` : ''}Transfer characteristics : ${transfer}` })).hdr;
  assert.equal(await hdr('Dolby Vision, Version 1.0, Profile 5, dvhe.05.06, BL+RPU'), 'Dolby Vision');
  assert.equal(await hdr('SMPTE ST 2094 App 4, Version 1, HDR10+ Profile B compatible'), 'HDR10+');
  assert.equal(await hdr('', 'HLG'), 'HLG');
  assert.equal(await hdr(''), 'PQ10');
  assert.equal(await hdr('', 'BT.709'), 'SDR');

  const disc = await profileUpload({
    isBdInfo: true, size: 5,
    mediainfo: 'Playlist: 00800.MPLS\nLength: 2:01:10.250\n* Video: MPEG-H HEVC Video / 60000 kbps / 2160p / HDR10 / BT.2020\n* Video: MPEG-H HEVC Video / 100 kbps / 1080p / Dolby Vision / BT.2020\n* Audio: Italian / Dolby TrueHD/Atmos Audio / 7.1\n* Audio: English / DTS-HD Master Audio / 5.1'
  });
  assert.deepEqual([disc.video, disc.audio, disc.hdr, disc.seconds], ['HEVC (H.265)', 'TrueHD Atmos', 'DV + HDR10', 7270]);

  const season = await profileUpload({ ...ENTRY, category: 'TV', season: '1', episode: '', size: 200 * 1024 ** 3 });
  assert.equal(season.seconds, 63000, 'dieci episodi come quello del report');

  const title = await profileUpload({ title: 'Serie S01E01 1080p NF WEB-DL DDP5.1 H.264-X', type: 'WEB-DL', resolution: '-' });
  assert.deepEqual([title.video, title.audio, title.hdr, title.service, title.resolution], ['AVC (H.264)', 'DD+', 'SDR', 'NF', '']);
  const empty = await profileUpload({});
  assert.deepEqual([empty.video, empty.audio, empty.bytes, empty.seconds], ['', '', 0, 0]);
});

test('profilo: motivo degli errori senza il messaggio del tracker', async () => {
  const reason = async (statusText) => (await profileUpload({ status: 'error', statusText })).reason;
  assert.equal(await reason('Validation Error.\nThe info hash has already been taken.'), 'Già presente sul tracker');
  assert.equal(await reason('HTTP 401'), 'Chiave o permessi');
  assert.equal(await reason('Nessuna risposta dal tracker (tempo scaduto). Controlla sul sito.'), 'Tempo scaduto');
  assert.equal(await reason('Nessuna risposta dal tracker (ECONNRESET).'), 'Rete');
  assert.equal(await reason('HTTP 503'), 'Errore del tracker');
  assert.equal(await reason('Validation Error.\nThe name field is required.'), 'Dati rifiutati');
  assert.equal(await reason('Boh'), 'Altro');
});

test('statistiche: partono dallo storico una volta sola e sopravvivono al riavvio', async (t) => {
  const dataDir = tempDir(t);
  const getHistory = () => [{ ...ENTRY, createdAt: 2000 }, { ...ENTRY, createdAt: 1000 }];
  const first = createStats({ dataDir, getHistory, log: quiet });
  await first.addUpload({ ...ENTRY, createdAt: 3000 });
  first.count('api|tmdb|ok', { ms: 12.4 });
  first.count('api|tmdb|ok', { ms: 10 });
  first.flush();
  assert.deepEqual((await first.list()).uploads.map(({ at }) => at), [1000, 2000, 3000]);

  const second = createStats({ dataDir, getHistory, log: quiet });
  const stored = await second.list();
  assert.equal(stored.uploads.length, 3, 'lo storico non si importa di nuovo');
  assert.deepEqual(Object.values(stored.hours), [{ 'api|tmdb|ok': [2, 22, 0] }]);

  await second.reset();
  const third = await createStats({ dataDir, getHistory, log: quiet }).list();
  assert.deepEqual([third.uploads, third.hours], [[], {}], 'dopo l’azzeramento si resta a zero');
});

test('statistiche: un file corrotto non viene sovrascritto e non blocca nulla', async (t) => {
  const dataDir = tempDir(t);
  const file = path.join(dataDir, 'stats.json');
  fs.writeFileSync(file, '{rotto');
  const stats = createStats({ dataDir, log: quiet });
  stats.count('x');
  await stats.addUpload(ENTRY);
  stats.flush();
  assert.equal((await stats.list()).ok, false);
  assert.equal((await stats.reset()).ok, false);
  assert.equal(fs.readFileSync(file, 'utf8'), '{rotto');
});

test('statistiche: un file controllato più volte conta una volta, con l’ultimo esito', async (t) => {
  const stats = createStats({ dataDir: tempDir(t), log: quiet });
  stats.checkDuplicates({ target: '/a', found: true });
  stats.checkDuplicates({ target: '/a', found: true });
  stats.checkDuplicates({ target: '/a', found: false });
  stats.checkDuplicates({ target: '/b', found: true });
  const [counts] = Object.values((await stats.list()).hours);
  assert.equal(counts['dupes|found'][0], 1);
  assert.equal(counts['dupes|clear'][0], 1);
  stats.flush();
});

test('conteggi: ogni operazione una volta, annullate e richieste sbagliate escluse', async (t) => {
  const counts = {};
  const uploads = [];
  const stats = {
    count: (key, { times = 1, bytes = 0 } = {}) => { counts[key] = [(counts[key]?.[0] || 0) + times, (counts[key]?.[1] || 0) + bytes]; },
    addUpload: async (entry) => uploads.push(entry)
  };
  const usage = createUsage(stats);
  t.after(usage.stop);
  const done = async () => ({ ok: true });
  const results = [{ ok: true, outputPath: '/t', size: 50 }, { ok: false, error: 'Operazione annullata.' }, { ok: false, error: 'guasto' }];
  const services = usage.watch({
    metadata: { fetchMetadata: async () => { throw Object.assign(new Error('x'), { status: 400 }); } },
    screenshots: { generate: async () => ({ ok: true, images: [{}, { menu: true }] }), capture: async () => ({ ok: true, image: { manual: true } }) },
    bdinfo: { scan: done },
    torrents: { create: async () => results.shift(), find: async () => ({ ok: true, torrentPath: '/t' }) },
    tracker: { fetchTorrent: done, searchDuplicates: async () => ({ ok: false, error: 'HTTP 500' }), upload: done, downloadTorrent: done },
    torrentClients: { add: done },
    arr: { run: async () => ({ ok: true, imported: 2, updated: 1 }) },
    rename: { apply: async () => ({ ok: true, results: [1, 2] }) },
    mkv: { runJob: async () => ({ results: [{ ok: true }, { ok: false }] }) },
    uploadHistory: { add: (entry) => ({ ok: true, entry }) }
  });
  await assert.rejects(services.metadata.fetchMetadata());
  await services.torrents.create();
  await services.torrents.create();
  await services.torrents.create();
  await services.tracker.upload({ torrent: '/t', size: 50 });
  await services.torrents.find();
  await services.tracker.upload({ torrent: '/t', size: 50 });
  await services.tracker.upload({ torrent: '/t', size: 50 });
  await services.tracker.searchDuplicates();
  await services.screenshots.generate();
  await services.screenshots.capture();
  await services.arr.run({ service: 'radarr' });
  await services.rename.apply();
  await services.mkv.runJob();
  services.uploadHistory.add(ENTRY);
  await usage.watchImageUpload(async () => ({ ok: false }))('/manca.png', 'imgbb');
  channel.publish({ kind: 'api', service: 'tmdb', ok: true, ms: 1 });
  channel.publish({ kind: 'cache', hit: true });
  assert.deepEqual(counts, {
    'stage|torrent|ok': [1, 0], 'torrent|created': [1, 50], 'stage|torrent|error': [1, 0],
    'stage|upload|ok': [3, 0], 'api|shareisland|ok': [3, 0], 'torrent|reused': [1, 50],
    'stage|dupes|error': [1, 0], 'api|shareisland|error': [1, 0],
    'stage|screens|ok': [1, 0], 'shots|auto': [1, 0], 'shots|menu': [1, 0], 'shots|manual': [1, 0],
    'stage|arr|ok': [1, 0], 'after|radarr|ok': [3, 0], 'prepare|rename': [2, 0], 'prepare|tags': [1, 0],
    'image|imgbb|error': [1, 0], 'api|tmdb|ok': [1, 0], 'cache|scene|hit': [1, 0]
  });
  assert.equal(uploads.length, 1);
});
