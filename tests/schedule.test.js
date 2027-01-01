'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { AppError } = require('../server/errors');
const { createSchedule } = require('../server/services/schedule');
const { tempDir } = require('./helpers/temp');

const HOUR = 60 * 60 * 1000;
const UPLOAD = { targetPath: '/media/Film.mkv', torrentPath: '/jobs/Film/BASE.torrent', nfoPath: '', data: { name: 'Film 2020 1080p' } };
const CLIENT = { savePath: '/downloads', category: 'radarr', tag: '', outputDir: '/jobs/Film', fileName: 'Film.torrent' };
const QUERY = { search: { tmdbId: '42', categoryId: '1', resolutionId: '3' }, ids: { tmdbId: '42' }, meta: { name: 'Film', format: 'WEB-DL', type: 'WEBDL', resolution: '1080p', category: 'MOVIE', filenames: [], filelist: [] } };
const found = (id) => ({ id, attributes: { name: `Film 2020 1080p WEB-DL-G${id}`, tmdb_id: 42, details_link: `https://shareisland.org/torrents/${id}` } });

function setup(t, { dataDir = tempDir(t, 'data') } = {}) {
  const world = { time: Date.now(), dataDir, uploads: [], history: [], sent: [], notes: [], dupes: [], releases: 0, uploadResult: { ok: true, torrentId: '77', message: 'ok', size: 9 }, parseError: null };
  world.open = () => {
    const schedule = createSchedule({
      dataDir,
      now: () => world.time,
      retryMs: 1,
      log: { error() {} },
      tracker: {
        parseUpload: async (upload) => {
          if (world.parseError) {
            throw world.parseError;
          }
          return upload;
        },
        release: () => { world.releases += 1; },
        upload: async (job) => {
          world.uploads.push(job);
          return world.uploadResult;
        },
        searchDuplicates: async () => (world.dupes ? { ok: true, data: { data: world.dupes } } : { ok: false, error: 'HTTP 500' }),
        downloadTorrent: async ({ downloadUrl }) => ({ ok: true, outputPath: downloadUrl })
      },
      torrentClients: { add: async (body) => { world.sent.push(body); return world.clientResult || { ok: true }; } },
      uploadHistory: { add: (entry) => world.history.push(entry) },
      notify: (message) => world.notes.push(message)
    });
    t.after(() => schedule.close());
    return schedule;
  };
  return world;
}

const plan = (world, extra = {}) => ({ at: world.time + HOUR, upload: UPLOAD, entry: { title: 'Film', sourceName: 'Film.mkv' }, client: CLIENT, duplicates: QUERY, ...extra });

test('upload programmato: parte all’ora scelta una volta sola, anche dopo un riavvio', async (t) => {
  const world = setup(t);
  const first = world.open();
  await first.add(plan(world));
  assert.equal(world.releases, 1, 'il torrent non resta bloccato');
  await assert.rejects(first.add(plan(world)), { status: 409 });
  await first.tick();
  assert.equal(world.uploads.length, 0);
  await first.close();

  const second = world.open();
  world.time += HOUR + 1000;
  await Promise.all([second.tick(), second.tick()]);
  await second.tick();
  assert.equal(world.uploads.length, 1);
  assert.deepEqual(second.list().jobs, []);
  const [entry] = world.history;
  assert.equal(entry.status, 'success');
  assert.equal(entry.sourceName, 'Film.mkv');
  assert.equal(entry.torrentPageUrl, 'https://shareisland.org/torrents/77');
  assert.deepEqual(world.sent, [{ torrentPath: 'https://shareisland.org/torrents/download/77', savePath: '/downloads', category: 'radarr', tag: '' }]);
  assert.equal(world.notes.length, 0, 'l’esito dell’upload lo avvisa il tracker');
});

test('upload programmato: solo un duplicato comparso dopo lo ferma', async (t) => {
  const world = setup(t);
  const schedule = world.open();
  world.dupes = [found(1)];
  await schedule.add(plan(world));
  world.dupes = [found(1), found(2)];
  world.time += HOUR;
  await schedule.tick();
  assert.equal(world.uploads.length, 0);
  const [job] = schedule.list().jobs;
  assert.equal(job.status, 'stopped');
  assert.match(job.message, /duplicato: Film 2020 1080p WEB-DL-G2/);
  assert.equal(world.notes[0].failed, true);
  await schedule.tick();
  assert.equal(world.notes.length, 1, 'non si riprova da soli');

  schedule.runNow({ id: job.id });
  await schedule.close();
  assert.equal(world.uploads.length, 1);
});

test('upload programmato: senza risposta sui duplicati o con i file cambiati non si carica', async (t) => {
  const world = setup(t);
  const schedule = world.open();
  await schedule.add(plan(world));
  world.dupes = null;
  world.time += HOUR;
  await schedule.tick();
  assert.match(schedule.list().jobs[0].message, /duplicati non riuscito: HTTP 500/);

  schedule.cancel({ id: schedule.list().jobs[0].id });
  world.dupes = [];
  await schedule.add(plan(world));
  world.parseError = new AppError(409, 'I file sono cambiati.');
  world.time += HOUR;
  await schedule.tick();
  assert.match(schedule.list().jobs[0].message, /^I file sono cambiati\. Non è stato caricato nulla/);
  assert.equal(world.uploads.length, 0);
});

test('upload programmato: in ritardo o interrotto aspetta una decisione', async (t) => {
  const world = setup(t);
  const schedule = world.open();
  await schedule.add(plan(world));
  await schedule.close();
  world.time += 3 * HOUR;
  const late = world.open();
  await late.tick();
  assert.match(late.list().jobs[0].message, /server era spento/);
  await late.close();

  const file = path.join(world.dataDir, 'scheduled-uploads.json');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"stopped"', '"running"'));
  const restarted = world.open();
  await restarted.tick();
  assert.equal(restarted.list().jobs[0].status, 'uncertain');
  assert.match(world.notes.at(-1).text, /controlla sul sito/);
  assert.equal(world.uploads.length, 0);
});

test('upload programmato: esito del tracker e del client', async (t) => {
  const world = setup(t);
  const schedule = world.open();
  await schedule.add(plan(world));
  world.uploadResult = { ok: false, error: 'Validation Error.', details: 'name: già usato' };
  world.time += HOUR;
  await schedule.tick();
  assert.deepEqual([world.history[0].status, world.history[0].statusText], ['error', 'Validation Error.\nname: già usato']);
  assert.equal(world.sent.length, 0);

  await schedule.add(plan(world));
  world.uploadResult = { ok: true, torrentId: '78' };
  world.clientResult = { ok: false, error: 'connessione rifiutata' };
  world.time += HOUR;
  await schedule.tick();
  assert.equal(world.history[1].status, 'success');
  assert.match(world.notes[0].text, /upload è riuscito.*connessione rifiutata/);
});

test('upload programmato: orari e dati non validi, annullamento', async (t) => {
  const world = setup(t);
  const schedule = world.open();
  for (const at of [world.time, world.time - 1, world.time + 61 * 24 * HOUR, 'domani']) {
    await assert.rejects(schedule.add(plan(world, { at })), { status: 400 });
  }
  await assert.rejects(schedule.add(plan(world, { entry: null })), { status: 400 });
  world.parseError = new AppError(400, 'Dati di upload non validi.');
  await assert.rejects(schedule.add(plan(world)), { status: 400 });
  world.parseError = null;
  const { id } = await schedule.add(plan(world, { client: null, duplicates: null }));
  schedule.cancel({ id });
  assert.throws(() => schedule.cancel({ id }), { status: 404 });
  world.time += HOUR;
  await schedule.tick();
  assert.equal(world.uploads.length, 0);
});
