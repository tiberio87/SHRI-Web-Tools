'use strict';

// Sceglie il titolo giusto fra i risultati di TMDB: somiglianza, anno e, fra omonimi,
// durata. Se resta un dubbio restituisce i candidati, così lo sceglie l'utente.
const ROMAN = { II: '2', III: '3', IV: '4', V: '5', VI: '6', VII: '7', VIII: '8', IX: '9', X: '10' };
const ARABIC = Object.fromEntries(Object.entries(ROMAN).map(([roman, number]) => [number, roman]));
const RUNTIME_TOLERANCE = 10;
const MAX_CANDIDATES = 6;

const yearOf = (item) => Number(String(item.release_date || item.first_air_date || '').slice(0, 4)) || 0;

// "Film II" ↔ "Film 2"; i due titoli di "Uno AKA Due".
function titleVariants(title) {
  const [first, ...rest] = title.split(/\s+/);
  const swap = (table) => [first, ...rest.map((word) => table[word.toUpperCase()] || word)].join(' ');
  const parts = title.split(/\s+aka\s+/i).filter(Boolean);
  return [...new Set([...(parts.length > 1 ? parts : []), swap(ROMAN), swap(ARABIC)])].filter((variant) => variant !== title);
}

function shorterTitles(title) {
  const words = title.split(/\s+/);
  return [1, 2].filter((count) => words.length - count >= 2).map((count) => words.slice(0, -count).join(' '));
}

// `search(titolo, anno)` e `searchSimilar()` danno i risultati di TMDB, `getRuntime(id)` i minuti.
async function findTitle({ title, year, type, runtime, isEpisode, search, searchSimilar, getRuntime }) {
  const { areTitlesSimilar, normalizeTitle } = await import('../../app/renderer/title-match.js');
  const wanted = Number(year) || 0;
  const isTv = type === 'tv';
  const titles = [title, ...titleVariants(title)];

  // 2 = stesso titolo, 1 = simile, 0 = diverso.
  const score = (item) => {
    const names = [item.title || item.name, item.original_title || item.original_name].filter((name) => normalizeTitle(name));
    const pairs = names.flatMap((name) => titles.map((own) => [own, name]));
    if (pairs.some(([a, b]) => normalizeTitle(a) === normalizeTitle(b))) {
      return 2;
    }
    return pairs.some(([a, b]) => areTitlesSimilar(a, b)) ? 1 : 0;
  };
  // Un film può uscire l'anno dopo; per una serie l'anno può essere quello della stagione.
  const isNear = (item) => {
    const gap = wanted - yearOf(item);
    return !wanted || (Boolean(yearOf(item)) && (isTv ? gap >= 0 : Math.abs(gap) <= 1));
  };

  async function pickByRuntime(items) {
    if (isTv || !runtime || items.length > MAX_CANDIDATES) {
      return null;
    }
    const minutes = await Promise.all(items.map((item) => getRuntime(item.id).catch(() => 0)));
    const matching = items.filter((_item, index) => minutes[index] && Math.abs(minutes[index] - runtime) <= RUNTIME_TOLERANCE);
    return matching.length === 1 ? matching[0] : null;
  }

  async function pick(items) {
    const near = items.filter(isNear);
    for (const level of [2, 1]) {
      let group = near.filter((item) => score(item) === level);
      const sameYear = group.filter((item) => yearOf(item) === wanted);
      group = sameYear.length ? sameYear : group;
      // Senza anno un titolo soltanto simile non basta, se ce ne sono altri.
      if (group.length === 1 && (level === 2 || wanted || items.length === 1)) {
        return { first: group[0] };
      }
      if (group.length) {
        const first = await pickByRuntime(group);
        if (first || (isTv && wanted)) {
          return { first: first || group[0] };
        }
        return { first: group[0], candidates: group.length > 1 ? group : near };
      }
    }
    return null;
  }

  let results = await search(title, year);
  if (wanted && !results.some((item) => isNear(item) && score(item))) {
    const known = new Set(results.map(({ id }) => id));
    results = [...results, ...(await search(title, '')).filter((item) => isNear(item) && !known.has(item.id))];
  }
  const picked = await pick(results);
  if (picked || results.length) {
    return picked || { first: results[0], candidates: results.length > 1 && !(isTv && wanted) ? results : [] };
  }

  for (const variant of titleVariants(title)) {
    const found = await pick(await search(variant, ''));
    if (found) {
      return found;
    }
  }
  // Un seguito numerato può avere un sottotitolo al posto del numero.
  const similar = await searchSimilar();
  const certain = wanted ? similar.filter((item) => Math.abs(wanted - yearOf(item)) <= 1 && score(item)) : [];
  if (certain.length === 1) {
    return { first: certain[0] };
  }
  const shorter = [];
  if (!similar.length) {
    for (const short of shorterTitles(title)) {
      const found = (await search(short, '')).filter((item) => isNear(item) && score(item));
      if (wanted && found.length === 1) {
        return { first: found[0] };
      }
      shorter.push(...found.filter(({ id }) => !shorter.some((item) => item.id === id)));
    }
  }
  // Di un episodio si riprova prima con il nome della cartella.
  return { first: null, candidates: isEpisode ? [] : [...similar, ...shorter] };
}

module.exports = { findTitle, titleVariants };
