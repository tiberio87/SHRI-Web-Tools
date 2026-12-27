'use strict';

// Menu dei DVD: stanno nei VOB che finiscono per 0 (VTS_01_0.VOB) e in VIDEO_TS.VOB.
const fs = require('fs/promises');
const path = require('path');

const isDvdVideo = (filePath) => /\.VOB$/i.test(filePath);

async function findMenuVobs(videoPath) {
  const dir = path.dirname(videoPath);
  const names = (await fs.readdir(dir)).filter((name) => /^(VIDEO_TS|VTS_\d+_0)\.VOB$/i.test(name));
  // VIDEO_TS.VOB, il menu principale, viene prima degli altri.
  return names.sort((a, b) => /^VTS/i.test(a) - /^VTS/i.test(b) || a.localeCompare(b)).map((name) => path.join(dir, name));
}

// Una pagina per ogni cambio di scena, saltando i fotogrammi quasi neri.
const buildMenuFilters = (scale) => [
  'signalstats',
  'metadata=mode=select:key=lavfi.signalstats.YAVG:value=20:function=greater',
  "select='isnan(prev_selected_t)+gt(scene,0.08)'",
  ...(scale ? [scale] : []),
  'format=rgb24'
].join(',');

// Un'immagine per menu a turno, così il primo non occupa tutti i posti.
function pickMenus(groups, max) {
  const picked = [];
  for (let round = 0; picked.length < max && groups.some((group) => group[round]); round += 1) {
    picked.push(...groups.map((group) => group[round]).filter(Boolean));
  }
  const chosen = new Set(picked.slice(0, max));
  return groups.flat().filter((file) => chosen.has(file));
}

module.exports = { buildMenuFilters, findMenuVobs, isDvdVideo, pickMenus };
