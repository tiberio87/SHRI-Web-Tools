'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { assetUrl, download } = require('../docker/download-tool');
const { updateTool } = require('../docker/update-tool');

const hash = (text) => createHash('sha256').update(text).digest('hex');
const tool = {
  repository: 'gruppo/prova',
  version: '1.9.0',
  assets: { x64: { name: 'prova_{version}_x64.tar.gz', sha256: hash('uno') }, arm64: { name: 'prova-arm64.tar.gz', sha256: hash('due') } }
};
const release = (tag, x64, arm64, extra = {}) => ({
  tag_name: tag,
  assets: [
    { name: `prova_${tag.slice(1)}_x64.tar.gz`, digest: `sha256:${hash(x64)}` },
    { name: 'prova-arm64.tar.gz', digest: `sha256:${hash(arm64)}` }
  ],
  ...extra
});

test('i programmi dell\'immagine hanno versione e impronte per entrambe le architetture', () => {
  const folder = path.join(__dirname, '../docker/tools');
  for (const file of fs.readdirSync(folder)) {
    const item = JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'));
    for (const arch of ['x64', 'arm64']) {
      const { url, sha256 } = assetUrl(item, arch);
      assert.match(url, /^https:\/\/github\.com\/[\w-]+\/[\w-]+\/releases\/download\/v[\d.]+\/[\w.-]+\.tar\.gz$/);
      assert.match(sha256, /^[0-9a-f]{64}$/);
    }
  }
});

test('una versione più recente aggiorna numero e impronte', () => {
  const updated = updateTool(tool, release('v1.10.0', 'tre', 'quattro'));
  assert.equal(updated.version, '1.10.0');
  assert.equal(updated.assets.x64.sha256, hash('tre'));
  assert.equal(updated.assets.x64.name, 'prova_{version}_x64.tar.gz');
  assert.equal(updated.assets.arm64.sha256, hash('quattro'));
});

test('stessa versione o più vecchia: niente da fare', () => {
  assert.equal(updateTool(tool, release('v1.9.0', 'uno', 'due')), null);
  assert.equal(updateTool(tool, release('v1.8.0', 'x', 'y')), null);
});

test('release sospette o incomplete vengono rifiutate', () => {
  assert.throws(() => updateTool(tool, release('v1.9.0', 'altro', 'due')), /sostituiti/);
  assert.throws(() => updateTool(tool, release('v2.0.0', 'a', 'b', { prerelease: true })), /non riconosciuta/);
  assert.throws(() => updateTool(tool, release('v2.0.0;id', 'a', 'b')), /non riconosciuta/);
  const incomplete = release('v2.0.0', 'a', 'b');
  incomplete.assets.pop();
  assert.throws(() => updateTool(tool, incomplete), /manca prova-arm64/);
});

test('un file con impronta diversa non viene installato', async () => {
  const fetchImpl = async () => new Response('uno');
  assert.equal(String(await download(tool, 'x64', { fetchImpl })), 'uno');
  await assert.rejects(download(tool, 'arm64', { fetchImpl }), /Impronta diversa/);
  await assert.rejects(download(tool, 'ia32', { fetchImpl }), /non supportata/);
});
