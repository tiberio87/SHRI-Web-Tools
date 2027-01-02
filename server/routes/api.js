'use strict';

// Rotte HTTP: sottili, la logica sta in server/services/.
const fs = require('fs');
const path = require('path');
const express = require('express');
const { AppError } = require('../errors');
const { createTextFile } = require('../services/text-file');
const { analyzeMediaText, findDiscFolder, scanPath } = require('../services/media');
const { version } = require('../../package.json');

const streamingServices = JSON.parse(fs.readFileSync(path.join(__dirname, '../../app/services.json'), 'utf8'));

function createApiRoutes(services) {
  const { guard, resolveVideo, settings, files, rename, mkv, events, runExclusive } = services;
  const { jobs, screenshots, bdinfo, arr, metadata, apiKeys, scene, tasks } = services;
  const { torrents, tracker, torrentClients, uploadHistory, stats, timed, updates } = services;
  const { notifications, rememberedIds, schedule } = services;
  // Gli ID ricordati seguono i file che l'app rinomina.
  const followMoves = async (work) => {
    const result = await work;
    if (result.ok) {
      rememberedIds.follow(result.results);
    }
    return result;
  };
  const readTextFile = createTextFile({ guard });
  const scanMedia = timed('media', scanPath);
  const router = express.Router();
  const route = (method, url, handler) =>
    router[method](url, async (req, res) => {
      res.json(await handler(req.body || {}, req));
    });

  route('get', '/session', () => ({ ok: true, version }));
  route('get', '/services', () => ({ ok: true, data: streamingServices }));

  route('get', '/settings', () => ({ ok: true, settings: settings.getPublic() }));
  route('put', '/settings', (body) => ({ ok: true, settings: settings.update(body) }));

  route('get', '/files', (_body, req) => files.list(typeof req.query.path === 'string' ? req.query.path : ''));

  route('post', '/files/text', (body) => readTextFile(body));

  route('post', '/media/scan', async ({ path: input }) => {
    const selected = await guard.resolveExisting(input);
    const real = findDiscFolder(selected, guard.isRoot) || selected;
    const isDir = fs.statSync(real).isDirectory();
    return { ok: true, ...(await scanMedia(isDir ? real : await resolveVideo(real))) };
  });
  route('post', '/media/mediainfo', async ({ path: input }) => ({
    ok: true,
    text: await analyzeMediaText(await resolveVideo(input))
  }));

  route('post', '/rename/preview', (body) => rename.preview(body));
  route('post', '/rename/apply', (body) => followMoves(runExclusive('rinomina', () => rename.apply(body))));
  route('get', '/files/search', (_body, req) => files.search(req.query));
  route('post', '/rename/undo', ({ id }) => followMoves(runExclusive('annullamento rinomina', () => rename.undo(id))));
  route('get', '/rename/history', () => rename.history());

  route('post', '/mkv/inspect', ({ path: input }) => mkv.inspect(input));
  route('post', '/mkv/run', async (body) => {
    // Risponde subito: avanzamento ed esito arrivano con l'evento mkv-progress.
    const job = await mkv.parseJob(body);
    runExclusive('scrittura dei tag MKV', () => mkv.runJob(job));
    return { ok: true, id: job.id };
  });
  route('post', '/mkv/cancel', () => mkv.cancel());

  route('post', '/metadata', (body) => metadata.fetchMetadata(body));
  route('post', '/metadata/search', (body) => metadata.searchTitles(body));
  route('post', '/ids', (body) => rememberedIds.get(body));
  route('post', '/ids/save', (body) => rememberedIds.save(body));
  route('post', '/notifications/test', (body) => notifications.test(body));
  route('post', '/keys/verify', (body) => apiKeys.verify(body));
  route('post', '/scene/detect', (body) => scene.detect(body));
  route('post', '/scene/nfo', (body) => scene.readNfo(body));
  route('post', '/scene/nfo/save', (body) => scene.saveNfo(body));

  route('post', '/jobs/write', (body) => jobs.write(body));
  route('post', '/jobs/read', (body) => jobs.read(body));
  route('post', '/jobs/delete-screenshot', (body) => jobs.removeScreenshot(body));

  // I lavori lunghi rispondono con { task }: l'esito si chiede a /tasks/:id.
  route('get', '/tasks/:id', (_body, req) => tasks.wait(req.params.id));
  route('post', '/screens/generate', async (body) => {
    const job = await screenshots.parseGenerate(body);
    return tasks.start(() => screenshots.generate(job));
  });
  route('post', '/screens/capture', (body) => tasks.start(() => screenshots.capture(body)));
  route('post', '/screens/overlay', (body) => screenshots.overlayPreview(body));
  route('post', '/screens/probe', (body) => screenshots.probe(body));
  route('post', '/screens/preview', (body) => screenshots.preview(body));

  route('post', '/bdinfo/run', async (body) => {
    const job = await bdinfo.parse(body);
    return tasks.start(() => bdinfo.scan(job));
  });
  route('post', '/bdinfo/cancel', (body) => bdinfo.cancel(body));

  route('post', '/torrents/create', async (body) => {
    const job = await torrents.parse(body);
    // Esclusivo: rinominare o scrivere tag durante il calcolo lo invaliderebbe.
    return tasks.start(() => runExclusive('creazione del .torrent', () => torrents.create(job)));
  });
  route('post', '/torrents/cancel', (body) => torrents.cancel(body));
  route('post', '/torrents/find', (body) => torrents.find(body));

  route('post', '/tracker/torrent', (body) => tracker.fetchTorrent(body));
  route('post', '/tracker/duplicates', (body) => tracker.searchDuplicates(body));
  route('post', '/tracker/upload', async (body) => {
    const job = await tracker.parseUpload(body);
    return tasks.start(() => tracker.upload(job));
  });
  route('post', '/tracker/download', (body) => tracker.downloadTorrent(body));

  route('post', '/client/test', (body) => torrentClients.test(body));
  route('post', '/client/add', (body) => torrentClients.add(body));

  route('post', '/arr/test', (body) => arr.test(body));
  route('post', '/arr/ids', (body) => arr.findIds(body));
  route('post', '/arr/preview', (body) => {
    const job = arr.parse(body);
    return tasks.start(() => arr.preview(job));
  });
  route('post', '/arr/import', (body) => {
    const job = arr.parse(body);
    // Esclusivo: rinominare durante la copia la farebbe fallire a metà.
    return tasks.start(() => runExclusive(`importazione in ${job.app.name}`, () => arr.run(job)));
  });

  route('get', '/uploads', () => uploadHistory.list());
  route('post', '/uploads', (body) => uploadHistory.add(body));
  route('post', '/uploads/delete', (body) => uploadHistory.remove(body));
  route('post', '/uploads/posters', () => uploadHistory.fillPosters());
  route('post', '/uploads/clear', () => uploadHistory.clear());
  route('get', '/schedule', () => schedule.list());
  route('post', '/schedule', (body) => schedule.add(body));
  route('post', '/schedule/cancel', (body) => schedule.cancel(body));
  route('post', '/schedule/run', (body) => schedule.runNow(body));
  route('get', '/stats', () => stats.list());
  route('post', '/stats/duplicates', (body) => stats.checkDuplicates(body));
  route('post', '/stats/reset', () => stats.reset());
  route('get', '/update', () => updates.check());

  router.get('/jobs/torrent', async (req, res) => {
    const file = await jobs.resolveTorrent(req.query.path);
    res.download(file, path.basename(file), { dotfiles: 'allow' }, (error) => {
      if (error && !res.headersSent) {
        res.status(404).json({ ok: false, error: 'File non trovato.' });
      }
    });
  });

  router.get('/events', events.handler(() => ({ 'mkv-progress': mkv.snapshot() })));

  router.use((_req, _res, next) => next(new AppError(404, 'Funzione non disponibile.')));
  return router;
}

module.exports = { createApiRoutes };
