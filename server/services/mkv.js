'use strict';

// Tag MKV su file singoli e stagioni: lettura con mkvmerge, scrittura con mkvpropedit.
const crypto = require('crypto');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { AppError } = require('../errors');
const { runTool } = require('./process');
const { collectVideoFiles } = require('./media');

const TRACK_LETTER = { video: 'v', audio: 'a', subtitles: 's' };
const MAX_FILES = 500;

const isMkv = (filePath) => path.extname(filePath).toLowerCase() === '.mkv';
const collator = new Intl.Collator('it', { numeric: true, sensitivity: 'base' });

function escapeXml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function buildTagsXml(tags) {
  const simples = Object.entries(tags)
    .filter(([, value]) => value)
    .map(([name, value]) => `    <Simple><Name>${name}</Name><String>${escapeXml(value)}</String></Simple>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE Tags SYSTEM "matroska-tags.dtd">
<Tags>
  <Tag>
    <Targets/>
${simples.join('\n')}
  </Tag>
</Tags>
`;
}

// mkvpropedit scrive gli errori su stdout. Codice 1 = riuscito con avvisi.
function toolError({ code, stdout, stderr }) {
  if (code === 0 || code === 1) {
    return '';
  }
  const lines = `${stderr}\n${stdout}`.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.find((line) => /^(error|errore)/i.test(line)) || lines.at(-1) || `codice di uscita ${code}`;
}

function toolWarnings({ code, stdout }) {
  return code === 1 ? stdout.split('\n').filter((line) => /^(warning|avviso)/i.test(line)).join(' ') : '';
}

function checkText(value, label, maxLength = 500) {
  if (value === undefined || value === null) {
    return '';
  }
  if (typeof value !== 'string' || value.length > maxLength || /[\u0000-\u001f]/.test(value)) {
    throw new AppError(400, `${label} non valido.`);
  }
  return value.trim();
}

function parseTracks(tracks) {
  if (!Array.isArray(tracks) || tracks.length > 500) {
    throw new AppError(400, 'Tracce non valide.');
  }
  return tracks.map((track) => {
    if (!Number.isInteger(track?.number) || track.number < 1) {
      throw new AppError(400, 'Numero di traccia non valido.');
    }
    const edit = { number: track.number };
    if (track.language !== undefined) {
      edit.language = checkText(track.language, 'Lingua');
      if (!/^[a-z]{2,3}(-[a-z0-9]{1,8})*$/i.test(edit.language)) {
        throw new AppError(400, `Lingua non valida per la traccia ${track.number}: usa un codice come "ita" o "eng".`);
      }
    }
    if (track.name !== undefined) {
      edit.name = checkText(track.name, 'Titolo della traccia');
    }
    for (const flag of ['default', 'forced']) {
      if (track[flag] !== undefined) {
        if (typeof track[flag] !== 'boolean') {
          throw new AppError(400, `Valore non valido per la traccia ${track.number}.`);
        }
        edit[flag] = track[flag];
      }
    }
    if (track.source) {
      edit.source = checkText(track.source, 'Source');
    }
    return edit;
  });
}

function createMkv({ guard, tools, onProgress = () => {}, run = runTool }) {
  let job = null;

  async function readFile(filePath) {
    const [stats, result] = await Promise.all([fs.stat(filePath), run(tools.mkvmerge, ['-J', filePath])]);
    const base = { path: filePath, name: path.basename(filePath), hardlinks: stats.nlink };
    let data;
    try {
      data = JSON.parse(result.stdout);
    } catch {
      return { ...base, error: toolError(result) || 'Risposta di mkvmerge non leggibile.' };
    }
    if (toolError(result) || !data.container?.recognized) {
      return { ...base, error: data.errors?.[0] || 'Non è un file Matroska valido.' };
    }
    const counters = {};
    const tracks = (data.tracks || []).map((track, index) => {
      const letter = TRACK_LETTER[track.type];
      counters[letter] = (counters[letter] || 0) + 1;
      return {
        number: index + 1,
        selector: letter ? `track:${letter}${counters[letter]}` : null,
        type: track.type,
        codec: track.codec || '',
        language: track.properties?.language || '',
        name: track.properties?.track_name || '',
        default: Boolean(track.properties?.default_track),
        forced: Boolean(track.properties?.forced_track),
        hearingImpaired: Boolean(track.properties?.flag_hearing_impaired),
        commentary: Boolean(track.properties?.flag_commentary),
        channels: track.properties?.audio_channels || 0,
        // Battute di un sottotitolo: distingue i forced da quelli completi.
        entries: Number(track.properties?.tag_number_of_frames) || track.properties?.num_index_entries || 0
      };
    });
    return {
      ...base,
      title: data.container.properties?.title || '',
      tracks,
      // Due file sono modificabili in blocco se le tracce corrispondono una a una.
      layout: tracks.map((track) => `${track.type}/${track.codec}/${track.language}`).join('|')
    };
  }

  async function inspect(input) {
    const targetPath = await guard.resolveExisting(input);
    const stats = await fs.stat(targetPath);
    const files = stats.isDirectory()
      ? (await collectVideoFiles(targetPath)).filter(isMkv).sort(collator.compare)
      : [targetPath].filter(isMkv);
    if (!files.length) {
      throw new AppError(400, 'Nessun file .mkv nella sorgente selezionata.');
    }
    if (files.length > MAX_FILES) {
      throw new AppError(400, `Troppi file (${files.length}): seleziona una singola stagione.`);
    }
    const result = [];
    for (const filePath of files) {
      result.push(await readFile(filePath));
    }
    return { ok: true, files: result };
  }

  async function clearFile(filePath) {
    return run(tools.mkvpropedit, [filePath, '--tags', 'all:', '--edit', 'info', '--delete', 'title']);
  }

  // Tutto in una sola esecuzione: il file non resta con metà delle modifiche.
  async function applyFile(filePath, { title, tags, tracks }) {
    const info = await readFile(filePath);
    if (info.error) {
      throw new Error(info.error);
    }
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shri-tags-'));
    try {
      const args = [filePath];
      if (title) {
        args.push('--edit', 'info', '--set', `title=${title}`);
      }
      const sources = [];
      for (const edit of tracks) {
        const track = info.tracks[edit.number - 1];
        if (!track) {
          throw new Error(`La traccia ${edit.number} non esiste.`);
        }
        const changes = [];
        if (edit.language !== undefined) {
          changes.push('--set', `language=${edit.language}`);
        }
        if (edit.name) {
          changes.push('--set', `name=${edit.name}`);
        } else if (edit.name === '') {
          changes.push('--delete', 'name');
        }
        for (const flag of ['default', 'forced']) {
          if (edit[flag] !== undefined) {
            changes.push('--set', `flag-${flag}=${edit[flag] ? 1 : 0}`);
          }
        }
        if (changes.length && track.selector) {
          args.push('--edit', track.selector, ...changes);
        }
        if (edit.source) {
          const sourceXml = path.join(tmpDir, `track-${edit.number}.xml`);
          await fs.writeFile(sourceXml, buildTagsXml({ Source: edit.source }));
          sources.push('--tags', `track:${edit.number}:${sourceXml}`);
        }
      }
      // "all" sostituisce tutti i tag, quindi va prima di quelli per traccia.
      if (Object.values(tags).some(Boolean)) {
        const globalXml = path.join(tmpDir, 'global.xml');
        await fs.writeFile(globalXml, buildTagsXml(tags));
        args.push('--tags', `all:${globalXml}`);
      }
      args.push(...sources);
      if (args.length === 1) {
        return { code: 0, stdout: '', stderr: '' };
      }
      return await run(tools.mkvpropedit, args);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }

  // Verifica la richiesta per intero prima di toccare il primo file.
  async function parseJob(payload) {
    const action = payload?.action;
    if (action !== 'apply' && action !== 'clear') {
      throw new AppError(400, 'Azione non valida.');
    }
    if (!Array.isArray(payload.files) || !payload.files.length || payload.files.length > MAX_FILES) {
      throw new AppError(400, 'Seleziona almeno un file.');
    }
    const files = [];
    for (const item of payload.files) {
      const filePath = await guard.resolveExisting(item?.path);
      if (!isMkv(filePath) || !(await fs.stat(filePath)).isFile()) {
        throw new AppError(400, `Non è un file .mkv: ${path.basename(filePath)}`);
      }
      if (files.some((file) => file.path === filePath)) {
        throw new AppError(400, `File ripetuto: ${path.basename(filePath)}`);
      }
      files.push({
        path: filePath,
        title: checkText(item.title, 'Titolo MKV'),
        tracks: parseTracks(item.tracks || [])
      });
    }
    const tags = {
      IMDB: checkText(payload.tags?.imdb, 'IMDb ID'),
      TMDB: checkText(payload.tags?.tmdb, 'TMDB'),
      TVDB: checkText(payload.tags?.tvdb, 'TVDB ID'),
      Encoder: checkText(payload.tags?.encoder, 'Encoder')
    };
    return { id: crypto.randomUUID(), action, files, tags };
  }

  const snapshot = () => (job ? { ...job, results: [...job.results] } : null);
  const publish = () => onProgress(snapshot());

  async function runJob({ id, action, files, tags }) {
    job = { id, action, total: files.length, current: '', running: true, cancelled: false, results: [] };
    try {
      for (const file of files) {
        if (job.cancelled) {
          break;
        }
        const name = path.basename(file.path);
        job.current = name;
        publish();
        let outcome;
        try {
          // Ricontrolla: durante un lavoro lungo il percorso può essere cambiato.
          if ((await guard.resolveExisting(file.path)) !== file.path) {
            throw new Error('Il file è stato sostituito.');
          }
          const result = await (action === 'clear'
            ? clearFile(file.path)
            : applyFile(file.path, { title: file.title, tags, tracks: file.tracks }));
          const error = toolError(result);
          outcome = { path: file.path, name, ok: !error, error, warning: toolWarnings(result) };
        } catch (error) {
          outcome = { path: file.path, name, ok: false, error: String(error?.message || error), warning: '' };
        }
        job.results.push(outcome);
      }
    } finally {
      job.current = '';
      job.running = false;
      publish();
    }
    return snapshot();
  }

  // Si ferma dopo il file in corso: interrompere una scrittura lo danneggerebbe.
  function cancel() {
    if (!job?.running) {
      return { ok: false, error: 'Nessuna operazione in corso.' };
    }
    job.cancelled = true;
    return { ok: true };
  }

  return { inspect, parseJob, runJob, cancel, snapshot };
}

module.exports = { createMkv, buildTagsXml };
