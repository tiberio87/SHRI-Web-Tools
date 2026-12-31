'use strict';

const { AppError } = require('../errors');

// Parametri per estrarre i fotogrammi: scala, HDR, filtri FFmpeg.

function getVideoTrack(mediaInfo) {
  const tracks = mediaInfo?.media?.track || [];
  return tracks.find((track) => track['@type'] === 'Video');
}

function parseNumber(value, fallback = 0) {
  if (typeof value === 'number') {
    return value;
  }
  if (value === null || value === undefined) {
    return fallback;
  }
  const cleaned = String(value).replace(/[^0-9.]/g, '');
  const parsed = parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseRatio(value, fallback = 0) {
  if (typeof value === 'number') {
    return value;
  }
  if (!value) {
    return fallback;
  }
  const text = String(value).trim();
  if (text.includes(':')) {
    const [left, right] = text.split(':');
    const num = parseFloat(left);
    const den = parseFloat(right);
    if (Number.isFinite(num) && Number.isFinite(den) && den !== 0) {
      return num / den;
    }
  }
  const cleaned = text.replace(/[^0-9.]/g, '');
  const parsed = parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseFrameRate(videoTrack, fallback = 24) {
  if (!videoTrack) {
    return fallback;
  }
  const direct = parseNumber(videoTrack.FrameRate, 0);
  if (direct) {
    return direct;
  }
  const num = parseNumber(videoTrack.FrameRate_Num, 0);
  const den = parseNumber(videoTrack.FrameRate_Den, 0);
  if (num && den) {
    return num / den;
  }
  return fallback;
}

function deriveSar(width, height, par, dar) {
  if (!width || !height) {
    return { wSar: 1, hSar: 1 };
  }
  if (!par || par === 1) {
    return { wSar: 1, hSar: 1 };
  }
  if (!dar) {
    dar = width / height;
  }
  if (par < 1) {
    const newHeight = dar * height;
    const sar = newHeight ? width / newHeight : 1;
    return { wSar: 1, hSar: sar || 1 };
  }
  return { wSar: par, hSar: 1 };
}

function detectHdr(mediaInfo) {
  const videoTrack = getVideoTrack(mediaInfo);
  if (!videoTrack) {
    return false;
  }
  const fields = [
    videoTrack.HDR_Format,
    videoTrack.HDR_Format_String,
    videoTrack.HDR_Format_Compatibility,
    videoTrack['HDR format'],
    videoTrack['HDR format string'],
    videoTrack['HDR format compatibility'],
    videoTrack.transfer_characteristics,
    videoTrack.Transfer_characteristics,
    videoTrack['Transfer characteristics'],
    videoTrack.ColorPrimaries,
    videoTrack['Color primaries']
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return (
    fields.includes('hdr') ||
    fields.includes('dolby vision') ||
    fields.includes('hlg') ||
    fields.includes('pq')
  );
}

// Dolby Vision Profile 5: il frame è codificato in spazio IPT-PQ-C2, una matrice
// che zscale non sa convertire → serve forzare la matrice d'ingresso a BT.2020.
function isDolbyVisionProfile5(mediaInfo) {
  const videoTrack = getVideoTrack(mediaInfo);
  if (!videoTrack) {
    return false;
  }
  const hdr = [
    videoTrack.HDR_Format,
    videoTrack.HDR_Format_String,
    videoTrack['HDR format'],
    videoTrack['HDR format string']
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const matrix = String(
    videoTrack.matrix_coefficients ||
    videoTrack.MatrixCoefficients ||
    videoTrack['Matrix coefficients'] ||
    ''
  ).toLowerCase();
  const isProfile5 =
    hdr.includes('profile 5') ||
    hdr.includes('dvhe.05') ||
    hdr.includes('dvhe.5') ||
    hdr.includes('.05.');
  const isIpt = matrix.includes('ipt');
  return isIpt || (hdr.includes('dolby vision') && isProfile5);
}

// Parte del video da cui prendere gli screenshot: fuori restano loghi, sigle e titoli di coda.
const SCREENSHOT_RANGE = { film: [0.06, 0.88], serie: [0.12, 0.9] };

// Istanti in secondi: la parte utile si divide in tratti uguali e si prende il centro di ognuno.
function buildScreenshotTimes(duration, count, type = '') {
  if (!(duration > 0)) {
    return [];
  }
  const total = Math.max(2, Math.min(12, Math.round(Number(count)) || 6));
  const [from, to] = /^(tv|anime)/i.test(type) ? SCREENSHOT_RANGE.serie : SCREENSHOT_RANGE.film;
  const slice = (duration * (to - from)) / total;
  return Array.from({ length: total }, (_, index) => Number((duration * from + slice * (index + 0.5)).toFixed(3)));
}

// "1250, 0:12:30": numeri di fotogramma o tempi. Restituisce i secondi, dal primo all'ultimo.
function parseFrameList(text) {
  const items = String(text || '').split(/[,;\s]+/).filter(Boolean);
  if (items.length > 12) {
    throw new AppError(400, 'Indica al massimo 12 fotogrammi.');
  }
  return items.map((item) => {
    if (/^\d{1,9}$/.test(item)) {
      return { frame: Number(item) };
    }
    const match = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2}(?:\.\d+)?)$/.exec(item);
    if (!match) {
      throw new AppError(400, `Fotogramma non valido: "${item}". Usa un numero (1250) o un tempo (0:12:30).`);
    }
    return { seconds: Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) };
  });
}

// I punti scelti a mano più quelli automatici che servono per arrivare al numero richiesto.
function mergeScreenshotTimes(chosen, automatic, { duration, frameRate, count }) {
  const picked = chosen.map(({ frame, seconds }) => seconds ?? frame / frameRate);
  const late = picked.findIndex((time) => time >= duration);
  if (late >= 0) {
    throw new AppError(422, `Il fotogramma ${late + 1} dell'elenco è oltre la fine del video.`);
  }
  const free = automatic.filter((time) => picked.every((other) => Math.abs(other - time) > 1));
  const missing = Math.max(0, count - picked.length);
  const step = free.length / (missing || 1);
  const extra = Array.from({ length: Math.min(missing, free.length) }, (_, index) => free[Math.floor(index * Math.max(1, step))]);
  return [...picked, ...extra].map((time) => Number(time.toFixed(3))).sort((a, b) => a - b);
}

function deriveScreenshotBase(title) {
  const value = String(title || '').trim();
  if (!value || value === 'job') return 'shot';
  const yearMatch = value.match(/\b((?:19|20)\d{2})\b/);
  if (yearMatch) {
    const yearIndex = value.indexOf(yearMatch[0]);
    const titlePart = value.substring(0, yearIndex).replace(/[.\s]+$/, '');
    const safe = titlePart.replace(/[.\s]+/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
    return safe ? `${safe}_${yearMatch[0]}` : `title_${yearMatch[0]}`;
  }
  return value.split(/[.\s]+/).slice(0, 3).join('_').replace(/[^a-zA-Z0-9_]/g, '') || 'shot';
}

// Filtro libplacebo: tonemap HDR/Dolby Vision → SDR bt709 su GPU (legge l'RPU DV).
// Il recupero del contrasto resta spento: con Vulkan software (llvmpipe) stampa a caso
// una griglia di barre che si ripete ogni 640x360 pixel.
const LIBPLACEBO_TONEMAP = 'libplacebo=tonemapping=bt.2390:contrast_recovery=0:colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv:format=yuv420p';

const TONEMAP_ALGORITHMS = ['mobius', 'hable', 'reinhard', 'gamma', 'linear', 'clip', 'none'];

// Da HDR a SDR. `libplacebo` serve anche per il DV Profile 5, l'altra via usa zscale.
function buildTonemapFilters({ dvProfile5, libplacebo, algorithm, desat }) {
  if (libplacebo) {
    return [LIBPLACEBO_TONEMAP];
  }
  // DV Profile 5: forza la matrice d'ingresso a 2020_ncl (il frame è taggato
  // IPT-PQ-C2, non gestita da zscale), altrimenti la conversione fallisce.
  return [
    dvProfile5 ? 'zscale=min=2020_ncl:transfer=linear' : 'zscale=transfer=linear',
    `tonemap=tonemap=${TONEMAP_ALGORITHMS.includes(algorithm) ? algorithm : 'mobius'}:desat=${Number.isFinite(desat) ? Math.max(0, Math.min(100, desat)) : 10}`,
    'zscale=transfer=bt709'
  ];
}

function buildScreenshotFilters({ scaleWidth, scaleHeight, tonemap, overlays = [], ...options }) {
  const scale = scaleWidth && scaleHeight ? [`scale=${scaleWidth}:${scaleHeight}`] : [];
  const convert = tonemap ? buildTonemapFilters(options) : [];
  // libplacebo lavora prima della scala, zscale dopo.
  const picture = tonemap && options.libplacebo ? [...convert, ...scale] : [...scale, ...convert];
  return [...picture, ...overlays, 'format=rgb24'].join(',');
}

module.exports = {
  TONEMAP_ALGORITHMS,
  buildScreenshotFilters,
  buildScreenshotTimes,
  buildTonemapFilters,
  deriveSar,
  deriveScreenshotBase,
  detectHdr,
  getVideoTrack,
  isDolbyVisionProfile5,
  mergeScreenshotTimes,
  parseFrameList,
  parseFrameRate,
  parseNumber,
  parseRatio
};
