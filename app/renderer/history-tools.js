// Filtri, etichette ed esportazione dello storico: funzioni pure, provate dai test.
export const CATEGORY_LABELS = { MOVIE: 'Film', TV: 'Serie TV' };
export const RESULTS = {
  success: { label: 'Caricato', cls: 'success' },
  moderation: { label: 'In moderazione', cls: 'moderation' },
  error: { label: 'Fallito', cls: 'error' }
};

export function getResult(entry) {
  if (entry?.status === 'error') {
    return 'error';
  }
  return entry?.moderation ? 'moderation' : 'success';
}

const normalize = (text) => String(text ?? '').toLowerCase().replace(/[._\s]+/g, ' ').trim();
const toNumber = (value) => String(value ?? '').replace(/\D/g, '').replace(/^0+/, '');

// Un ID si cerca come tt0111161 oppure tmdb:42, tvdb:42, mal:42. Il resto è testo libero.
function matchesTerm(entry, text, term) {
  const id = term.match(/^(?:(tt)|(tmdb|imdb|tvdb|mal):(?:tt)?)(\d+)$/);
  if (id) {
    return toNumber(entry.ids?.[id[1] ? 'imdb' : id[2]]) === toNumber(id[3]);
  }
  return text.includes(term);
}

function startOfDay(value) {
  const [year, month, day] = String(value).split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function filterEntries(entries, { query = '', category = '', type = '', resolution = '', from = '', to = '' } = {}) {
  const terms = normalize(query).split(' ').filter(Boolean);
  const start = from ? startOfDay(from).getTime() : -Infinity;
  const end = to ? startOfDay(to) : null;
  end?.setDate(end.getDate() + 1); // il giorno finale è compreso
  return entries.filter((entry) => {
    const text = normalize([entry.title, entry.sourceName, entry.type, entry.resolution, entry.year].join(' '));
    return (
      (!category || entry.category === category) &&
      (!type || entry.type === type) &&
      (!resolution || entry.resolution === resolution) &&
      entry.createdAt >= start &&
      (!end || entry.createdAt < end.getTime()) &&
      terms.every((term) => matchesTerm(entry, text, term))
    );
  });
}

export function countResults(entries) {
  const counts = { all: entries.length, success: 0, moderation: 0, error: 0 };
  for (const entry of entries) {
    counts[getResult(entry)] += 1;
  }
  return counts;
}

export function formatEpisode({ season, episode } = {}) {
  const pad = (value) => toNumber(value).padStart(2, '0');
  return [
    toNumber(season) || /^\D*0+$/.test(String(season ?? '')) ? `S${pad(season)}` : '',
    toNumber(episode) ? `E${pad(episode)}` : ''
  ].join('');
}

const CSV_COLUMNS = [
  ['Data', (entry) => new Date(entry.createdAt).toISOString()],
  ['Titolo', (entry) => entry.title],
  ['Esito', (entry) => RESULTS[getResult(entry)].label],
  ['Messaggio', (entry) => entry.statusText],
  ['Categoria', (entry) => CATEGORY_LABELS[entry.category] || entry.category],
  ['Anno', (entry) => entry.year],
  ['Episodio', formatEpisode],
  ['Tipo', (entry) => entry.type],
  ['Risoluzione', (entry) => entry.resolution],
  ['Byte', (entry) => entry.size],
  ['TMDB', (entry) => entry.ids?.tmdb],
  ['IMDb', (entry) => entry.ids?.imdb],
  ['TVDB', (entry) => entry.ids?.tvdb],
  ['MAL', (entry) => entry.ids?.mal],
  ['Pagina', (entry) => entry.torrentPageUrl]
];

function csvCell(value) {
  let text = String(value ?? '');
  // Un foglio di calcolo eseguirebbe come formula un testo che inizia così.
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return /[";\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

// Punto e virgola e BOM: Excel e Numbers in italiano aprono il file già in colonne.
export function toCsv(entries) {
  const rows = [CSV_COLUMNS.map(([name]) => name), ...entries.map((entry) => CSV_COLUMNS.map(([, read]) => read(entry)))];
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(';')).join('\r\n')}\r\n`;
}
