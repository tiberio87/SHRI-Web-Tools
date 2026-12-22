'use strict';

// Scansione dei Blu-ray con BDInfo: elenco delle playlist e report completo.
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { AppError } = require('../errors');
const { runTool } = require('./process');

const PLAYLIST_FULL = /^\s*\d+\s+\d+\s+(\d{5}\.MPLS)\s+(\d{2}:\d{2}:\d{2})\s+([\d.,]+)\s+/i;
const PLAYLIST_SHORT = /^\s*\d+\s*:\s*(\d{5}\.MPLS)\s+(\d{2}:\d{2}:\d{2})\b/i;
const CANCELLED = 'Operazione annullata.';

function parsePlaylists(output) {
  return output.split(/\r?\n/).flatMap((line) => {
    const match = PLAYLIST_FULL.exec(line) || PLAYLIST_SHORT.exec(line);
    if (!match) {
      return [];
    }
    const [hours, minutes, seconds] = match[2].split(':').map(Number);
    return {
      playlist: match[1],
      duration: match[2],
      durationSeconds: hours * 3600 + minutes * 60 + seconds,
      estimated: Number((match[3] || '').replace(/[.,]/g, '')) || 0
    };
  });
}

// Il film è di solito la playlist più grande o, senza dimensioni, la più lunga.
function pickMainPlaylist(playlists) {
  const field = playlists.some((item) => item.estimated > 0) ? 'estimated' : 'durationSeconds';
  return [...playlists].sort((a, b) => b[field] - a[field])[0]?.playlist || '';
}

// Traduce l'output di BDInfo in avanzamento.
function createProgressParser(send) {
  const total = new Set();
  const processed = new Set();
  let collecting = false;
  let tail = '';

  function report(data) {
    const counts = { totalM2ts: total.size, processedM2ts: processed.size };
    send({ stage: 'scan', ...(total.size ? { progress: Math.min(1, processed.size / total.size) } : {}), ...counts, ...data });
  }

  function handleLine(line) {
    const streams = (line.match(/\b\d{5}\.M2TS\b/gi) || []).map((name) => name.toUpperCase());
    const percent = line.match(/Scanning\s+(\d+)%/i)?.[1];
    if (/please wait while we scan the disc/i.test(line)) {
      collecting = false;
      report({ text: 'Scansione BDInfo in corso...' });
    } else if (/preparing to analyze/i.test(line)) {
      collecting = true;
      report({ text: 'Analisi playlist BDInfo...' });
    } else if (/^\s*file\s+elapsed\s+remaining/i.test(line)) {
      collecting = false;
    } else if (/please wait while we generate the report/i.test(line)) {
      collecting = false;
      report({ stage: 'report', text: 'Generazione report BDInfo...' });
    } else if (percent) {
      collecting = false;
      streams.forEach((name) => processed.add(name));
      report({ progress: Math.min(1, Number(percent) / 100), text: `Scansione ${percent}%` });
    } else if (streams.length) {
      streams.forEach((name) => (collecting ? total : processed).add(name));
      report({ text: collecting ? 'Analisi playlist BDInfo...' : `Elaborazione: ${streams[0]}` });
    } else if (/scan completed successfully/i.test(line)) {
      report({ stage: 'report', progress: 1, text: 'Scansione completata' });
    }
  }

  return (chunk) => {
    const parts = (tail + chunk).split(/[\r\n]+/);
    tail = parts.pop();
    parts.forEach(handleLine);
  };
}

async function readLatestReport(dir) {
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && /\.(txt|log)$/i.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
  const dated = await Promise.all(files.map(async (file) => ({ file, time: (await fs.stat(file)).mtimeMs })));
  const latest = dated.sort((a, b) => b.time - a.time)[0];
  return latest ? fs.readFile(latest.file, 'utf8') : '';
}

function createBdInfo({ guard, tools, onProgress = () => {}, run = runTool }) {
  const running = new Map();

  async function parse(payload) {
    if (!tools.bdinfo) {
      throw new AppError(501, 'BDInfo non è installato sul server.');
    }
    const disc = await guard.resolveExisting(payload.path);
    const structure = path.basename(disc).toUpperCase() === 'BDMV' ? disc : path.join(disc, 'BDMV');
    await guard.resolveExisting(structure).catch(() => {
      throw new AppError(400, 'La cartella non contiene un Blu-ray (BDMV).');
    });
    const playlist = String(payload.playlist || '');
    if (playlist && !/^\d{5}\.MPLS$/i.test(playlist)) {
      throw new AppError(400, 'Playlist non valida.');
    }
    const requestId = String(payload.requestId || '');
    if (!requestId || running.has(requestId)) {
      throw new AppError(400, 'Richiesta BDInfo non valida.');
    }
    const controller = new AbortController();
    running.set(requestId, controller);
    return { disc, playlist, requestId, targetPath: payload.path, listOnly: payload.listOnly === true, signal: controller.signal };
  }

  async function scan({ disc, playlist, requestId, targetPath, listOnly, signal }) {
    const send = (data) => onProgress({ requestId, targetPath, ...data });
    const reportDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bdinfo-'));
    const options = { cwd: reportDir, signal };
    const fail = (error) => {
      send(signal.aborted ? { stage: 'cancelled', text: 'Operazione annullata', progress: 0 } : { stage: 'error', text: 'Errore BDInfo' });
      return { ok: false, text: '', error };
    };
    try {
      send({ stage: 'start', text: 'Avvio BDInfo...' });
      const list = await run(tools.bdinfo, ['-l', disc], options);
      const playlists = parsePlaylists(list.stdout);
      if (listOnly) {
        if (list.code !== 0) {
          return fail(list.stderr.trim() || list.stdout.trim() || `BDInfo: codice ${list.code}`);
        }
        send({ stage: 'list', text: 'Playlist BDInfo caricate.' });
        return { ok: true, text: list.stdout, error: '', playlists };
      }

      const chosen = playlist || pickMainPlaylist(playlists);
      const args = chosen ? ['-m', chosen, disc, reportDir] : ['-w', disc, reportDir];
      const result = await run(tools.bdinfo, args, { ...options, onOutput: createProgressParser(send) });
      if (result.code !== 0) {
        return fail(result.stderr.trim() || result.stdout.trim().slice(-500) || `BDInfo: codice ${result.code}`);
      }
      const text = await readLatestReport(reportDir);
      if (!text) {
        return fail('BDInfo non ha generato alcun report.');
      }
      send({ stage: 'done', progress: 1, text: 'Completato' });
      return { ok: true, text, error: '', playlist: chosen, playlists };
    } catch (error) {
      return fail(signal.aborted ? CANCELLED : error.message);
    } finally {
      running.delete(requestId);
      await fs.rm(reportDir, { recursive: true, force: true });
    }
  }

  function cancel({ requestId }) {
    const controller = running.get(requestId);
    if (!controller) {
      return { ok: false, error: 'Nessuna scansione BDInfo in corso.' };
    }
    controller.abort();
    return { ok: true };
  }

  return { parse, scan, cancel, cancelAll: () => running.forEach((controller) => controller.abort()) };
}

module.exports = { createBdInfo, parsePlaylists, pickMainPlaylist };
