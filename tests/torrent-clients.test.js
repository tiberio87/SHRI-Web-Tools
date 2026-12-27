'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { createJobs } = require('../server/services/jobs');
const { buildBaseUrl, createTorrentClients } = require('../server/services/torrent-clients');
const { SECRET_PLACEHOLDER } = require('../server/settings');
const { tempDir, write } = require('./helpers/temp');

// Client torrent finto su una porta locale.
async function fakeClient(t, handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const item = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() };
      requests.push(item);
      handler(item, res);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { port: String(server.address().port), requests };
}

function setup(t, values) {
  const outputDir = tempDir(t, 'jobs');
  write(outputDir, { 'Film/Film.torrent': 'd4:infoe' });
  const settings = { getPublic: () => ({ ...values, qbitPassword: SECRET_PLACEHOLDER }), getSecret: () => 'segreta' };
  const clients = createTorrentClients({ settings, jobs: createJobs({ outputDir }) });
  return { clients, torrentPath: path.join(outputDir, 'Film/Film.torrent') };
}

const field = (body, name) => body.match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`))?.[1];

function qbitHandler(webapi, add = 'Ok.') {
  return ({ url, body }, res) => {
    if (url.endsWith('/auth/login')) {
      const ok = new URLSearchParams(body).get('password') === 'segreta';
      if (ok) {
        res.setHeader('Set-Cookie', 'SID=abc; HttpOnly');
      }
      return res.end(ok ? 'Ok.' : 'Fails.');
    }
    res.end(url.endsWith('/webapiVersion') ? webapi : url.endsWith('/version') ? 'v5.1.0' : add);
  };
}

test('qBittorrent: invio con percorso, categoria, pausa e controllo saltato', async (t) => {
  for (const [webapi, name] of [['2.11.0', 'skip_checking'], ['2.16.0', 'seedMode']]) {
    const { port, requests } = await fakeClient(t, qbitHandler(webapi));
    const { clients, torrentPath } = setup(t, { torrentClient: 'qbit', qbitHost: '127.0.0.1', qbitPort: port, qbitUsername: 'admin', qbitAutoStart: false, qbitSkipChecking: true });
    const result = await clients.add({ torrentPath, savePath: '/mnt/film', category: 'Film', tag: 'shri, 1080p' });
    assert.equal(result.ok, true, result.error);
    const { headers, body } = requests.at(-1);
    assert.equal(headers.cookie, 'SID=abc');
    assert.equal(field(body, 'savepath'), '/mnt/film');
    assert.equal(field(body, 'category'), 'Film');
    assert.equal(field(body, 'tags'), 'shri, 1080p');
    assert.equal(field(body, 'paused'), 'true');
    assert.equal(field(body, 'stopped'), 'true');
    assert.equal(field(body, name), 'true');
    assert.ok(body.includes('filename="Film.torrent"') && body.includes('d4:infoe'));
  }
});

test('qBittorrent: errori comprensibili e test con password salvata', async (t) => {
  const { port, requests } = await fakeClient(t, qbitHandler('2.11.0', 'Fails.'));
  const { clients, torrentPath } = setup(t, { torrentClient: 'qbit', qbitHost: '127.0.0.1', qbitPort: port, qbitUsername: 'admin' });
  assert.match((await clients.add({ torrentPath, savePath: '/x' })).error, /già presente/);
  const base = { client: 'qbit', host: '127.0.0.1', port, username: 'admin' };
  assert.deepEqual(await clients.test({ ...base, password: SECRET_PLACEHOLDER }), { ok: true, version: '5.1.0' });
  assert.equal((await clients.test({ ...base, password: 'sbagliata' })).error, 'Username o password errati.');
  assert.ok(requests.length);
  assert.match((await clients.test({ ...base, port: '1', password: 'x' })).error, /non è raggiungibile/);
});

test('Transmission: sessione, credenziali e invio', async (t) => {
  const { port, requests } = await fakeClient(t, ({ headers, body }, res) => {
    if (headers['x-transmission-session-id'] !== 'sessione') {
      res.writeHead(409, { 'X-Transmission-Session-Id': 'sessione' });
      return res.end();
    }
    const { method } = JSON.parse(body);
    res.end(JSON.stringify({ result: 'success', arguments: method === 'session-get' ? { version: '4.0.6' } : { 'torrent-added': { id: 1 } } }));
  });
  const { clients, torrentPath } = setup(t, { torrentClient: 'transmission', transmissionHost: '127.0.0.1', transmissionPort: port, transmissionUsername: 'u', transmissionAutoStart: true });
  assert.equal((await clients.add({ torrentPath, savePath: '/data/film' })).ok, true);
  const { url, headers, body } = requests.at(-1);
  assert.equal(url, '/transmission/rpc');
  assert.equal(headers.authorization, `Basic ${Buffer.from('u:segreta').toString('base64')}`);
  assert.deepEqual(JSON.parse(body).arguments, { metainfo: Buffer.from('d4:infoe').toString('base64'), 'download-dir': '/data/film', paused: false });
  assert.equal((await clients.test({ client: 'transmission', host: '127.0.0.1', port, username: 'u', password: 'p' })).version, '4.0.6');
});

test('client: indirizzi e percorsi', async (t) => {
  assert.equal(buildBaseUrl('nas', '8080', false), 'http://nas:8080');
  assert.equal(buildBaseUrl('nas:9000', '8080', true), 'https://nas:9000');
  assert.equal(buildBaseUrl('https://nas.test/qbit/', '', false), 'https://nas.test/qbit');
  assert.equal(buildBaseUrl('https://nas.test/qbit', '444', false), 'https://nas.test:444/qbit');
  assert.throws(() => buildBaseUrl('', '1', false), { status: 400 });
  const { clients } = setup(t, { torrentClient: 'qbit', qbitHost: 'x' });
  await assert.rejects(clients.add({ torrentPath: '/etc/passwd', savePath: '/x' }), { status: 403 });
});
