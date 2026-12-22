'use strict';

// Rotte HTTP: sottili, la logica sta in server/services/.
const fs = require('fs');
const path = require('path');
const express = require('express');
const { AppError } = require('../errors');
const { analyzeMediaText, scanPath } = require('../services/media');
const { version } = require('../../package.json');

const streamingServices = JSON.parse(fs.readFileSync(path.join(__dirname, '../../app/services.json'), 'utf8'));

function createApiRoutes(services) {
  const { guard, resolveVideo, settings, files, rename, mkv, events, runExclusive } = services;
  const { jobs, screenshots, bdinfo, metadata, apiKeys, scene, tasks } = services;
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

  route('post', '/media/scan', async ({ path: input }) => {
    const real = await guard.resolveExisting(input);
    const isDir = fs.statSync(real).isDirectory();
    return { ok: true, ...(await scanPath(isDir ? real : await resolveVideo(real))) };
  });
  route('post', '/media/mediainfo', async ({ path: input }) => ({
    ok: true,
    text: await analyzeMediaText(await resolveVideo(input))
  }));

  route('post', '/rename/preview', (body) => rename.preview(body));
  route('post', '/rename/apply', (body) => runExclusive('rinomina', () => rename.apply(body)));
  route('post', '/rename/undo', ({ id }) => runExclusive('annullamento rinomina', () => rename.undo(id)));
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
  route('post', '/keys/verify', (body) => apiKeys.verify(body));
  route('post', '/scene/detect', (body) => scene.detect(body));
  route('post', '/scene/nfo', (body) => scene.readNfo(body));
  route('post', '/scene/nfo/save', (body) => scene.saveNfo(body));

  route('post', '/jobs/write', (body) => jobs.write(body));
  route('post', '/jobs/read', (body) => jobs.read(body));
  route('post', '/jobs/list', (body) => jobs.list(body));
  route('post', '/jobs/delete-screenshot', (body) => jobs.removeScreenshot(body));

  // I lavori lunghi rispondono con { task }: l'esito si chiede a /tasks/:id.
  route('get', '/tasks/:id', (_body, req) => tasks.wait(req.params.id));
  route('post', '/screens/generate', async (body) => {
    const job = await screenshots.parseGenerate(body);
    return tasks.start(() => screenshots.generate(job));
  });
  route('post', '/screens/reupload', async (body) => {
    const job = await screenshots.parseReupload(body);
    return tasks.start(() => screenshots.reupload(job));
  });
  route('post', '/screens/capture', (body) => tasks.start(() => screenshots.capture(body)));
  route('post', '/screens/probe', (body) => screenshots.probe(body));
  route('post', '/screens/preview', (body) => screenshots.preview(body));

  route('post', '/bdinfo/run', async (body) => {
    const job = await bdinfo.parse(body);
    return tasks.start(() => bdinfo.scan(job));
  });
  route('post', '/bdinfo/cancel', (body) => bdinfo.cancel(body));

  router.get('/events', events.handler(() => ({ 'mkv-progress': mkv.snapshot() })));

  router.use((_req, _res, next) => next(new AppError(404, 'Funzione non disponibile.')));
  return router;
}

module.exports = { createApiRoutes };
