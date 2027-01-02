export const normalizeTitle = (value) =>
  String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Due titoli dello stesso film: "Film 2" sul tracker e "Film - Il sottotitolo" su TMDB.
// `clean` toglie dal nome di una release ciò che non è titolo.
export function areTitlesSimilar(a, b, clean = String) {
  const [left, right] = [a, b].map((value) => normalizeTitle(clean(String(value || ''))));
  if (!left || !right) {
    return true;
  }
  const [shorter, longer] = [left.split(' '), right.split(' ')].sort((one, two) => one.length - two.length);
  // Uno dentro l'altro: una parola sola conta soltanto se è l'inizio del titolo.
  const inside = ` ${longer.join(' ')} `.indexOf(` ${shorter.join(' ')} `);
  if (inside === 0 || (inside > 0 && shorter.length > 1)) {
    return true;
  }
  const known = new Set(longer);
  const shared = shorter.filter((token) => known.has(token)).length;
  return shared / longer.length >= 0.5 || (shared >= 3 && shared / shorter.length >= 0.75);
}
