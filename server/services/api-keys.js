'use strict';

// Verifica delle chiavi dalle impostazioni.
const { AppError } = require('../errors');
const { SECRET_PLACEHOLDER } = require('../settings');
const { verifyImageHostKey } = require('./image-hosts');
const { verifyMetadataKey } = require('./metadata');

const UNIT3D_URL = 'https://shareisland.org';
const SETTING_BY_SERVICE = {
  omdb: 'omdbKey',
  tmdb: 'tmdbKey',
  tvdb: 'tvdbKey',
  imgbb: 'imgbbKey',
  ptscreens: 'ptscreensKey',
  onlyimage: 'onlyimageKey',
  unit3d: 'unit3dApiKey'
};

async function verifyUnit3dKey(apiKey) {
  const response = await fetch(`${UNIT3D_URL}/api/user`, {
    headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
}

const verifiers = { ...verifyMetadataKey, ...verifyImageHostKey, unit3d: verifyUnit3dKey };

function createApiKeys({ getSecret }) {
  async function verify({ service, apiKey }) {
    if (!Object.hasOwn(SETTING_BY_SERVICE, service) || typeof apiKey !== 'string') {
      throw new AppError(400, 'Servizio non supportato.');
    }
    // Il segnaposto indica la chiave già salvata, che il browser non conosce.
    const key = apiKey === SECRET_PLACEHOLDER ? getSecret(SETTING_BY_SERVICE[service]) : apiKey.trim();
    if (!key) {
      return { ok: false, error: 'Chiave mancante.' };
    }
    try {
      await verifiers[service](key);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }
  return { verify };
}

module.exports = { createApiKeys };
