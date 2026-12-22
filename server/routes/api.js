'use strict';

// Rotte HTTP: sottili, la logica sta in server/services/.
const fs = require('fs');
const path = require('path');
const express = require('express');
const { AppError } = require('../errors');
const { VIDEO_EXTS, analyzeMediaText, scanPath } = require('../services/media');
const { version } = require('../../package.json');

const services = JSON.parse(fs.readFileSync(path.join(__dirname, '../../app/services.json'), 'utf8'));

function createApiRoutes({ guard, settings, files, rename, mkv, events, runExclusive }) {
  const router = express.Router();
  const route = (method, url, handler) =>
    router[method](url, async (req, res) => {
      res.json(await handler(req.body || {}, req));
    });

  async function resolveVideo(input) {
    const real = await guard.resolveExisting(input);
    if (!VIDEO_EXTS.has(path.extname(real).toLowerCase()) && !/\.ifo$/i.test(real)) {
      throw new AppError(400, 'Non è un file video supportato.');
    }
    return real;
  }

  route('get', '/session', () => ({ ok: true, version }));
  route('get', '/services', () => ({ ok: true, data: services }));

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

  router.get('/events', events.handler(() => ({ 'mkv-progress': mkv.snapshot() })));

  router.use((_req, _res, next) => next(new AppError(404, 'Funzione non disponibile.')));
  return router;
}

module.exports = { createApiRoutes };
