import test from 'node:test';
import assert from 'node:assert/strict';
import { GROUPS, OPTIONS, filterOptions, overrideSettings } from '../app/renderer/upload-options.js';
import { createSettings } from '../server/settings.js';
import { tempDir } from './helpers/temp.js';

const ids = (options) => options.map(({ id }) => id);

test('opzioni: elenco coerente e predefiniti che il server accetta', (t) => {
  assert.equal(new Set(ids(OPTIONS)).size, OPTIONS.length);
  const defaults = createSettings({ dataDir: tempDir(t) }).getPublic();
  for (const option of OPTIONS) {
    assert.ok(GROUPS.some(({ id }) => id === option.group), option.id);
    assert.ok(!option.saved || option.saved in defaults, `impostazione sconosciuta: ${option.saved}`);
    assert.ok(!(option.saved && option.file), `${option.id}: o predefinita o per il solo file`);
  }
});

test('opzioni: filtro per tipo e ricerca', () => {
  assert.ok(ids(filterOptions(OPTIONS, { media: 'disco' })).includes('menusDir'));
  const film = ids(filterOptions(OPTIONS, { media: 'film' }));
  assert.ok(film.includes('anonymous') && !film.includes('menusDir') && !film.includes('noSeason'));
  const active = filterOptions(OPTIONS, { media: 'film', isActive: ({ id }) => id === 'noSeason' });
  assert.ok(ids(active).includes('noSeason'), 'una voce attiva non si nasconde');
  assert.deepEqual(ids(filterOptions(OPTIONS, { query: '--no-year', media: 'disco' })), ['noYear']);
  assert.deepEqual(ids(filterOptions(OPTIONS, { query: "togli l'edizione" })), ['noEdition']);
});

test("opzioni: numero e host valgono solo per l'upload, con la riserva sull'altro host", () => {
  const settings = { screenshotsCount: 6, imageHostPrimary: 'imgbb', imageHostFallback: 'ptscreens' };
  assert.deepEqual(overrideSettings(settings, { screens: '', imageHost: '' }), settings);
  assert.deepEqual(overrideSettings(settings, { screens: 40, imageHost: 'ptscreens' }), {
    screenshotsCount: 12,
    imageHostPrimary: 'ptscreens',
    imageHostFallback: 'imgbb'
  });
  assert.equal(settings.screenshotsCount, 6);
});
