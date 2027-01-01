'use strict';

// Upload confermati ma rimandati a un orario, in scheduled-uploads.json: partono dal
// server anche a browser chiuso. Un upload interrotto non riparte mai da solo.
const crypto = require('crypto');
const path = require('path');
const { AppError } = require('../errors');
const { readJson, writeJson } = require('../json-file');

const SITE = 'https://shareisland.org';
const CHECK_MS = 15000;
const MAX_AHEAD_MS = 60 * 24 * 60 * 60 * 1000;
const MAX_LATE_MS = 60 * 60 * 1000;
const SEARCH_ATTEMPTS = 3;
const MAX_JOBS = 100;

const WAITING = 'waiting';
const RUNNING = 'running';
const STOPPED = 'stopped';
const UNCERTAIN = 'uncertain';

const keyOf = ({ link, name }) => link || name;
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function createSchedule({ dataDir, tracker, torrentClients, uploadHistory, notify, onChange = () => {}, log = console, now = Date.now, retryMs = 20000 }) {
  const filePath = path.join(dataDir, 'scheduled-uploads.json');
  let jobs = [];
  let current = Promise.resolve();
  let busy = false;

  function save() {
    writeJson(filePath, jobs);
    onChange();
  }

  const update = (job, values) => {
    Object.assign(job, values);
    save();
  };

  function load() {
    jobs = readJson(filePath) || [];
    const interrupted = jobs.filter(({ status }) => status === RUNNING);
    for (const job of interrupted) {
      job.status = UNCERTAIN;
      job.message = 'Il server si è riavviato durante l’upload: controlla sul sito se il torrent c’è prima di riprovare.';
      warn(job);
    }
    if (interrupted.length) {
      writeJson(filePath, jobs);
    }
  }

  const warn = (job) => notify({ failed: true, title: 'Upload programmato non partito', text: `${job.title}\n${job.message}` });

  function stop(job, message) {
    update(job, { status: STOPPED, message });
    warn(job);
  }

  // Stesse regole del controllo nella pagina, così un altro episodio non conta.
  async function findDuplicates({ search, ids, meta }) {
    const { findDuplicates: pick } = await import('../../app/renderer/dupe-check.js');
    const result = await tracker.searchDuplicates(search);
    if (!result.ok) {
      throw new Error(result.error);
    }
    return pick(result.data?.data || [], { baseUrl: SITE, ids, meta });
  }

  async function findNewDuplicates(job) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const known = new Set(job.known);
        return (await findDuplicates(job.duplicates)).filter((item) => !known.has(keyOf(item)));
      } catch (error) {
        if (attempt === SEARCH_ATTEMPTS) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, retryMs));
      }
    }
  }

  function toHistory(job, result) {
    const page = result.torrentId ? `${SITE}/torrents/${result.torrentId}` : '';
    return {
      ...job.entry,
      status: result.ok ? 'success' : 'error',
      statusText: result.ok
        ? result.message || 'Upload completato.'
        : [result.error || 'Errore upload.', result.details].filter(Boolean).join('\n').slice(0, 2000),
      torrentPageUrl: page,
      downloadUrl: result.torrentId ? `${SITE}/torrents/download/${result.torrentId}` : '',
      size: result.size || 0
    };
  }

  async function sendToClient(job, torrentId) {
    const { savePath, category, tag, outputDir, fileName } = job.client;
    const saved = await tracker.downloadTorrent({ downloadUrl: `${SITE}/torrents/download/${torrentId}`, outputDir, fileName });
    const sent = saved.ok ? await torrentClients.add({ torrentPath: saved.outputPath, savePath, category, tag }) : saved;
    if (!sent.ok) {
      throw new Error(sent.error);
    }
  }

  async function run(job, { skipDuplicates = false } = {}) {
    update(job, { status: RUNNING, message: '' });
    let result;
    try {
      if (!skipDuplicates && job.duplicates) {
        const found = await findNewDuplicates(job).catch((error) => {
          throw new AppError(502, `Controllo dei duplicati non riuscito: ${error.message}`);
        });
        if (found.length) {
          throw new AppError(409, `Nel frattempo è comparso un possibile duplicato: ${found[0].name}`);
        }
      }
      const parsed = await tracker.parseUpload(job.upload);
      result = await tracker.upload(parsed);
    } catch (error) {
      stop(job, `${error.message} Non è stato caricato nulla.`);
      return;
    }
    uploadHistory.add(toHistory(job, result));
    jobs = jobs.filter((item) => item !== job);
    save();
    if (result.ok && job.client) {
      try {
        await sendToClient(job, result.torrentId);
      } catch (error) {
        notify({ failed: true, title: 'Torrent non inviato al client', text: `${job.title}\nL’upload è riuscito, l’invio no: ${error.message}` });
      }
    }
  }

  // Uno alla volta, in ordine di orario.
  function tick() {
    if (busy) {
      return current;
    }
    const due = jobs.filter(({ status, at }) => status === WAITING && at <= now()).sort((a, b) => a.at - b.at);
    if (!due.length) {
      return current;
    }
    busy = true;
    current = (async () => {
      for (const job of due) {
        if (!jobs.includes(job) || job.status !== WAITING) {
          continue;
        }
        if (now() - job.at > MAX_LATE_MS) {
          stop(job, 'All’orario scelto il server era spento. Non è stato caricato nulla.');
        } else {
          await run(job);
        }
      }
    })()
      .catch((error) => log.error('[upload programmati]', error))
      .finally(() => {
        busy = false;
      });
    return current;
  }

  async function add({ at, upload, entry, client, duplicates }) {
    const time = Number(at);
    if (!Number.isFinite(time) || time <= now() || time > now() + MAX_AHEAD_MS) {
      throw new AppError(400, 'Scegli un orario futuro, al massimo fra 60 giorni.');
    }
    if (!isObject(upload) || !isObject(entry) || (client && !isObject(client)) || (duplicates && !isObject(duplicates))) {
      throw new AppError(400, 'Dati di upload non validi.');
    }
    if (jobs.length >= MAX_JOBS) {
      throw new AppError(409, 'Ci sono troppi upload programmati.');
    }
    if (jobs.some((job) => job.upload.torrentPath === upload.torrentPath && [WAITING, RUNNING].includes(job.status))) {
      throw new AppError(409, 'Questo upload è già programmato: annullalo dallo Storico per cambiare orario.');
    }
    // Stessi controlli dell'upload vero, adesso che si può ancora rimediare.
    tracker.release(await tracker.parseUpload(upload));
    const known = duplicates
      ? (await findDuplicates(duplicates).catch((error) => {
          throw new AppError(502, `Controllo dei duplicati non riuscito: ${error.message}`);
        })).map(keyOf)
      : [];
    const job = {
      id: crypto.randomUUID(),
      at: time,
      title: String(upload.data.name),
      sourceName: String(entry.sourceName || ''),
      status: WAITING,
      message: '',
      upload,
      entry,
      client: client || null,
      duplicates: duplicates || null,
      known
    };
    jobs.push(job);
    save();
    return { ok: true, id: job.id };
  }

  function find(id) {
    const job = jobs.find((item) => item.id === id);
    if (!job) {
      throw new AppError(404, 'Upload programmato non trovato: potrebbe essere già partito.');
    }
    if (job.status === RUNNING) {
      throw new AppError(409, 'L’upload è già in corso.');
    }
    return job;
  }

  function cancel({ id }) {
    const job = find(id);
    jobs = jobs.filter((item) => item !== job);
    save();
    return { ok: true };
  }

  // Scelta esplicita: i duplicati li ha già visti chi preme il pulsante.
  function runNow({ id }) {
    const job = find(id);
    if (busy) {
      throw new AppError(409, 'Un altro upload programmato è in corso: riprova fra poco.');
    }
    busy = true;
    current = run(job, { skipDuplicates: true })
      .catch((error) => log.error('[upload programmati]', error))
      .finally(() => {
        busy = false;
      });
    return { ok: true };
  }

  const list = () => ({
    ok: true,
    jobs: jobs
      .map(({ id, at, title, sourceName, status, message, client }) => ({ id, at, title, sourceName, status, message, toClient: Boolean(client) }))
      .sort((a, b) => a.at - b.at)
  });

  load();
  const timer = setInterval(tick, CHECK_MS);
  timer.unref();

  return {
    add, cancel, runNow, list, tick,
    close: () => {
      clearInterval(timer);
      busy = true;
      return current;
    }
  };
}

module.exports = { createSchedule };
