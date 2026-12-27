'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createPathGuard } = require('../server/paths');
const { createTextFile } = require('../server/services/text-file');
const { tempDir, write } = require('./helpers/temp');

test('testo da file: UTF-8, CP437 e limiti', async (t) => {
  const root = tempDir(t);
  write(root, { 'a.txt': 'Perché\r\nno', 'grande.txt': 'x'.repeat(300 * 1024), 'video.mkv': 'x', '../fuori.txt': 'segreto' });
  fs.writeFileSync(path.join(root, 'b.nfo'), Buffer.from([0xda, 0xc4, 0xbf, 0x20, 0x85]));
  fs.writeFileSync(path.join(root, 'c.txt'), Buffer.from([0x70, 0x69, 0xf9]));
  fs.symlinkSync(path.join(root, '../fuori.txt'), path.join(root, 'link.txt'));
  const read = createTextFile({ guard: createPathGuard([root]) });
  const text = async (name) => (await read({ path: path.join(root, name) })).text;
  assert.equal(await text('a.txt'), 'Perché\nno');
  assert.equal(await text('b.nfo'), '┌─┐ à');
  assert.equal(await text('c.txt'), 'più');
  await assert.rejects(text('grande.txt'), /256 KB/);
  await assert.rejects(text('video.mkv'), /\.txt o \.nfo/);
  await assert.rejects(text('link.txt'));
  await assert.rejects(text('../fuori.txt'));
});
