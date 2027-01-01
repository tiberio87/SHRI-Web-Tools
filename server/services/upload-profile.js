'use strict';

// Da una voce dello storico ai soli dati che servono alle statistiche: categorie
// e numeri, senza titoli, percorsi, ID né indirizzi.
const serviceList = require('../../app/services.json');

const text = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, 40) : '');
const known = (value) => (text(value) === '-' ? '' : text(value));

// Le sezioni del report MediaInfo: { name, fields }, con la prima occorrenza di ogni campo.
function parseReport(report) {
  const sections = [];
  for (const line of String(report || '').split(/\r?\n/)) {
    const field = line.match(/^([^:]+?)\s*:\s(.*)$/);
    if (field && sections.length) {
      sections.at(-1).fields[field[1].toLowerCase()] ??= field[2].trim();
    } else if (/^(General|Video|Audio|Text|Menu)( #\d+)?\s*$/.test(line)) {
      sections.push({ name: line.trim().split(' ')[0], fields: {} });
    }
  }
  return (name) => sections.find((section) => section.name === name)?.fields || {};
}

// "1 h 45 min", "24 min 3 s", "1:45:33.123"
function parseDuration(value) {
  const clock = String(value || '').match(/^(\d+):(\d{2}):(\d{2})/);
  if (clock) {
    return Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
  }
  const units = { h: 3600, min: 60, s: 1 };
  return [...String(value || '').matchAll(/(\d+)\s*(h|min|s)\b/g)].reduce((sum, [, amount, unit]) => sum + amount * units[unit], 0);
}

function parseSize(value) {
  const [, amount, unit] = String(value || '').match(/^([\d.\s]+)\s*(KiB|MiB|GiB|TiB)/) || [];
  return amount ? Number(amount.replace(/\s/g, '')) * 1024 ** (['KiB', 'MiB', 'GiB', 'TiB'].indexOf(unit) + 1) : 0;
}

const VIDEO = [
  [/\bAV1\b/i, 'AV1'],
  [/HEVC|[HX]\.?265/i, 'HEVC (H.265)'],
  [/\bAVC\b|[HX]\.?264/i, 'AVC (H.264)'],
  [/XviD|DivX|MPEG-4 Visual/i, 'XviD / DivX'],
  [/MPEG-?2|MPEG Video/i, 'MPEG-2'],
  [/VC-?1\b/i, 'VC-1'],
  [/\bVP9\b/i, 'VP9']
];

const AUDIO = [
  [/TrueHD.*Atmos|Atmos.*TrueHD/i, 'TrueHD Atmos'],
  [/Atmos/i, 'DD+ Atmos'],
  [/TrueHD/i, 'TrueHD'],
  [/DTS:X|DTS-X/i, 'DTS:X'],
  [/DTS-?HD (MA|Master)|DTS XLL/i, 'DTS-HD MA'],
  [/DTS-?HD|DTS XBR/i, 'DTS-HD HRA'],
  [/\bDTS/i, 'DTS'],
  [/E-AC-3|Dolby Digital Plus|DD\+|DDP/i, 'DD+'],
  [/AC-3|Dolby Digital|\bDD\d?/i, 'DD'],
  [/FLAC/i, 'FLAC'],
  [/\bL?PCM/i, 'PCM'],
  [/AAC/i, 'AAC'],
  [/Opus/i, 'Opus'],
  [/MPEG Audio|\bMP[23]\b/i, 'MP3']
];

const match = (rules, value) => rules.find(([pattern]) => pattern.test(value))?.[1] || '';

function readHdr(value) {
  const dynamic = /HDR10\+|HDR10Plus|ST 2094/i.test(value);
  const base = dynamic ? 'HDR10+' : /HDR10|\bHDR\b|ST 2086/i.test(value) ? 'HDR10' : '';
  if (/Dolby Vision|\bDV\b/i.test(value)) {
    return base ? `DV + ${base}` : 'Dolby Vision';
  }
  return base || (/\bHLG\b/i.test(value) ? 'HLG' : /\bPQ(10)?\b/.test(value) ? 'PQ10' : '');
}

function readBdInfo(report) {
  const line = (name) => String(report).match(new RegExp(`^[\\s*]*${name}:\\s*(.+)$`, 'im'))?.[1] || '';
  const table = (name) => String(report).match(new RegExp(`^${name}:\\s*\\n(?:.*\\n){0,4}?[-\\s]+\\n(.+(?:\\n.+)*)`, 'm'))?.[1] || '';
  return {
    video: [...String(report).matchAll(/^\s*\*?\s*Video:\s*(\S.+)$/gim)].map((item) => item[1]).join(' ') || table('VIDEO'),
    audio: line('Audio') || table('AUDIO').split('\n')[0],
    seconds: parseDuration(line('Length').trim())
  };
}

// Quello che dicono il report e, dove manca, il titolo.
function readMedia({ mediainfo, isBdInfo, title, size, season, episode }) {
  const name = text(title) ? String(title) : '';
  let video = '';
  let audio = '';
  let hdr = '';
  let seconds = 0;
  if (isBdInfo) {
    const disc = readBdInfo(mediainfo);
    ({ video, audio, seconds } = disc);
    hdr = disc.video;
  } else {
    const section = parseReport(mediainfo);
    const general = section('General');
    const track = section('Video');
    const sound = section('Audio');
    video = [track.format, track['codec id'], track['codec id/hint']].filter(Boolean).join(' ');
    audio = [sound['commercial name'], sound.format].filter(Boolean).join(' ');
    hdr = [track['hdr format'], track['transfer characteristics']].filter(Boolean).join(' ');
    seconds = parseDuration(general.duration);
    // Il report di una stagione è di un solo episodio: si stima il totale dal peso.
    const fileSize = parseSize(general['file size']);
    if (season && !episode && fileSize && size > fileSize * 1.5) {
      seconds *= size / fileSize;
    }
  }
  const hasReport = Boolean(video);
  return {
    video: match(VIDEO, video) || match(VIDEO, name),
    audio: match(AUDIO, audio) || match(AUDIO, name),
    hdr: readHdr(hasReport ? hdr : name) || 'SDR',
    seconds: Math.round(seconds)
  };
}

const REASONS = [
  [/already been taken|already exists|duplicat|già (usato|presente|caricato|stato)|esiste già/i, 'Già presente sul tracker'],
  [/\b(401|403)\b|unauthenticated|unauthori[sz]ed|forbidden|api key/i, 'Chiave o permessi'],
  [/\b429\b|too many/i, 'Troppe richieste'],
  [/tempo scaduto|non ha risposto in tempo|timeout|timed out/i, 'Tempo scaduto'],
  [/\b5\d\d\b|server error|maintenance/i, 'Errore del tracker'],
  [/nessuna risposta|non raggiungibile|E(CONN|NOTFOUND|AI_AGAIN)|network|socket/i, 'Rete'],
  [/risposta non riconosciuta/i, 'Risposta non valida'],
  [/validation|invalid|required|must |\b(400|422)\b|obbligatori|non valid/i, 'Dati rifiutati']
];

async function profileUpload(entry) {
  const { detectService } = await import('../../app/renderer/name-tags.js');
  const size = Math.max(0, Number(entry.size) || 0);
  const outcome = entry.status === 'error' ? 'error' : entry.moderation ? 'moderation' : 'success';
  const type = known(entry.type);
  const title = String(entry.title || '').replace(/[._]+/g, ' ');
  const service = known(entry.service) || (/web/i.test(type) ? detectService(title, serviceList.map(({ code }) => code)) : '');
  const shots = {};
  for (const shot of Array.isArray(entry.screenshots) ? entry.screenshots : []) {
    const host = text(shot?.host) || 'altro';
    shots[host] = (shots[host] || 0) + 1;
  }
  return {
    at: Number(entry.createdAt) || Date.now(),
    outcome,
    ...(outcome === 'error' && { reason: match(REASONS, String(entry.statusText || '')) || 'Altro' }),
    category: known(entry.category),
    type,
    resolution: known(entry.resolution),
    ...readMedia({ ...entry, size }),
    ...(service && { service }),
    ...(typeof entry.personal === 'boolean' && { personal: entry.personal }),
    bytes: size,
    shots
  };
}

module.exports = { profileUpload };
