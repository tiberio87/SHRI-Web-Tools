// Edizione, Hybrid, 3D, repack e servizio letti dal nome della release. Si guarda
// solo la parte tecnica, dopo il titolo: "Mad Max" non è il servizio MAX e un
// episodio intitolato "Extended" non è un'edizione.
import { LANG_MAP } from './constants.js';
import { findReleaseYear, RELEASE_INFO_RE } from './metadata.js';

const LANGUAGE_RE = new RegExp(`\\b(?:${[...new Set(Object.values(LANG_MAP)), 'FRE', 'MULTI'].join('|')})\\b`);
const EPISODE_RE = /\bS\d{1,2}[ -]?E\d{1,3}|\b\d{1,2}x\d{1,3}\b/i;
const SEASON_RE = /\bS\d{1,2}\b/i;

// Nomi come nella regola 9.5.6 e nella Guida ai tag, distributori compresi. L'ordine conta: le voci più specifiche vengono prima.
const EDITIONS = [
  [/\b(\d+(?:st|nd|rd|th) )?anniversary(?: edition)?\b/i, (match) => `${match[1] || ''}Anniversary`],
  [/\bdirector'?s? (?:cut|edition)\b/i, "Director's Cut"],
  [/\bDC\b/, "Director's Cut"],
  [/\bcollector'?s?(?: edition| cut)\b/i, "Collector's Edition"],
  [/\bspecial edition\b/i, 'Special Edition'],
  [/\blimited edition\b/i, 'Limited Edition'],
  [/\bultimate(?: edition| cut)\b/i, 'Ultimate Edition'],
  [/\bfinal cut\b/i, 'Final Cut'],
  [/\btheatrical(?: cut| edition)?\b/i, 'Theatrical Cut'],
  [/\bextended(?: cut| edition)?\b/i, 'Extended'],
  [/\bunrated(?: cut| edition)?\b/i, 'Unrated'],
  [/\buncut\b/i, 'Uncut'],
  [/\bopen matte\b/i, 'Open Matte'],
  [/\b4k remaster(?:ed)?\b/i, '4K Remaster'],
  [/\b4k restor(?:ation|ed)\b/i, '4K Restoration'],
  [/\bremastered\b/i, 'Remastered'],
  [/\brestored\b/i, 'Restored'],
  [/\bimax\b/i, 'IMAX'],
  [/\bworkprint\b/i, 'Workprint'],
  [/\b2in1\b/i, '2in1'],
  [/\bextras\b/i, 'Extras'],
  [/\bcriterion(?: collection)?\b/i, 'Criterion Collection'],
  [/\bmasters of cinema\b|\bMoC\b/i, 'Masters of Cinema'],
  [/\bwarner archive(?: collection)?\b/i, 'Warner Archive Collection']
];

// "Episodio 5" e "TBA" non sono titoli: ripeterebbero SxxExx.
export function cleanEpisodeName(name) {
  const text = String(name || '').trim();
  return /^(?:(?:episod(?:e|io)|puntata|ep\.?|capitolo|chapter) ?\d+|tb[ad])$/i.test(text) ? '' : text;
}

function getReleasePart(rawName) {
  const name = String(rawName || '').replace(/-[^-\s.]+$/, '').replace(/[._]+/g, ' ');
  const episode = name.match(EPISODE_RE);
  if (episode) {
    // Dopo SxxExx può esserci il titolo dell'episodio: si parte dalla lingua o dalla risoluzione.
    const rest = name.slice(episode.index + episode[0].length);
    const starts = [rest.search(LANGUAGE_RE), rest.search(RELEASE_INFO_RE)].filter((index) => index >= 0);
    return starts.length ? rest.slice(Math.min(...starts)) : '';
  }
  const season = name.match(SEASON_RE);
  if (season) {
    return name.slice(season.index + season[0].length);
  }
  const year = findReleaseYear(name);
  const start = year.index >= 0 ? year.index + 4 : name.search(RELEASE_INFO_RE);
  return start >= 0 ? name.slice(start) : '';
}

export function detectNameTags(name) {
  let part = getReleasePart(name);
  const editions = [];
  for (const [pattern, label] of EDITIONS) {
    const match = part.match(pattern);
    if (match) {
      editions.push({ index: match.index, label: typeof label === 'function' ? label(match) : label });
      part = part.replace(pattern, ' '.repeat(match[0].length));
    }
  }
  const repack = part.match(/\b(RERIP|PROPER|REPACK)\d?\b/i);
  return {
    edition: editions.sort((a, b) => a.index - b.index).map(({ label }) => label).join(' '),
    hybrid: /\bhybrid\b/i.test(part),
    is3d: /\b3D\b/i.test(part),
    repack: repack ? repack[1].toUpperCase() : ''
  };
}

// Il servizio sta subito prima di WEB-DL/WEBRip, oppure almeno dopo la risoluzione.
// Altrove vale solo se scritto identico ("NF", non "nf").
export function detectService(name, codes) {
  const part = getReleasePart(name);
  const list = codes.filter(Boolean).map((code) => [code, code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')]);
  const find = (text, build) => list.find(([, escaped]) => build(escaped).test(text))?.[0] || '';
  const resolution = part.search(/\b\d{3,4}[pi]\b/i);
  return (
    find(part, (code) => new RegExp(`(?:^|\\s)${code}[\\s-]+(?:WEB|DL ?MUX)`, 'i')) ||
    find(resolution >= 0 ? part.slice(resolution) : '', (code) => new RegExp(`\\b${code}\\b`, 'i')) ||
    find(part, (code) => new RegExp(`\\b${code}\\b`))
  );
}
