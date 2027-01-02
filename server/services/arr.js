'use strict';

// Importazione diretta in Radarr e Sonarr, senza passare da un torrent.
// Sempre in modalità "copy": con "auto" o "move" sposterebbero l'originale, che
// può essere in seed. Con gli hardlink attivi la copia non occupa altro spazio.
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { AppError } = require('../errors');
const { SECRET_PLACEHOLDER } = require('../settings');
const { buildBaseUrl, request } = require('./torrent-clients');
const { findDiscFolder } = require('./media');
const { correct, parseFix } = require('./arr-corrections');

const APPS = {
  radarr: { name: 'Radarr', url: 'radarrUrl', key: 'radarrApiKey', mappings: 'radarrPathMappings' },
  sonarr: { name: 'Sonarr', url: 'sonarrUrl', key: 'sonarrApiKey', mappings: 'sonarrPathMappings' }
};
const IDS_TIMEOUT_MS = 3000;
const MAX_IMPORT_MS = 60 * 60 * 1000;

const REASONS = [
  [/^sample$/i, 'Sembra un campione: dura molto meno del previsto.'],
  [/determine if file is a sample/i, 'Durata non leggibile.'],
  [/not an? .*upgrade|existing file|equal or higher/i, 'Non migliora il file già in libreria.'],
  [/free space/i, 'Spazio insufficiente nella libreria.']
];

function translateReason(reason) {
  return REASONS.find(([pattern]) => pattern.test(reason))?.[1] || reason;
}

// S01E02, S01E02E03, S01E02-E04
function parseEpisodes(name) {
  const match = String(name).match(/\bS(\d{1,4})((?:[-.\s]?E\d{1,4})+)/i);
  if (!match) {
    return null;
  }
  const numbers = [...match[2].matchAll(/([-.\s]?)E(\d+)/gi)];
  const episodes = [];
  for (const [, separator, digits] of numbers) {
    const number = Number(digits);
    const previous = episodes.at(-1);
    if (separator === '-' && previous < number && number - previous < 100) {
      for (let next = previous + 1; next < number; next += 1) {
        episodes.push(next);
      }
    }
    episodes.push(number);
  }
  return { season: Number(match[1]), episodes: [...new Set(episodes)] };
}

// Il titolo prima di SxxEyy, per capire se una cartella contiene più serie.
function seriesKey(name) {
  const title = String(name).split(/\bS\d{1,4}[-.\s]?E\d/i)[0];
  return title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/ (19|20)\d{2}$/, '');
}

const fileName = (value) => String(value || '').split(/[\\/]/).pop();
const pad = (value) => String(value).padStart(2, '0');

function createArr({ guard, settings, pollMs = 1500 }) {
  function getApp(service) {
    const app = Object.hasOwn(APPS, service) ? APPS[service] : null;
    if (!app) {
      throw new AppError(400, 'Servizio non valido.');
    }
    return app;
  }

  function connect(app, url, apiKey, timeout = 5 * 60 * 1000) {
    if (!String(url || '').trim() || !apiKey) {
      throw new AppError(400, `${app.name} non configurato: aggiungi indirizzo e API key nelle Impostazioni.`);
    }
    const baseUrl = buildBaseUrl(url);
    return async (route, body, method = body ? 'POST' : 'GET') => {
      const response = await request(`${baseUrl}/api/v3/${route}`, {
        method,
        headers: { 'x-api-key': apiKey, accept: 'application/json', ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
        name: app.name,
        timeout
      });
      if (response.status === 401) {
        throw new Error(`${app.name}: API key errata.`);
      }
      let data;
      try {
        data = JSON.parse(response.body);
      } catch {
        throw new Error(`${app.name}: risposta non valida (HTTP ${response.status}). Controlla l'indirizzo.`);
      }
      if (response.status >= 400) {
        const detail = data?.message || data?.[0]?.errorMessage || '';
        throw new Error(`${app.name}: HTTP ${response.status}${detail ? `, ${String(detail).slice(0, 200)}` : ''}`);
      }
      return data;
    };
  }

  const connectSaved = (app) => connect(app, settings.getPublic()[app.url], settings.getSecret(app.key));

  // Prova i valori del modulo, anche non ancora salvati.
  async function test({ service, url, apiKey }) {
    const app = getApp(service);
    const call = connect(app, url, apiKey === SECRET_PLACEHOLDER ? settings.getSecret(app.key) : String(apiKey || '').trim());
    try {
      const status = await call('system/status');
      if (status?.appName !== app.name) {
        throw new Error(status?.appName ? `A questo indirizzo risponde ${status.appName}, non ${app.name}.` : `A questo indirizzo non risponde ${app.name}.`);
      }
      return { ok: true, version: String(status.version || '') };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  // Gli ID del film o della serie in libreria che corrisponde a questo nome, se c'è.
  // Serve solo ad aiutare il riconoscimento: se il programma non risponde si va avanti.
  async function findIds({ service, name }) {
    const app = getApp(service);
    const title = typeof name === 'string' ? name.trim().slice(0, 300) : '';
    const saved = settings.getPublic();
    if (!title || !saved[`${service}Enabled`]) {
      return { ok: true, ids: null };
    }
    try {
      const call = connect(app, saved[app.url], settings.getSecret(app.key), IDS_TIMEOUT_MS);
      const { movie, series } = await call(`parse?title=${encodeURIComponent(title)}`);
      const found = (service === 'radarr' ? movie : series) || {};
      const [tmdb, tvdb] = [found.tmdbId, found.tvdbId].map((value) => (Number(value) > 0 ? String(value) : ''));
      const imdb = /^tt\d+$/.test(found.imdbId) ? found.imdbId : '';
      return { ok: true, ids: tmdb || imdb || tvdb ? { tmdb, imdb, tvdb, type: service === 'radarr' ? 'movie' : 'tv', from: app.name } : null };
    } catch {
      return { ok: true, ids: null };
    }
  }

  function parse({ service, path: input, tmdbId, tvdbId, plan, fix }) {
    const app = getApp(service);
    connectSaved(app);
    const id = (value) => (/^\d{1,10}$/.test(String(value || '')) ? Number(value) : 0);
    return { app, service, input, tmdbId: id(tmdbId), tvdbId: id(tvdbId), plan: String(plan || ''), fix: parseFix(fix) };
  }

  async function findCandidates(job, call) {
    const real = await guard.resolveExisting(job.input);
    if (guard.isRoot(real)) {
      throw new AppError(400, 'Scegli un file o una cartella dentro la radice.');
    }
    const entries = (await fs.stat(real)).isDirectory() ? await fs.readdir(real) : [];
    if (findDiscFolder(real, guard.isRoot) || entries.some((entry) => /^(bdmv|video_ts)$/i.test(entry))) {
      throw new AppError(400, `${job.app.name} non importa i dischi interi (BDMV e VIDEO_TS).`);
    }
    const { applyPathMappings } = await import('../../app/renderer/path-utils.js');
    const mappings = settings.getPublic()[job.app.mappings].filter(({ local, remote }) => local && remote);
    const remote = applyPathMappings(real, mappings);
    const items = await call(`manualimport?folder=${encodeURIComponent(remote)}&filterExistingFiles=true`);
    if (!Array.isArray(items) || !items.length) {
      throw new Error(`${job.app.name} non trova video in "${remote}". Se vede i file con un altro percorso, aggiungi un mapping nelle Impostazioni; se il file è già nella sua libreria non c'è nulla da importare.`);
    }
    return items.sort((a, b) => String(a.path).localeCompare(String(b.path), undefined, { numeric: true }));
  }

  function toFile(item, extra) {
    const { path: filePath, folderName, quality, languages, releaseGroup, indexerFlags, releaseType } = item;
    return { path: filePath, folderName, quality, languages, releaseGroup, indexerFlags, releaseType, ...extra };
  }

  // Gli elenchi di qualità e lingue del programma, solo se servono.
  async function loadCatalog(job, call) {
    if (!job.fix) {
      return null;
    }
    const [definitions, languages] = [await call('qualitydefinition'), await call('language')];
    return { qualities: definitions.map(({ quality }) => quality), languages, withEdition: job.service === 'radarr' };
  }

  // In una cartella la risoluzione è quella di ogni file, non quella della scheda.
  const readResolution = (item) => Number(item.quality?.quality?.resolution) || 0;

  function describe(item, { target, file, problem = '', existing = null, job, catalog, episodes, isPart }) {
    const already = Boolean(!problem && existing && existing.size === item.size);
    const fixed = file && catalog ? correct(already ? existing : item, { ...job.fix, ...(isPart && { resolution: readResolution(item) || job.fix.resolution }) }, { ...catalog, episodes }) : null;
    const changes = problem || !fixed ? [] : fixed.changes;
    const update = already && changes.length > 0;
    if (fixed && !already) {
      Object.assign(file, fixed.values, fixed.releaseName && { folderName: fixed.releaseName });
    }
    const shown = already ? existing : item;
    return {
      name: fileName(item.path),
      size: item.size,
      quality: (fixed?.values.quality || shown.quality)?.quality?.name || '',
      languages: (fixed?.values.languages || shown.languages || []).map(({ name }) => name).filter(Boolean),
      target,
      problem: already && !update ? 'È già in libreria.' : problem,
      inLibrary: already,
      update,
      changes,
      replaces: !problem && !already && existing ? fileName(existing.relativePath) || 'un altro file' : '',
      warnings: (already ? [] : item.rejections || [])
        .map(({ reason }) => String(reason))
        .filter((reason) => !/^(unknown (movie|series)|invalid season|.*unable to parse)/i.test(reason))
        .map(translateReason),
      file,
      fileId: update ? existing.id : 0,
      values: update ? { ...fixed.values, ...(fixed.releaseName && { sceneName: fixed.releaseName }) } : null
    };
  }

  async function planMovie(job, call, items) {
    // Un film è un solo file: gli altri (extra, campioni) lo sostituirebbero.
    const main = items.reduce((best, item) => (item.size > best.size ? item : best));
    const movieId = main.movie?.id;
    const movie = job.tmdbId ? (await call(`movie?tmdbId=${job.tmdbId}`))[0] : movieId && (await call(`movie/${movieId}`));
    if (!movie) {
      throw new Error(job.tmdbId
        ? 'Questo film non è nella libreria di Radarr: aggiungilo lì e riprova.'
        : 'Radarr non riconosce il film: indica l’ID TMDB nella scheda e riprova.');
    }
    const catalog = await loadCatalog(job, call);
    const target = `${movie.title}${movie.year ? ` (${movie.year})` : ''}`;
    return items.map((item) =>
      describe(item, item === main
        ? { target, existing: movie.movieFile, file: toFile(item, { movieId: movie.id }), job, catalog }
        : { target: '', problem: 'Non è il file principale: resta fuori.' }));
  }

  // Più serie nella stessa cartella: con numeri uguali finirebbero una al posto dell'altra.
  function findOtherSeries(items, series, title) {
    if (items.length < 2) {
      return () => false;
    }
    const keyOf = (item) => seriesKey(fileName(item.path));
    const known = new Set([series.title, title, ...(series.alternateTitles || []).map((entry) => entry.title)].map((value) => seriesKey(value || '')));
    items.filter((item) => item.series?.id === series.id).forEach((item) => known.add(keyOf(item)));
    if (!items.some((item) => keyOf(item) && known.has(keyOf(item)))) {
      // Nessun titolo noto: valgono i file più in alto, non quelli in sottocartelle.
      const depth = (item) => String(item.path).split(/[\\/]/).length;
      const top = Math.min(...items.map(depth));
      known.add(keyOf(items.find((item) => depth(item) === top && keyOf(item)) || items[0]));
    }
    known.add('');
    return (item) => (item.series?.id ? item.series.id !== series.id : !known.has(keyOf(item)));
  }

  async function planSeries(job, call, items) {
    let series = null;
    if (job.tvdbId) {
      [series] = await call(`series?tvdbId=${job.tvdbId}`);
    } else if (job.tmdbId) {
      series = (await call('series')).find(({ tmdbId }) => tmdbId === job.tmdbId);
    }
    if (!series && (job.tvdbId || job.tmdbId)) {
      throw new Error('Questa serie non è nella libreria di Sonarr: aggiungila lì e riprova.');
    }
    series ||= items.find((item) => item.series?.id)?.series;
    if (!series) {
      throw new Error('Sonarr non riconosce la serie: indica l’ID TMDB nella scheda e riprova.');
    }
    const [allEpisodes, existingFiles] = [await call(`episode?seriesId=${series.id}`), await call(`episodefile?seriesId=${series.id}`)];
    const catalog = await loadCatalog(job, call);
    const isOther = findOtherSeries(items, series, job.fix?.title);
    if (job.fix && items.some(isOther)) {
      // La scheda può aver letto il file dell'altra serie: valgono solo i dati non tecnici.
      Object.assign(job.fix, { languages: [], releaseName: '' });
    }
    const used = new Set();
    return items.map((item) => {
      if (isOther(item)) {
        return describe(item, { target: '', problem: 'Sembra di un’altra serie: resta fuori.' });
      }
      let episodes = item.series?.id === series.id ? item.episodes || [] : [];
      if (!episodes.length) {
        let parsed = parseEpisodes(fileName(item.path));
        if (!parsed && items.length === 1 && job.fix?.episode !== null && job.fix?.season != null) {
          parsed = { season: job.fix.season, episodes: [job.fix.episode] };
        }
        episodes = parsed ? allEpisodes.filter((entry) => entry.seasonNumber === parsed.season && parsed.episodes.includes(entry.episodeNumber)) : [];
        episodes = episodes.length === parsed?.episodes.length ? episodes : [];
      }
      if (!episodes.length) {
        return describe(item, { target: '', problem: 'Episodio non riconosciuto.' });
      }
      const ids = episodes.map(({ id }) => id);
      const target = `${series.title} ${episodes.map((entry) => `S${pad(entry.seasonNumber)}E${pad(entry.episodeNumber)}`).join(' ')}${episodes.length === 1 && episodes[0].title ? `, ${episodes[0].title}` : ''}`;
      if (ids.some((id) => used.has(id))) {
        return describe(item, { target, problem: 'Un altro file della cartella è lo stesso episodio.' });
      }
      ids.forEach((id) => used.add(id));
      const fileIds = allEpisodes.filter(({ id }) => ids.includes(id)).map(({ episodeFileId }) => episodeFileId);
      const existing = existingFiles.find(({ id }) => fileIds.includes(id));
      return describe(item, { target, existing, file: toFile(item, { seriesId: series.id, episodeIds: ids }), job, catalog, episodes, isPart: items.length > 1 });
    });
  }

  async function buildPlan(job, call) {
    const items = await findCandidates(job, call);
    const files = await (job.service === 'radarr' ? planMovie : planSeries)(job, call, items);
    const plan = crypto.createHash('sha256').update(JSON.stringify(files.map(({ name, size, target, problem, replaces, changes, file, fileId }) => [name, size, target, problem, replaces, changes, file, fileId]))).digest('hex');
    return { files, plan };
  }

  const publicFiles = (files) => files.map(({ file: _file, fileId: _fileId, values: _values, ...rest }) => rest);

  async function preview(job) {
    const call = connectSaved(job.app);
    const { files, plan } = await buildPlan(job, call);
    const { copyUsingHardlinks } = await call('config/mediamanagement');
    const relevant = files.filter(({ file }) => file);
    return { ok: true, plan, files: publicFiles(files), inLibrary: relevant.length > 0 && relevant.every((entry) => entry.inLibrary), hardlinks: copyUsingHardlinks === true };
  }

  // Il comando dice "riuscito" anche se un file è saltato: si guarda la libreria.
  async function findMissing(job, call, files) {
    const sizes = new Map();
    if (job.service === 'radarr') {
      const { movieFile } = await call(`movie/${files[0].file.movieId}`);
      return files.filter(({ size }) => movieFile?.size !== size);
    }
    const { seriesId } = files[0].file;
    const [episodes, episodeFiles] = [await call(`episode?seriesId=${seriesId}`), await call(`episodefile?seriesId=${seriesId}`)];
    const sizeById = new Map(episodeFiles.map(({ id, size }) => [id, size]));
    episodes.forEach(({ id, episodeFileId }) => sizes.set(id, sizeById.get(episodeFileId)));
    return files.filter(({ size, file }) => file.episodeIds.some((id) => sizes.get(id) !== size));
  }

  async function runCommand(job, call, body) {
    let command = await call('command', body);
    const deadline = Date.now() + MAX_IMPORT_MS;
    while (['queued', 'started'].includes(command.status)) {
      if (Date.now() > deadline) {
        throw new Error(`${job.app.name} sta ancora lavorando: controlla lì l'esito.`);
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
      command = await call(`command/${command.id}`);
    }
    return command.status === 'completed';
  }

  // File già in libreria: si correggono i dati e il programma li rinomina lì.
  // L'originale è un altro nome dello stesso file e non cambia.
  async function updateLibrary(job, call, files) {
    if (!files.length) {
      return true;
    }
    const route = job.service === 'radarr' ? 'moviefile' : 'episodefile';
    for (const { fileId, values } of files) {
      const current = await call(`${route}/${fileId}`);
      await call(`${route}/${fileId}`, { ...current, ...values }, 'PUT');
      if (job.service === 'sonarr' && values.languages) {
        // Sonarr accetta le lingue solo da qui: sull'altra rotta le ignora senza errori.
        await call('episodefile/editor', { episodeFileIds: [fileId], languages: values.languages }, 'PUT');
      }
    }
    const naming = await call('config/naming');
    if (!(job.service === 'radarr' ? naming.renameMovies : naming.renameEpisodes)) {
      return true;
    }
    const owner = job.service === 'radarr' ? { movieId: files[0].file.movieId } : { seriesId: files[0].file.seriesId };
    return runCommand(job, call, { name: 'RenameFiles', ...owner, files: files.map(({ fileId }) => fileId) });
  }

  async function run(job) {
    const call = connectSaved(job.app);
    const { files, plan } = await buildPlan(job, call);
    if (plan !== job.plan) {
      throw new AppError(409, `La situazione in ${job.app.name} è cambiata: riapri l'anteprima.`);
    }
    const selected = files.filter(({ problem }) => !problem);
    if (!selected.length) {
      throw new AppError(400, 'Nessun file da importare.');
    }
    const updates = selected.filter(({ update }) => update);
    const imports = selected.filter(({ update }) => !update);
    const completed = !imports.length || await runCommand(job, call, { name: 'ManualImport', importMode: 'copy', files: imports.map(({ file }) => file) });
    const missing = imports.length ? await findMissing(job, call, imports) : [];
    const imported = imports.length - missing.length;
    const renamed = await updateLibrary(job, call, updates);
    const result = { imported, updated: updates.length };
    if (!completed || missing.length) {
      return {
        ok: false,
        ...result,
        error: `Importati ${imported} file su ${imports.length}. ${job.app.name} ha saltato: ${missing.map(({ name }) => name).slice(0, 5).join(', ') || '-'}. Il motivo è nei suoi log.`
      };
    }
    if (!renamed) {
      return { ok: false, ...result, error: `${job.app.name} ha i dati corretti, ma non ha rinominato i file: il motivo è nei suoi log.` };
    }
    return { ok: true, ...result };
  }

  return { test, findIds, parse, preview, run };
}

module.exports = { createArr, parseEpisodes };
