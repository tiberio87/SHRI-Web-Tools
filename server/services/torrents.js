'use strict';

// Creazione del .torrent. Accanto al file si salva l'elenco dei contenuti: se i
// file cambiano dopo (rinomina, tag) il .torrent non vale più e va rigenerato.
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { Worker } = require('worker_threads');
const { AppError } = require('../errors');
const { runTool } = require('./process');

const ANNOUNCE_BASE = 'https://shareisland.org/announce/';
const BASE_NAME = 'BASE.torrent';
const CONTENT_NAME = 'BASE.json';
const MIN_PIECE_LENGTH = 16 * 1024;
const MAX_PIECE_LENGTH = 16 * 1024 * 1024;
const PIECE_SIZES_MIB = [1, 2, 4, 8, 16, 32, 64, 128];
const MAX_PIECES = 100000;
const MAX_TORRENT_SIZE = 2 * 1024 * 1024;
const CANCELLED = 'Operazione annullata.';

// Pezzi abbastanza grandi da tenere il .torrent sotto i 2 MB accettati dal tracker.
function calculatePieceLength(totalBytes, limit = MAX_PIECE_LENGTH) {
  let piece = MIN_PIECE_LENGTH;
  while (piece < limit && totalBytes / piece > MAX_PIECES) {
    piece *= 2;
  }
  return piece;
}

// Righe di mkbrr utili all'utente, con la percentuale quando c'è.
function parseMkbrrLine(raw) {
  let line = raw.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\s+/g, ' ').trim();
  if (line.includes('Hashing pieces')) {
    line = `Hashing pieces${line.split('Hashing pieces').at(-1)}`
      .replace(/\[[= >]+\]|\[\d+s:\d+s\]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const percent = line.match(/(\d{1,3})%/)?.[1];
    return percent ? { progress: Math.min(99, Number(percent)) / 100, stage: 'hashing', logLine: line } : { logLine: line };
  }
  return /^(Concurrency:|Files being hashed:|Wrote |[└├]─)/.test(line) ? { logLine: line } : null;
}

function createTorrents({ guard, jobs, tools, getPasskey, onProgress = () => {}, run = runTool }) {
  const running = new Map();

  // [percorso relativo, dimensione, data di modifica] di ogni file.
  async function listContent(target) {
    const files = [];
    async function visit(input, relative) {
      // Un collegamento che esce dalle cartelle configurate finirebbe in seed.
      const real = await guard.resolveExisting(input);
      const stat = await fs.stat(real);
      if (!stat.isDirectory()) {
        files.push([relative, stat.size, stat.mtimeMs]);
        return;
      }
      for (const name of (await fs.readdir(real)).sort()) {
        await visit(path.join(real, name), relative ? `${relative}/${name}` : name);
      }
    }
    await visit(target, '');
    return { target, files };
  }

  async function parse({ targetPath, outputDir, requestId, mkbrrWorkers, maxPieceMiB }) {
    const target = await guard.resolveExisting(targetPath);
    if (guard.isRoot(target)) {
      throw new AppError(400, 'Scegli un file o una cartella dentro quelle configurate.');
    }
    const passkey = getPasskey();
    if (!passkey) {
      throw new AppError(400, 'Imposta il PID nelle Impostazioni.');
    }
    if (!/^[A-Za-z0-9_-]+$/.test(passkey)) {
      throw new AppError(400, 'Il PID salvato non è valido.');
    }
    const id = String(requestId || '');
    if (!id || running.has(id)) {
      throw new AppError(400, 'Richiesta non valida.');
    }
    const workers = Math.max(0, Math.min(64, Math.round(Number(mkbrrWorkers) || 0)));
    const maxPiece = Number(maxPieceMiB) || 0;
    if (maxPiece && !PIECE_SIZES_MIB.includes(maxPiece)) {
      throw new AppError(400, 'Dimensione dei pezzi non valida.');
    }
    return { target, dir: await jobs.resolveDir(outputDir, { create: true }), passkey, id, workers, maxPiece: maxPiece * 1024 * 1024 };
  }

  async function runMkbrr({ target, passkey, workers, maxPiece }, outputPath, signal, send) {
    let tail = '';
    const args = ['create', target, '-t', `${ANNOUNCE_BASE}${passkey}`, '-o', outputPath];
    if (workers) {
      args.push('--workers', String(workers));
    }
    if (maxPiece) {
      args.push('--max-piece-length', String(Math.log2(maxPiece)));
    }
    const result = await run(tools.mkbrr, args, {
      signal,
      onOutput(chunk) {
        const lines = (tail + chunk).split(/[\r\n]+/);
        tail = lines.pop();
        lines.map(parseMkbrrLine).filter(Boolean).forEach(send);
      }
    });
    if (result.code !== 0) {
      throw new Error(result.stderr.trim() || result.stdout.trim().slice(-300) || `codice ${result.code}`);
    }
  }

  function runWorker({ target, passkey, maxPiece }, totalBytes, outputPath, signal, send) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'torrent-worker.js'), {
        workerData: {
          targetPath: target,
          outputPath,
          options: {
            announce: [`${ANNOUNCE_BASE}${passkey}`],
            private: true,
            name: path.basename(target),
            createdBy: 'SHRI-Tools',
            pieceLength: calculatePieceLength(totalBytes, maxPiece || undefined)
          }
        }
      });
      const abort = () => {
        worker.terminate();
        reject(new Error(CANCELLED));
      };
      signal.addEventListener('abort', abort);
      worker.on('message', (message) => {
        if (message.done) {
          resolve();
        } else {
          send({ progress: Math.min(0.99, message.progress), stage: 'hashing' });
        }
      });
      worker.on('error', reject);
      worker.on('exit', () => {
        signal.removeEventListener('abort', abort);
        reject(new Error('Creazione interrotta.'));
      });
    });
  }

  async function create(job) {
    const controller = new AbortController();
    const { signal } = controller;
    running.set(job.id, controller);
    const send = (data) => onProgress({ requestId: job.id, ...data });
    const temporary = path.join(job.dir, `.${crypto.randomUUID()}.torrent`);
    const outputPath = path.join(job.dir, BASE_NAME);
    try {
      const before = await listContent(job.target);
      const totalBytes = before.files.reduce((sum, [, size]) => sum + size, 0);
      if (!totalBytes) {
        throw new Error('Non ci sono file da condividere.');
      }
      let generator = tools.mkbrr ? 'mkbrr' : 'node';
      send({ progress: 0, stage: 'hashing', generator });
      if (tools.mkbrr) {
        try {
          await runMkbrr(job, temporary, signal, send);
        } catch (error) {
          signal.throwIfAborted();
          generator = 'node';
          send({ progress: 0, stage: 'hashing', generator, logLine: `mkbrr non riuscito, uso Node: ${error.message.replaceAll(job.passkey, '***')}` });
          await fs.rm(temporary, { force: true });
        }
      }
      if (generator === 'node') {
        await runWorker(job, totalBytes, temporary, signal, send);
      }
      signal.throwIfAborted();

      send({ progress: 0.99, stage: 'writing' });
      if (JSON.stringify(await listContent(job.target)) !== JSON.stringify(before)) {
        throw new Error('I file sono cambiati durante la creazione del .torrent. Riprova.');
      }
      const { size } = await fs.stat(temporary);
      // Prima si toglie il vecchio elenco: un'interruzione lascia un .torrent da rifare, mai uno sbagliato.
      await fs.rm(path.join(job.dir, CONTENT_NAME), { force: true });
      await fs.rename(temporary, outputPath);
      await fs.writeFile(path.join(job.dir, CONTENT_NAME), JSON.stringify(before));
      send({ progress: 1, stage: 'done' });
      return {
        ok: true,
        outputPath,
        generator,
        size: totalBytes,
        warning: size > MAX_TORRENT_SIZE ? 'Il file .torrent supera 2 MB: il tracker potrebbe rifiutarlo.' : ''
      };
    } catch (error) {
      return { ok: false, error: signal.aborted ? CANCELLED : error.message.replaceAll(job.passkey, '***') };
    } finally {
      running.delete(job.id);
      await fs.rm(temporary, { force: true });
    }
  }

  async function isCurrent(torrentPath, targetPath) {
    const target = await guard.resolveExisting(targetPath);
    const saved = await fs.readFile(path.join(path.dirname(torrentPath), CONTENT_NAME), 'utf8').catch(() => '');
    return saved === JSON.stringify(await listContent(target));
  }

  // .torrent già creato per questa sorgente, se è ancora valido.
  async function find({ dir, targetPath }) {
    const torrentPath = path.join(await jobs.resolveDir(dir), BASE_NAME);
    const exists = await fs.stat(torrentPath).catch(() => null);
    return { ok: true, torrentPath: exists && (await isCurrent(torrentPath, targetPath)) ? torrentPath : '' };
  }

  // Controllo obbligatorio prima dell'upload.
  async function resolveForUpload({ torrentPath, targetPath }) {
    const real = await jobs.resolveTorrent(torrentPath);
    if (path.basename(real) !== BASE_NAME || !(await fs.stat(real).catch(() => null))) {
      throw new AppError(400, 'Genera prima il .torrent.');
    }
    if (!(await isCurrent(real, targetPath))) {
      throw new AppError(409, 'I file sono cambiati dopo la creazione del .torrent: generalo di nuovo.');
    }
    return real;
  }

  // Byte dei contenuti di un .torrent creato qui.
  async function contentSize(torrentPath) {
    const saved = await fs.readFile(path.join(path.dirname(torrentPath), CONTENT_NAME), 'utf8').catch(() => '{}');
    return (JSON.parse(saved).files || []).reduce((sum, [, size]) => sum + size, 0);
  }

  function cancel({ requestId }) {
    const controller = running.get(requestId);
    controller?.abort();
    return controller ? { ok: true } : { ok: false, error: 'Nessuna creazione in corso.' };
  }

  return { parse, create, find, resolveForUpload, contentSize, cancel, cancelAll: () => running.forEach((controller) => controller.abort()) };
}

module.exports = { ANNOUNCE_BASE, calculatePieceLength, createTorrents, parseMkbrrLine };
