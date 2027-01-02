'use strict';

// Analisi dei file video: MediaInfo e scelta del video principale.
const path = require('path');
const fs = require('fs/promises');
const fsSync = require('fs');
const { mediaInfoFactory } = require('mediainfo.js');

const VIDEO_EXTS = new Set([
  '.mkv',
  '.mp4',
  '.ts',
  '.m2ts',
  '.vob',
  '.avi',
  '.mov',
  '.iso'
]);

let mediaInfoInstance = null;
let mediaInfoTextInstance = null;
// Letture grandi: sui dischi di rete conta quante sono, non quanto pesano.
const CHUNK_SIZE = 1024 * 1024;

let analyzeMediaChain = Promise.resolve();

// ===== MediaInfo helpers =====
async function getMediaInfo() {
  if (!mediaInfoInstance) {
    mediaInfoInstance = await mediaInfoFactory({ format: 'object', chunkSize: CHUNK_SIZE });
  }
  return mediaInfoInstance;
}

async function getMediaInfoText() {
  if (!mediaInfoTextInstance) {
    mediaInfoTextInstance = await mediaInfoFactory({ format: 'text', chunkSize: CHUNK_SIZE });
  }
  return mediaInfoTextInstance;
}

// MediaInfo usa istanze WASM non rientranti: serializza le chiamate per evitare
// blocchi quando arrivano richieste concorrenti.
function analyzeWith(getInstance, filePath) {
  const run = analyzeMediaChain.then(async () => {
    const handle = await fs.open(filePath, 'r');
    try {
      const { size } = await handle.stat();
      const mediaInfo = await getInstance();
      return await mediaInfo.analyzeData(
        () => size,
        async (chunkSize, offset) => {
          const buffer = Buffer.alloc(chunkSize);
          const { bytesRead } = await handle.read(buffer, 0, chunkSize, offset);
          return buffer.subarray(0, bytesRead);
        }
      );
    } finally {
      await handle.close();
    }
  });
  analyzeMediaChain = run.then(() => {}, () => {});
  return run;
}

const analyzeMedia = (filePath) => analyzeWith(getMediaInfo, filePath);

// Alcuni IFO dichiarano tutte le tracce possibili (8 audio e 32 sottotitoli): quelle
// che nessun titolo riproduce sono senza ID, e sul disco non ci sono.
function dropUnusedDvdTracks(mediaInfo, mainVideo) {
  const tracks = mediaInfo?.media?.track;
  if (!/\.IFO$/i.test(mainVideo) || !Array.isArray(tracks)) {
    return;
  }
  const hasId = (track) => ['string', 'number'].includes(typeof track.ID) && track.ID !== '';
  for (const type of ['Audio', 'Text']) {
    // Se nessuna ha l'ID, l'ID non dice nulla: restano tutte.
    if (tracks.some((track) => track['@type'] === type && hasId(track))) {
      mediaInfo.media.track = mediaInfo.media.track.filter((track) => track['@type'] !== type || hasId(track));
    }
  }
}

// L'IFO dei DVD non dice se il video è interlacciato (576i o 576p) né i bitrate:
// li dice il primo VOB dello stesso titolo.
async function addDvdDetails(mediaInfo, mainVideo, videoFiles) {
  const vobName = /_0\.IFO$/i.test(mainVideo) && path.basename(mainVideo).replace(/_0\.IFO$/i, '_1.VOB').toUpperCase();
  const vob = vobName && videoFiles.find((file) => path.basename(file).toUpperCase() === vobName);
  if (!vob || !mediaInfo?.media?.track) {
    return;
  }
  try {
    const vobTracks = (await analyzeMedia(vob)).media.track;
    const pairs = (type) => {
      const own = mediaInfo.media.track.filter((track) => track['@type'] === type);
      const other = vobTracks.filter((track) => track['@type'] === type);
      return own.length === other.length ? own.map((track, index) => [track, other[index]]) : [];
    };
    for (const [track, source] of pairs('General')) {
      track.OverallBitRate = source.OverallBitRate ?? track.OverallBitRate;
    }
    for (const [track, source] of [...pairs('Video'), ...pairs('Audio')]) {
      for (const key of ['ScanType', 'BitDepth', 'BitRate']) {
        if (source[key] && track.Format === source.Format) {
          track[key] = source[key];
        }
      }
    }
  } catch {
    // Senza VOB leggibile restano i dati dell'IFO.
  }
}

async function analyzeMediaText(filePath) {
  return ensureMediaInfoCompleteName(await analyzeWith(getMediaInfoText, filePath), filePath);
}

/**
 * mediainfo.js (WASM) analizza il file tramite callback a blocchi e NON conosce
 * il nome del file: perciò l'output di testo NON contiene la riga "Complete name".
 * Il tracker (UNIT3D/Shareisland) mostra il nome file proprio da "Complete name":
 * senza di essa la sezione MediaInfo risulta "sconosciuto". Qui iniettiamo la riga
 * "Complete name" (solo il nome del file, non il percorso) nella sezione General,
 * subito dopo "Unique ID" come nel MediaInfo nativo, mantenendo l'allineamento.
 */
function ensureMediaInfoCompleteName(text, filePath) {
  if (typeof text !== 'string' || !text) {
    return text;
  }
  if (/^[ \t]*Complete name[ \t]*:/m.test(text)) {
    return text;
  }
  const name = String(filePath || '').split(/[\\/]/).pop();
  if (!name) {
    return text;
  }
  const lines = text.split(/\r?\n/);
  let generalIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].includes(' : ') && /^general\b/i.test(lines[i].trim())) {
      generalIdx = i;
      break;
    }
  }
  if (generalIdx === -1) {
    return text;
  }
  let colonCol = -1;
  let insertAt = generalIdx + 1;
  for (let i = generalIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.includes(' : ')) {
      break; // fine della sezione General
    }
    if (colonCol === -1) {
      colonCol = line.indexOf(' : ') + 1;
    }
    if (/^[ \t]*Unique ID[ \t]*:/.test(line)) {
      insertAt = i + 1;
    }
  }
  if (colonCol === -1) {
    colonCol = 41;
  }
  const label = 'Complete name';
  const pad = Math.max(1, colonCol - label.length);
  lines.splice(insertAt, 0, `${label}${' '.repeat(pad)}: ${name}`);
  return lines.join('\n');
}

function isVideoFile(name) {
  const ext = path.extname(name).toLowerCase();
  if (!VIDEO_EXTS.has(ext)) {
    return false;
  }
  const base = path.basename(name).toLowerCase();
  if (base.includes('sample') && !base.includes('!sample')) {
    return false;
  }
  return true;
}

// Vero solo per una cartella raggiunta senza symlink: BDMV o VIDEO_TS potrebbero
// puntare fuori dalle cartelle configurate.
function isPlainDir(dirPath) {
  try {
    return fsSync.realpathSync(dirPath) === dirPath && fsSync.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

async function listVideoFilesInDir(dirPath) {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && isVideoFile(entry.name))
    .map((entry) => path.join(dirPath, entry.name));
}

async function collectVideoFiles(rootPath, maxDepth = 3) {
  const streamDir = path.join(rootPath, 'BDMV', 'STREAM');
  if (isPlainDir(streamDir)) {
    const files = await listVideoFilesInDir(streamDir);
    if (files.length) {
      return files;
    }
  }

  const videoTsDir = path.join(rootPath, 'VIDEO_TS');
  if (isPlainDir(videoTsDir)) {
    const files = await listVideoFilesInDir(videoTsDir);
    if (files.length) {
      return files;
    }
  }

  const results = [];
  async function walk(dirPath, depth) {
    if (depth < 0) {
      return;
    }
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, depth - 1);
      } else if (entry.isFile() && isVideoFile(entry.name)) {
        results.push(fullPath);
      }
    }
  }

  await walk(rootPath, maxDepth);
  return results;
}

async function getTotalSize(targetPath) {
  const stats = await fs.stat(targetPath);
  if (stats.isFile()) {
    return stats.size;
  }
  if (!stats.isDirectory()) {
    return 0;
  }
  let total = 0;
  const entries = await fs.readdir(targetPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      total += await getTotalSize(fullPath);
    } else if (entry.isFile()) {
      const fileStats = await fs.stat(fullPath);
      total += fileStats.size;
    }
  }
  return total;
}

async function getMediaDurationSeconds(filePath) {
  try {
    const info = await analyzeMedia(filePath);
    const tracks = info?.media?.track || [];
    let best = 0;
    for (const track of tracks) {
      const dur = parseFloat(track?.Duration);
      if (Number.isFinite(dur) && dur > best) {
        best = dur;
      }
    }
    return best;
  } catch {
    return 0;
  }
}

async function pickMainVideoBySize(videoFiles) {
  let best = null;
  let bestSize = 0;
  for (const filePath of videoFiles) {
    try {
      const stats = await fs.stat(filePath);
      if (stats.size > bestSize) {
        best = filePath;
        bestSize = stats.size;
      }
    } catch {
      // Skip unreadable files
    }
  }
  return best;
}

async function pickMainVideo(videoFiles) {
  if (!videoFiles.length) {
    return null;
  }
  // Per i DVD (VOB in VIDEO_TS) non analizziamo i singoli VOB: sui DVD-Video il
  // file di informazioni del titolo (VTS_xx_0.IFO) contiene i metadati aggregati
  // (durata, risoluzione, tracce audio) ed è ciò che scansionano i tracker.
  const isDvdVob = videoFiles.some(
    (filePath) => /[\\/]VIDEO_TS[\\/]/i.test(filePath) || /\.vob$/i.test(filePath)
  );
  if (isDvdVob) {
    const videoTsFile =
      videoFiles.find((filePath) => /[\\/]VIDEO_TS[\\/]/i.test(filePath)) || videoFiles[0];
    const videoTsDir = path.dirname(videoTsFile);
    try {
      const entries = await fs.readdir(videoTsDir, { withFileTypes: true });
      const titleIfos = entries
        .filter((entry) => entry.isFile() && /^VTS_\d+_0\.IFO$/i.test(entry.name))
        .map((entry) => path.join(videoTsDir, entry.name));

      if (titleIfos.length) {
        // 1) Preferiamo l'IFO del titolo con durata (MediaInfo) maggiore.
        let bestIfo = null;
        let bestIfoDuration = 0;
        for (const ifoPath of titleIfos) {
          const duration = await getMediaDurationSeconds(ifoPath);
          if (duration > bestIfoDuration) {
            bestIfo = ifoPath;
            bestIfoDuration = duration;
          }
        }
        if (bestIfo) {
          return bestIfo;
        }

        // 2) Se MediaInfo non espone la durata, scegliamo l'IFO del title set
        //    i cui VOB sono complessivamente più grandi (il film principale).
        const titleSizes = new Map();
        for (const filePath of videoFiles) {
          const match = path.basename(filePath).toUpperCase().match(/^VTS_(\d+)_\d+\.VOB$/);
          if (!match) {
            continue;
          }
          let size = 0;
          try {
            size = (await fs.stat(filePath)).size;
          } catch {
            // Skip unreadable files
          }
          titleSizes.set(match[1], (titleSizes.get(match[1]) || 0) + size);
        }
        let biggestTitle = null;
        let biggestTitleSize = 0;
        for (const [titleId, totalSize] of titleSizes) {
          if (totalSize > biggestTitleSize) {
            biggestTitle = titleId;
            biggestTitleSize = totalSize;
          }
        }
        if (biggestTitle) {
          const targetIfoName = `VTS_${biggestTitle}_0.IFO`.toUpperCase();
          const ifoForTitle = titleIfos.find(
            (ifoPath) => path.basename(ifoPath).toUpperCase() === targetIfoName
          );
          if (ifoForTitle) {
            return ifoForTitle;
          }
        }
      }
    } catch {
      // Se non riusciamo a leggere la cartella IFO ripieghiamo sui VOB.
    }

    // 3) Fallback: nessun IFO utilizzabile, scegliamo tra i VOB del film
    //    (menu esclusi) per durata e poi dimensione.
    const isMenuVob = (filePath) => {
      const base = path.basename(filePath).toUpperCase();
      return base === 'VIDEO_TS.VOB' || /^VTS_\d+_0\.VOB$/.test(base);
    };
    const contentVobs = videoFiles.filter((filePath) => !isMenuVob(filePath));
    const candidates = contentVobs.length ? contentVobs : videoFiles;
    let best = null;
    let bestDuration = 0;
    let bestSize = 0;
    for (const filePath of candidates) {
      const duration = await getMediaDurationSeconds(filePath);
      let size = 0;
      try {
        size = (await fs.stat(filePath)).size;
      } catch {
        // Skip unreadable files
      }
      if (duration > bestDuration || (duration === bestDuration && size > bestSize)) {
        best = filePath;
        bestDuration = duration;
        bestSize = size;
      }
    }
    if (best) {
      return best;
    }
  }
  return pickMainVideoBySize(videoFiles);
}

// Chi sceglie BDMV, VIDEO_TS o qualcosa al loro interno intende il disco intero:
// la release è la cartella che li contiene. Una cartella configurata non lo è mai.
function findDiscFolder(realPath, isRoot) {
  let current = realPath;
  while (!isRoot(current) && path.dirname(current) !== current) {
    const parent = path.dirname(current);
    if (/^(BDMV|VIDEO_TS)$/i.test(path.basename(current))) {
      return isRoot(parent) ? '' : parent;
    }
    current = parent;
  }
  return '';
}

// targetPath deve essere già un percorso reale verificato da paths.js.
async function scanPath(targetPath) {
  const stats = await fs.stat(targetPath);
  let kind = 'file';
  let videoFiles = [];
  let mainVideo = null;

  if (stats.isDirectory()) {
    kind = 'dir';
    videoFiles = await collectVideoFiles(targetPath);
    mainVideo = await pickMainVideo(videoFiles);
  } else {
    videoFiles = [targetPath];
    mainVideo = targetPath;
  }

  let mediaInfo = null;
  if (mainVideo) {
    try {
      mediaInfo = await analyzeMedia(mainVideo);
    } catch (error) {
      mediaInfo = { error: String(error) };
    }
    dropUnusedDvdTracks(mediaInfo, mainVideo);
    await addDvdDetails(mediaInfo, mainVideo, videoFiles);
  }

  // La dimensione totale distingue DVD5 (single layer) da DVD9 (dual layer):
  // la calcoliamo solo per le strutture disco per non scandire cartelle enormi.
  let totalSize = 0;
  const isDiscDir =
    kind === 'dir' &&
    videoFiles.some((filePath) => /[\\/](VIDEO_TS|BDMV)[\\/]/i.test(filePath));
  if (isDiscDir) {
    try {
      totalSize = await getTotalSize(targetPath);
    } catch {
      totalSize = 0;
    }
  }

  return {
    targetPath,
    kind,
    videoFiles,
    mainVideo,
    mediaInfo,
    totalSize
  };
}

module.exports = {
  dropUnusedDvdTracks,
  VIDEO_EXTS,
  analyzeMedia,
  analyzeMediaText,
  collectVideoFiles,
  findDiscFolder,
  getTotalSize,
  isVideoFile,
  pickMainVideo,
  scanPath
};
