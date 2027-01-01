'use strict';

// Costruisce l'applicazione senza metterla in ascolto, così i test possono usarla.
const path = require('path');
const express = require('express');
const { createAssets } = require('./assets');
const { createAuth } = require('./auth');
const { createBusy } = require('./busy');
const { AppError } = require('./errors');
const { createEvents } = require('./events');
const { createPathGuard } = require('./paths');
const { createApiRoutes } = require('./routes/api');
const { createArr } = require('./services/arr');
const { createApiKeys } = require('./services/api-keys');
const { createBdInfo } = require('./services/bdinfo');
const { createFiles } = require('./services/files');
const { createNotifications } = require('./services/notifications');
const { createRememberedIds } = require('./services/remembered-ids');
const { createSchedule } = require('./services/schedule');
const { createJobs } = require('./services/jobs');
const { createMetadata } = require('./services/metadata');
const { createMkv } = require('./services/mkv');
const { createRename } = require('./services/rename');
const { uploadImage } = require('./services/image-hosts');
const { createScene } = require('./services/scene');
const { createScreenshots } = require('./services/screenshots');
const { VIDEO_EXTS } = require('./services/media');
const { createSettings } = require('./settings');
const { createTasks } = require('./tasks');
const { createTorrentClients } = require('./services/torrent-clients');
const { createTorrents } = require('./services/torrents');
const { createTracker } = require('./services/tracker');
const { createUpdates } = require('./services/updates');
const { createStats } = require('./services/stats');
const { createUploadHistory } = require('./services/upload-history');
const { createUsage } = require('./usage');
const { version } = require('../package.json');

const APP_DIR = path.join(__dirname, '../app');
const ICONS_DIR = path.join(__dirname, '../assets/icons');

const CSP = [
  "default-src 'self'",
  "img-src 'self' data: https:",
  "style-src 'self' https://fonts.googleapis.com",
  // L'anteprima BBCode usa colori e dimensioni negli attributi style.
  "style-src-attr 'unsafe-inline'",
  'font-src https://fonts.gstatic.com',
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join('; ');

function createApp(config, { log = console } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ? 1 : false);

  const assets = createAssets(APP_DIR);
  const auth = createAuth(config);
  const guard = createPathGuard(config.roots);
  const events = createEvents();
  const busy = createBusy();
  const { tools } = config;
  const settings = createSettings({
    ...config,
    // Il browser usa questi valori solo per sapere cosa è disponibile.
    fixed: {
      torrentOutputDir: config.outputDir,
      ffmpegPath: tools.ffmpeg && tools.ffprobe ? tools.ffmpeg : '',
      bdinfoPath: tools.bdinfo,
      torrentMkbrrPath: tools.mkbrr
    },
    log
  });
  const { getSecret } = settings;
  const files = createFiles({ guard });
  const rename = createRename({ guard, dataDir: config.dataDir });
  const mkv = createMkv({
    guard,
    tools,
    onProgress: (data) => events.send('mkv-progress', data)
  });

  async function resolveVideo(input) {
    const real = await guard.resolveExisting(input);
    if (!VIDEO_EXTS.has(path.extname(real).toLowerCase()) && !/\.ifo$/i.test(real)) {
      throw new AppError(400, 'Non è un file video supportato.');
    }
    return real;
  }

  const metadata = createMetadata({ getSecret });
  const uploadHistory = createUploadHistory({ dataDir: config.dataDir, fetchPoster: metadata.fetchPoster });
  const stats = createStats({ dataDir: config.dataDir, getHistory: () => uploadHistory.list().entries, log });
  const usage = createUsage(stats);

  const jobs = createJobs({ outputDir: config.outputDir });
  const screenshots = createScreenshots({
    resolveVideo,
    guard,
    jobs,
    tools,
    getSecret,
    getSettings: settings.getPublic,
    upload: usage.watchImageUpload(uploadImage),
    onProgress: (data) => events.send('screens-progress', data)
  });
  const torrents = createTorrents({
    guard,
    jobs,
    tools,
    getPasskey: () => getSecret('torrentPasskey'),
    onProgress: (data) => events.send('torrent-progress', data)
  });
  const scene = createScene({ cacheDir: path.join(config.dataDir, 'cache', 'srrdb'), jobs });
  const arr = createArr({ guard, settings });
  const bdinfo = createBdInfo({ guard, tools, onProgress: (data) => events.send('bdinfo-progress', data) });

  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin'
    });
    next();
  });

  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  app.use(auth.requireSafeWrite);

  // Uniche risorse visibili senza login.
  app.get('/login', assets.page('login.html'));
  for (const name of ['login.js', 'login.css']) {
    app.get(`${assets.prefix}/${name}`, (req, res, next) => {
      req.url = `/${name}`;
      assets.versioned(req, res, next);
    });
  }
  app.get('/icon.png', (_req, res) => res.sendFile('app.png', { root: ICONS_DIR }));
  app.post('/api/login', express.json({ limit: '10kb' }), auth.login);

  app.use(auth.requireSession);
  app.post('/api/logout', auth.logout);
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', express.json({ limit: '2mb' }));
  const notifications = createNotifications({ settings, log });
  const tracker = createTracker({ settings, jobs, torrents, scene, dataDir: config.dataDir });
  const services = usage.watch({
    guard,
    resolveVideo,
    settings,
    files,
    rename,
    mkv,
    events,
    jobs,
    screenshots,
    bdinfo,
    arr,
    metadata,
    apiKeys: createApiKeys({ getSecret }),
    scene,
    torrents,
    tracker: {
      ...tracker,
      async upload(job) {
        const result = await tracker.upload(job);
        notifications.uploadDone(job.form.get('name'), result).catch((error) => log.error('[notifiche]', error));
        return result;
      }
    },
    notifications,
    rememberedIds: createRememberedIds({ dataDir: config.dataDir, log }),
    torrentClients: createTorrentClients({ settings, jobs }),
    uploadHistory,
    stats,
    updates: createUpdates({ current: version }),
    tasks: createTasks(),
    runExclusive: busy.runExclusive
  });
  const schedule = createSchedule({
    dataDir: config.dataDir,
    tracker: services.tracker,
    torrentClients: services.torrentClients,
    uploadHistory: services.uploadHistory,
    notify: (message) => notifications.send(message).catch((error) => log.error('[notifiche]', error)),
    onChange: () => events.send('schedule', {}),
    log
  });
  app.use('/api', createApiRoutes({ ...services, schedule }));
  app.get(['/', '/index.html'], assets.page('index.html'));
  app.use(assets.prefix, assets.versioned);
  app.use(assets.plain);
  app.use((_req, res) => res.status(404).set('Cache-Control', 'no-store').send('Pagina non trovata.'));

  app.use((error, _req, res, _next) => {
    if (error instanceof AppError) {
      return res.status(error.status).json({ ok: false, error: error.message, ...error.extra });
    }
    if (error.status >= 400 && error.status < 500) {
      return res.status(error.status).json({ ok: false, error: 'Richiesta non valida.' });
    }
    log.error('[server]', error);
    return res.status(500).json({ ok: false, error: `Errore del server: ${error.code || error.message}` });
  });

  // Chiusura ordinata: finisce il file in corso, mai a metà di una scrittura.
  app.locals.shutdown = async () => {
    events.closeAll();
    mkv.cancel();
    bdinfo.cancelAll();
    torrents.cancelAll();
    await Promise.all([busy.idle(), schedule.close()]);
    usage.stop();
    stats.flush();
  };

  return app;
}

module.exports = { createApp };
