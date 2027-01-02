// Titolo MKV per ogni file a partire da un modello con segnaposto:
//   {episodio}  S01E02 (o S01E02E03 per i multi-episodio)
//   {nome}      nome del file senza estensione
import { getPathBaseName, pad2, stripExtension } from './path-utils.js';

export function formatEpisodeToken({ season, episode, episodeEnd } = {}) {
  if (!pad2(season) || !pad2(episode)) {
    return '';
  }
  const end = pad2(episodeEnd);
  return `S${pad2(season)}E${pad2(episode)}${end ? `E${end}` : ''}`;
}

export function buildMkvTitle(template, filePath, episodeInfo) {
  const token = formatEpisodeToken(episodeInfo);
  const text = String(template || '');
  const missingEpisode = text.includes('{episodio}') && !token;
  const title = text
    .replaceAll('{episodio}', () => token)
    .replaceAll('{nome}', () => stripExtension(getPathBaseName(filePath)))
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–|·]+|[\s\-–|·]+$/g, '');
  return { title, missingEpisode };
}

// La struttura di tracce più comune: le modifiche alle tracce valgono solo per questi file.
export function pickReferenceLayout(files) {
  const counts = new Map();
  for (const file of files) {
    if (!file.error) {
      counts.set(file.layout, (counts.get(file.layout) || 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// Solo i campi cambiati rispetto al file di riferimento: gli altri restano come sono.
export function collectTrackEdits(original, edited) {
  return edited
    .map((track, index) => {
      const edit = { number: track.number };
      if (track.language.trim() !== original[index].language) {
        edit.language = track.language.trim();
      }
      if (track.name.trim() !== original[index].name) {
        edit.name = track.name.trim();
      }
      for (const flag of ['default', 'forced']) {
        if (track[flag] !== original[index][flag]) {
          edit[flag] = track[flag];
        }
      }
      if (track.source.trim()) {
        edit.source = track.source.trim();
      }
      return edit;
    })
    .filter((edit) => Object.keys(edit).length > 1);
}

// Gli indicatori già giusti nel file di riferimento possono essere sbagliati negli altri:
// toccato uno, ogni file riceve quelli che gli mancano.
export function collectFileEdits(fileTracks, original, edited, { alignFlags = false } = {}) {
  const edits = collectTrackEdits(original, edited);
  if (!alignFlags && !edits.some((edit) => 'default' in edit || 'forced' in edit)) {
    return edits;
  }
  return edited
    .map((track, index) => {
      const { default: _default, forced: _forced, ...edit } = edits.find((item) => item.number === track.number) || { number: track.number };
      for (const flag of ['default', 'forced']) {
        if (track[flag] !== fileTracks[index][flag]) {
          edit[flag] = track[flag];
        }
      }
      return edit;
    })
    .filter((edit) => Object.keys(edit).length > 1);
}
