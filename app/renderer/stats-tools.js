// Calcoli delle statistiche: funzioni pure, provate dai test. Il server manda i
// caricamenti e i conteggi per ora UTC; giorni e periodi sono quelli del browser.
export const PERIODS = [
  ['today', 'Oggi'],
  ['month', 'Questo mese'],
  ['lastMonth', 'Mese scorso'],
  ['7d', '7 giorni'],
  ['30d', '30 giorni'],
  ['90d', '90 giorni'],
  ['1y', '1 anno'],
  ['all', 'Tutto'],
  ['custom', 'Personalizzato']
];
const PERIOD_DAYS = { today: 1, '7d': 7, '30d': 30, '90d': 90, '1y': 365 };

export const OUTCOMES = { success: 'Caricati', moderation: 'In moderazione', error: 'Falliti' };
export const CATEGORIES = { MOVIE: 'Film', TV: 'Serie TV', FOREIGN: 'Foreign' };
export const STAGES = {
  media: 'Lettura del file',
  metadata: 'Ricerca metadata',
  dupes: 'Controllo duplicati',
  bdinfo: 'Scansione BDInfo',
  screens: 'Screenshot',
  torrent: 'Creazione torrent',
  upload: 'Upload sul tracker',
  client: 'Invio al client',
  arr: 'Radarr e Sonarr'
};
export const SERVICES = {
  tmdb: 'TMDB', omdb: 'OMDb', tvdb: 'TVDB', imdb: 'IMDb', anilist: 'AniList', srrdb: 'srrDB', predb: 'predb.net',
  shareisland: 'ShareIsland', imgbb: 'imgBB', ptscreens: 'PTScreens', onlyimage: 'OnlyImage', imgbox: 'imgbox', altro: 'Altro'
};

const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
const parseDay = (value) => {
  const [year, month, day] = String(value || '').split('-').map(Number);
  return year && month && day ? new Date(year, month - 1, day) : null;
};
export const dayKey = (date) =>
  [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
const hourTime = (hour) => Date.parse(`${hour}:00:00Z`);

// { start, end } con end escluso, e il periodo precedente di uguale durata.
export function resolvePeriod(period, { now = new Date(), from = '', to = '', first = 0 } = {}) {
  const today = addDays(now, 0);
  let start;
  let end = addDays(today, 1);
  let previous = null;
  if (period === 'month' || period === 'lastMonth') {
    const shift = period === 'month' ? 0 : -1;
    start = new Date(today.getFullYear(), today.getMonth() + shift, 1);
    if (period === 'lastMonth') {
      end = new Date(today.getFullYear(), today.getMonth(), 1);
      previous = { start: new Date(today.getFullYear(), today.getMonth() - 2, 1), end: start };
    }
  } else if (period === 'custom') {
    const days = [parseDay(from), parseDay(to)].map((day) => day || today).sort((a, b) => a - b);
    start = days[0];
    end = addDays(days[1], 1);
  } else if (period === 'all') {
    start = first ? addDays(new Date(Math.min(first, now)), 0) : today;
    return { start, end, previous: null };
  } else {
    start = addDays(today, 1 - (PERIOD_DAYS[period] || 30));
  }
  const length = Math.round((end - start) / 86400000);
  return { start, end, previous: previous || { start: addDays(start, -length), end: start } };
}

export function firstActivity({ uploads = [], hours = {} }) {
  const times = [...uploads.map(({ at }) => at), ...Object.keys(hours).map(hourTime)];
  return times.length ? times.reduce((min, time) => Math.min(min, time)) : 0;
}

const within = (time, { start, end }) => time >= start.getTime() && time < end.getTime();

// Conteggi sommati nel periodo: get('api|tmdb|ok') → { times, ms, bytes }.
function createCounters(entries) {
  const totals = new Map();
  for (const counts of entries) {
    for (const [key, [times, ms, bytes]] of Object.entries(counts)) {
      const total = totals.get(key) || { times: 0, ms: 0, bytes: 0 };
      totals.set(key, { times: total.times + times, ms: total.ms + ms, bytes: total.bytes + bytes });
    }
  }
  const get = (key) => totals.get(key) || { times: 0, ms: 0, bytes: 0 };
  // Somma ok ed errori per ogni nome di una famiglia, dal più usato.
  const family = (name, labels = {}) => {
    const names = [...new Set([...totals.keys()].filter((key) => key.startsWith(`${name}|`)).map((key) => key.split('|')[1]))];
    return names
      .map((id) => {
        const good = get(`${name}|${id}|ok`);
        const bad = get(`${name}|${id}|error`);
        const times = good.times + bad.times;
        return {
          id, label: labels[id] || id, times, ok: good.times, errors: bad.times, bytes: good.bytes,
          average: times ? (good.ms + bad.ms) / times : 0
        };
      })
      .filter(({ times }) => times > 0)
      .sort((a, b) => b.times - a.times || a.label.localeCompare(b.label));
  };
  return { get, family };
}

const sum = (items, read) => items.reduce((total, item) => total + (read(item) || 0), 0);
const percent = (part, total) => (total ? (100 * part) / total : null);

export function collect(data, range) {
  const uploads = (data.uploads || []).filter(({ at }) => within(at, range));
  const counters = createCounters(Object.entries(data.hours || {}).filter(([hour]) => within(hourTime(hour), range)).map(([, counts]) => counts));
  const { get, family } = counters;
  const done = uploads.filter(({ outcome }) => outcome !== 'error');
  const services = [...family('api', SERVICES), ...family('image', SERVICES)].sort((a, b) => b.times - a.times);
  const calls = sum(services, ({ times }) => times);
  const checked = get('dupes|found').times + get('dupes|clear').times;
  const created = get('torrent|created');
  const reused = get('torrent|reused');
  const speed = created.ms ? created.bytes / (created.ms / 1000) : 0;
  const cache = { hits: get('cache|scene|hit').times, misses: get('cache|scene|miss').times };
  return {
    uploads, done, services, get, family,
    attempts: uploads.length,
    successes: done.length,
    successRate: percent(done.length, uploads.length),
    bytes: sum(done, ({ bytes }) => bytes),
    seconds: sum(done, ({ seconds }) => seconds),
    averageBytes: done.length ? sum(done, ({ bytes }) => bytes) / done.length : 0,
    dupes: get('dupes|found').times,
    checked,
    newRate: percent(get('dupes|clear').times, checked),
    hashed: created.bytes,
    created: created.times,
    reused: reused.times,
    avoided: reused.bytes,
    speed,
    savedSeconds: speed ? reused.bytes / speed : 0,
    calls,
    callRate: percent(sum(services, ({ ok }) => ok), calls),
    cache: { ...cache, rate: percent(cache.hits, cache.hits + cache.misses) },
    shots: get('shots|auto').times + get('shots|manual').times + get('shots|menu').times
  };
}

// Variazione percentuale; null se prima non c'era nulla con cui confrontare.
export function change(current, previous) {
  return previous ? (100 * (current - previous)) / previous : null;
}

// Una riga per giorno, settimana o mese, secondo la lunghezza del periodo.
export function buildTimeline(data, { start, end }) {
  const days = Math.round((end - start) / 86400000);
  const unit = days <= 120 ? 'day' : days <= 800 ? 'week' : 'month';
  const rows = [];
  const byDay = new Map();
  for (let day = start; day < end; day = addDays(day, 1)) {
    const monday = addDays(day, -((day.getDay() + 6) % 7));
    const key = unit === 'day' ? dayKey(day) : unit === 'week' ? dayKey(monday) : dayKey(day).slice(0, 7);
    if (rows.at(-1)?.key !== key) {
      rows.push({ key, start: day, attempts: 0, success: 0, error: 0, calls: 0, bytes: 0, hashed: 0 });
    }
    const row = rows.at(-1);
    row.end = day;
    byDay.set(dayKey(day), row);
  }
  for (const upload of data.uploads || []) {
    const row = byDay.get(dayKey(new Date(upload.at)));
    if (row) {
      row.attempts += 1;
      row[upload.outcome === 'error' ? 'error' : 'success'] += 1;
      row.bytes += upload.outcome === 'error' ? 0 : upload.bytes || 0;
    }
  }
  for (const [hour, counts] of Object.entries(data.hours || {})) {
    const row = byDay.get(dayKey(new Date(hourTime(hour))));
    if (row) {
      for (const [key, [times, , bytes]] of Object.entries(counts)) {
        row.calls += /^(api|image)\|/.test(key) ? times : 0;
        row.hashed += key === 'torrent|created' ? bytes : 0;
      }
    }
  }
  return { unit, rows };
}

// Le ultime 53 settimane, da lunedì, con la serie più lunga di giorni consecutivi.
export function buildHeatmap(data, now = new Date()) {
  const today = addDays(now, 0);
  const start = addDays(today, -((today.getDay() + 6) % 7) - 52 * 7);
  const counts = new Map();
  for (const { at } of data.uploads || []) {
    const key = dayKey(new Date(at));
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const cells = [];
  for (let day = start; day <= today; day = addDays(day, 1)) {
    cells.push({ date: day, count: counts.get(dayKey(day)) || 0 });
  }
  let streak = 0;
  let longest = 0;
  for (const { count } of cells) {
    streak = count ? streak + 1 : 0;
    longest = Math.max(longest, streak);
  }
  return { cells, longest, maximum: Math.max(0, ...cells.map(({ count }) => count)), active: cells.filter(({ count }) => count).length };
}

// [{ label, value, bytes }] dal più grande. `weigh` cambia cosa si somma.
export function distribute(uploads, read, weigh = () => 1) {
  const groups = new Map();
  for (const upload of uploads) {
    const label = read(upload);
    if (label) {
      const group = groups.get(label) || { label, value: 0, count: 0, bytes: 0 };
      group.value += weigh(upload);
      group.count += 1;
      group.bytes += upload.bytes || 0;
      groups.set(label, group);
    }
  }
  return [...groups.values()].filter(({ value }) => value > 0).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
}

const RESOLUTIONS = ['4320p', '2160p', '1080p', '1080i', '720p', '576p', '576i', '540p', '480p', '480i'];

export function buildMatrix(uploads) {
  const read = ({ resolution, video, hdr }) => (resolution && video ? { resolution, profile: `${video} · ${hdr}` } : null);
  const known = uploads.map((upload) => ({ upload, cell: read(upload) })).filter(({ cell }) => cell);
  const rank = (value) => (RESOLUTIONS.includes(value) ? RESOLUTIONS.indexOf(value) : RESOLUTIONS.length);
  const resolutions = [...new Set(known.map(({ cell }) => cell.resolution))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const profiles = distribute(uploads, (upload) => read(upload)?.profile).map(({ label }) => label);
  const count = (resolution, profile) => known.filter(({ cell }) => cell.resolution === resolution && cell.profile === profile).length;
  const rows = resolutions.map((resolution) => ({ resolution, values: profiles.map((profile) => count(resolution, profile)) }));
  return { profiles, rows, maximum: Math.max(0, ...rows.flatMap(({ values }) => values)) };
}

// Percorso dei caricamenti: categoria → esito.
export function buildFlow(uploads) {
  const links = distribute(uploads, ({ category, outcome }) => `${CATEGORIES[category] || category || 'Altro'}|${outcome}`);
  return links.map(({ label, value }) => ({ from: label.split('|')[0], to: label.split('|')[1], value }));
}

const number = new Intl.NumberFormat('it-IT', { useGrouping: 'always' });
const decimal = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1, useGrouping: 'always' });
export const formatNumber = (value) => number.format(Math.round(value || 0));
export const formatCompact = (value) =>
  new Intl.NumberFormat('it-IT', value >= 10000 ? { notation: 'compact', maximumFractionDigits: 1 } : {}).format(value || 0);
export const formatPercent = (value) => (value === null || value === undefined ? '–' : `${decimal.format(value)}%`);

export function formatBytes(value) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  let size = Number(value) || 0;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${unit > 2 ? decimal.format(size) : number.format(Math.round(size))} ${units[unit]}`;
}

// 850 ms, 4,2 s, 3 min 20 s, 5 h 12 min
export function formatTime(seconds) {
  if (!seconds) {
    return '0 s';
  }
  if (seconds < 1) {
    return `${Math.round(seconds * 1000)} ms`;
  }
  if (seconds < 60) {
    return `${decimal.format(seconds)} s`;
  }
  const total = Math.round(seconds);
  const [big, small, names] = total < 3600 ? [Math.floor(total / 60), total % 60, ['min', 's']] : [Math.floor(total / 3600), Math.round((total % 3600) / 60), ['h', 'min']];
  return [`${number.format(big)} ${names[0]}`, small ? `${small} ${names[1]}` : ''].filter(Boolean).join(' ');
}

export function timelineToCsv({ rows }) {
  const head = ['Dal', 'Al', 'Tentativi', 'Caricati', 'Falliti', 'Chiamate ai servizi', 'Byte caricati', 'Byte letti per i torrent'];
  const lines = rows.map((row) => [dayKey(row.start), dayKey(row.end), row.attempts, row.success, row.error, row.calls, row.bytes, row.hashed]);
  return `\uFEFF${[head, ...lines].map((line) => line.join(';')).join('\r\n')}\r\n`;
}
