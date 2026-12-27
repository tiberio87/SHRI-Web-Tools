'use strict';

// Scritte in cima agli screenshot: numero e tipo di fotogramma, tempo, conversione HDR.
const FONT = 'DejaVu Sans';

function formatTime(seconds) {
  const total = Math.round(seconds * 1000);
  const part = (value, size = 2) => String(value).padStart(size, '0');
  return `${Math.floor(total / 3600000)}:${part(Math.floor(total / 60000) % 60)}:${part(Math.floor(total / 1000) % 60)}.${part(total % 1000, 3)}`;
}

// Testo fra apici per un filtro FFmpeg: %{pict_type} lo riempie FFmpeg.
const escapeText = (text) => text.replace(/:/g, '\\:');

function buildOverlayFilters(settings, { time, frameRate, height, tonemapped }) {
  if (!settings.overlayEnabled) {
    return [];
  }
  const labels = [
    settings.overlayFrameNumber && `Fotogramma ${Math.round(time * frameRate)}`,
    settings.overlayFrameType && 'Tipo %{pict_type}',
    settings.overlayTimestamp && formatTime(time),
    settings.overlayTonemapped && tonemapped && 'HDR convertito in SDR'
  ].filter(Boolean);
  if (!labels.length) {
    return [];
  }
  const lines = settings.overlayLayout === 'inline' ? [labels.join('  |  ')] : labels;
  // La dimensione è riferita a 1080 righe, così pesa uguale a ogni risoluzione.
  const size = Math.max(8, Math.round((Math.min(100, Math.max(1, settings.overlayTextSize)) * height) / 1080));
  const x = { center: '(w-tw)/2', right: `w-tw-${size}` }[settings.overlayAlign] || String(size);
  return lines.map((line, index) =>
    `drawtext=font=${FONT}:text='${escapeText(line)}':fontsize=${size}:fontcolor=white:borderw=${Math.max(1, Math.round(size / 12))}:bordercolor=black:x=${x}:y=${Math.round(size * (0.6 + index * 1.4))}`);
}

module.exports = { buildOverlayFilters, formatTime };
