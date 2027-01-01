'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createNotifications } = require('../server/services/notifications');
const { createSettings, SECRET_PLACEHOLDER } = require('../server/settings');
const { fakeNet } = require('./helpers/fake-net');
const { tempDir } = require('./helpers/temp');

const ALL = {
  telegramToken: '123:abc', telegramChatId: '55',
  discordWebhook: 'https://discord.com/api/webhooks/9/segreto',
  ntfyTopic: 'argomento', ntfyToken: 'tk_x',
  pushoverUser: 'utente', pushoverToken: 'app'
};

function setup(t, routes, values = ALL) {
  const errors = [];
  const settings = createSettings({ dataDir: tempDir(t, 'data'), secretKey: '', fixed: {} });
  settings.update(values);
  const calls = fakeNet(t, routes);
  return { settings, calls, errors, notifications: createNotifications({ settings, log: { error: (text) => errors.push(text) } }) };
}

const yes = { telegram: () => ({}), discord: () => ({}), ntfy: () => ({}), pushover: () => ({}) };

test('notifiche: ogni servizio riceve il suo formato', async (t) => {
  const { notifications, calls } = setup(t, yes);
  await notifications.uploadDone('Film 2020', { ok: true, torrentId: '77' });
  const sent = Object.fromEntries(calls.map(({ url, options }) => [new URL(url).host, { url, body: JSON.parse(options.body), headers: options.headers }]));
  assert.equal(sent['api.telegram.org'].url, 'https://api.telegram.org/bot123:abc/sendMessage');
  assert.deepEqual(sent['api.telegram.org'].body, { chat_id: '55', text: 'Upload completato\nFilm 2020\nhttps://shareisland.org/torrents/77' });
  assert.deepEqual(sent['discord.com'].body.allowed_mentions, { parse: [] });
  assert.equal(sent['ntfy.sh'].url, 'https://ntfy.sh/');
  assert.equal(sent['ntfy.sh'].body.topic, 'argomento');
  assert.equal(sent['ntfy.sh'].headers.authorization, 'Bearer tk_x');
  assert.equal(sent['api.pushover.net'].body.url, 'https://shareisland.org/torrents/77');
});

test('notifiche: solo i servizi compilati e gli esiti scelti', async (t) => {
  const { notifications, calls, settings } = setup(t, yes, { ntfyTopic: 'argomento', telegramToken: '123:abc' });
  await notifications.uploadDone('Film', { ok: false, error: 'Validation Error.', details: 'name: già usato' });
  assert.equal(calls.length, 1, 'a Telegram manca la chat');
  assert.equal(JSON.parse(calls[0].options.body).message, 'Film\nValidation Error.\nname: già usato');
  settings.update({ notifyFailure: false });
  await notifications.uploadDone('Film', { ok: false });
  assert.equal(calls.length, 1);
});

test('notifiche: un errore non si propaga e non scrive le chiavi nel log', async (t) => {
  const { notifications, errors } = setup(t, {
    ...yes,
    telegram: () => new Response(JSON.stringify({ description: 'Unauthorized' }), { status: 401 }),
    discord: () => { throw new TypeError('fetch failed https://discord.com/api/webhooks/9/segreto'); }
  });
  await notifications.uploadDone('Film', { ok: true });
  assert.equal(errors.length, 2);
  assert.match(errors.join(), /Telegram: HTTP 401: Unauthorized/);
  assert.ok(!/segreto|123:abc/.test(errors.join()));
});

test('notifiche: la prova usa i valori scritti e il segreto salvato', async (t) => {
  const { notifications, calls } = setup(t, yes);
  assert.deepEqual(await notifications.test({ service: 'telegram', values: { telegramToken: SECRET_PLACEHOLDER, telegramChatId: '99' } }), { ok: true });
  assert.match(calls[0].url, /bot123:abc/);
  assert.equal(JSON.parse(calls[0].options.body).chat_id, '99');
  assert.equal((await notifications.test({ service: 'telegram', values: { telegramToken: '' } })).ok, false);
  assert.match((await notifications.test({ service: 'discord', values: { discordWebhook: 'https://altrove.test/x' } })).error, /webhook/);
  await assert.rejects(notifications.test({ service: 'altro' }), { status: 400 });
  assert.equal(calls.length, 1);
});
