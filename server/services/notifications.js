'use strict';

// Avvisi su Telegram, Discord, ntfy e Pushover. Un servizio è attivo quando ha
// tutti i suoi dati. Un avviso non riuscito finisce nel log e non ferma nulla.
const { AppError } = require('../errors');
const { SECRET_PLACEHOLDER, SECRET_SETTING_KEYS } = require('../settings');

const TIMEOUT_MS = 10000;
const SITE = 'https://shareisland.org';

const json = (url, body, headers = {}) => [url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }];
const plain = ({ title, text, url }) => [title, text, url].filter(Boolean).join('\n');

const SERVICES = {
  telegram: {
    label: 'Telegram',
    needs: ['telegramToken', 'telegramChatId'],
    request: ({ telegramToken, telegramChatId }, message) => {
      if (!/^\d+:[\w-]+$/.test(telegramToken)) {
        throw new AppError(400, 'Il token del bot ha la forma 123456:ABC…');
      }
      return json(`https://api.telegram.org/bot${telegramToken}/sendMessage`, { chat_id: telegramChatId, text: plain(message) });
    },
    explain: (data) => data?.description
  },
  discord: {
    label: 'Discord',
    needs: ['discordWebhook'],
    request: ({ discordWebhook }, message) => {
      if (!/^https:\/\/(\w+\.)?discord(app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(discordWebhook)) {
        throw new AppError(400, 'Incolla l’indirizzo completo del webhook di Discord.');
      }
      return json(discordWebhook, { content: plain(message).slice(0, 2000), allowed_mentions: { parse: [] } });
    },
    explain: (data) => data?.message
  },
  ntfy: {
    label: 'ntfy',
    needs: ['ntfyServer', 'ntfyTopic'],
    request: ({ ntfyServer, ntfyTopic, ntfyToken }, { title, text, url, failed }) => {
      if (!/^https?:\/\/[^\s/]+/i.test(ntfyServer)) {
        throw new AppError(400, 'L’indirizzo di ntfy comincia con http:// o https://.');
      }
      return json(
        ntfyServer.replace(/\/*$/, '/'),
        { topic: ntfyTopic, title, message: text, tags: [failed ? 'x' : 'white_check_mark'], ...(url && { click: url }) },
        ntfyToken ? { authorization: `Bearer ${ntfyToken}` } : {}
      );
    },
    explain: (data) => data?.error
  },
  pushover: {
    label: 'Pushover',
    needs: ['pushoverUser', 'pushoverToken'],
    request: ({ pushoverUser, pushoverToken }, { title, text, url }) =>
      json('https://api.pushover.net/1/messages.json', { user: pushoverUser, token: pushoverToken, title, message: text.slice(0, 1024), ...(url && { url }) }),
    explain: (data) => data?.errors?.join(', ')
  }
};

function createNotifications({ settings, log = console }) {
  // Valori salvati, sostituiti da quelli della pagina quando si prova prima di salvare.
  function readConfig(typed = {}) {
    const stored = settings.getPublic();
    const names = Object.values(SERVICES).flatMap(({ needs }) => needs).concat('ntfyToken');
    return Object.fromEntries(names.map((name) => {
      const value = typeof typed[name] === 'string' ? typed[name].trim() : undefined;
      if (SECRET_SETTING_KEYS.includes(name)) {
        return [name, value === undefined || value === SECRET_PLACEHOLDER ? settings.getSecret(name) : value];
      }
      return [name, value ?? stored[name]];
    }));
  }

  const isReady = ({ needs }, config) => needs.every((name) => config[name]);

  async function deliver(service, config, message) {
    try {
      const [url, options] = service.request(config, message);
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.ok) {
        return { ok: true };
      }
      const reason = service.explain(await response.json().catch(() => null));
      return { ok: false, error: `HTTP ${response.status}${typeof reason === 'string' && reason ? `: ${reason}` : ''}` };
    } catch (error) {
      if (error instanceof AppError) {
        return { ok: false, error: error.message };
      }
      // Mai l'indirizzo: quello di Telegram e Discord contiene la chiave.
      return { ok: false, error: error.name === 'TimeoutError' ? 'Nessuna risposta in tempo.' : `Non raggiungibile${error.cause?.code ? `: ${error.cause.code}` : '.'}` };
    }
  }

  async function send(message) {
    const { notifySuccess, notifyFailure } = settings.getPublic();
    if (!(message.failed ? notifyFailure : notifySuccess)) {
      return;
    }
    const config = readConfig();
    await Promise.all(Object.values(SERVICES).filter((service) => isReady(service, config)).map(async (service) => {
      const result = await deliver(service, config, message);
      if (!result.ok) {
        log.error(`[notifiche] ${service.label}: ${result.error}`);
      }
    }));
  }

  async function test({ service: name, values }) {
    const service = Object.hasOwn(SERVICES, name) && SERVICES[name];
    if (!service) {
      throw new AppError(400, 'Servizio non supportato.');
    }
    const config = readConfig(values || {});
    if (!isReady(service, config)) {
      return { ok: false, error: 'Compila prima tutti i campi.' };
    }
    return deliver(service, config, { title: 'SHRI Web Tools', text: 'Le notifiche funzionano.' });
  }

  function uploadDone(name, result) {
    return send(result.ok
      ? { title: 'Upload completato', text: name, url: result.torrentId ? `${SITE}/torrents/${result.torrentId}` : '' }
      : { failed: true, title: 'Upload non riuscito', text: [name, result.error, result.details].filter(Boolean).join('\n') });
  }

  return { send, test, uploadDone };
}

module.exports = { createNotifications };
