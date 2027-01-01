import test from 'node:test';
import assert from 'node:assert/strict';
import { searchSettings } from '../app/renderer/settings-search.js';
import { formatWhen } from '../app/renderer/scheduled-uploads.js';
import { checkDescriptionSize, getUploadOutcome } from '../app/renderer/upload-summary.js';

const ITEMS = [
  { label: 'Indirizzo', page: 'Radarr e Sonarr', card: 'Radarr', hint: 'http://radarr:7878' },
  { label: 'Qualità', page: 'Screenshot', card: 'Immagine', hint: 'Anche per radarr' },
  { label: 'Attiva l’invio a Radarr', page: 'Radarr e Sonarr', card: 'Radarr', hint: '' }
];
const names = (query) => searchSettings(ITEMS, query).map(({ label }) => label);

test('ricerca impostazioni: accenti, più parole, prima chi l’ha nel nome', () => {
  assert.deepEqual(names('qualita'), ['Qualità']);
  assert.deepEqual(names('RADARR'), ['Attiva l’invio a Radarr', 'Indirizzo', 'Qualità']);
  assert.deepEqual(names('radarr indirizzo'), ['Indirizzo']);
  assert.deepEqual(names("l'invio"), ['Attiva l’invio a Radarr']);
  assert.deepEqual(names('  '), []);
  assert.deepEqual(names('assente'), []);
});

test('orario scritto in modo leggibile', () => {
  const now = new Date(2027, 0, 1, 12, 0).getTime();
  assert.equal(formatWhen(new Date(2027, 0, 1, 18, 5).getTime(), now), 'oggi alle 18:05');
  assert.equal(formatWhen(new Date(2027, 0, 2, 0, 30).getTime(), now), 'domani alle 00:30');
  assert.equal(formatWhen(new Date(2027, 0, 4, 9, 0).getTime(), now), 'lunedì 4 gennaio alle 09:00');
});

test('descrizione: il limite del tracker è in byte, non in lettere', () => {
  assert.deepEqual(checkDescriptionSize('a'.repeat(65535)), []);
  assert.match(checkDescriptionSize('à'.repeat(40000))[0].text, /80\.000 byte su 65\.535/);
});

test('riepilogo: upload programmato', () => {
  const done = getUploadOutcome({ upload: 'scheduled', when: 'oggi alle 18:00' });
  assert.equal(done.steps[0].text, 'Parte oggi alle 18:00');
  assert.equal(done.close, 'Chiudi');
  assert.equal(getUploadOutcome({ upload: 'failed', when: 'oggi alle 18:00', error: 'x' }).title, 'Upload non programmato');
});
