// Quale categoria di qBittorrent proporre per un upload.
const WORDS = {
  tv: ['sonarr', 'tv', 'serie', 'show', 'episod', 'anime'],
  film: ['radarr', 'movie', 'film']
};

const normalize = (text) => String(text || '').trim().toLowerCase();
const kindOf = (uploadCategory) => (normalize(uploadCategory) === 'tv' ? 'tv' : 'film');
const suits = (category, kind) => WORDS[kind].some((word) => normalize(category).includes(word));

// Conta prima la cartella in cui si trova la sorgente, dalla più vicina; poi se è un
// film o una serie. Se nessun nome aiuta si evita almeno la categoria dell'altro tipo.
export function pickClientCategory({ categories, uploadCategory, sourcePath = '' }) {
  const folders = String(sourcePath).split(/[\\/]+/).filter(Boolean).slice(0, -1).reverse().map(normalize);
  for (const folder of folders) {
    const match = categories.find((category) => normalize(category) === folder);
    if (match) {
      return match;
    }
  }
  const kind = kindOf(uploadCategory);
  const other = kind === 'tv' ? 'film' : 'tv';
  return categories.find((category) => suits(category, kind))
    || categories.find((category) => !suits(category, other))
    || categories[0]
    || '';
}

// Per un file già in Radarr o Sonarr: una categoria che nessuno dei due importa, o nessuna.
export function pickNeutralCategory({ categories, uploadCategory, arrCategories }) {
  const used = arrCategories.map(normalize);
  const free = categories.filter((category) => !used.includes(normalize(category)) && !/sonarr|radarr/i.test(category));
  const other = kindOf(uploadCategory) === 'tv' ? 'film' : 'tv';
  return free.find((category) => suits(category, kindOf(uploadCategory)))
    || free.find((category) => !suits(category, other))
    || '';
}
