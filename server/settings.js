'use strict';

// Impostazioni in settings.json e segreti cifrati in secrets.json.
// Il browser riceve i segreti solo come segnaposto.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { AppError } = require('./errors');
const { readJson, writeJson } = require('./json-file');

const SECRET_PLACEHOLDER = '••••••••';

const SECRET_SETTING_KEYS = [
  'omdbKey',
  'tmdbKey',
  'tvdbKey',
  'imgbbKey',
  'ptscreensKey',
  'onlyimageKey',
  'unit3dApiKey',
  'qbitPassword',
  'transmissionPassword',
  'radarrApiKey',
  'sonarrApiKey',
  'torrentPasskey',
  'telegramToken',
  'discordWebhook',
  'ntfyToken',
  'pushoverUser',
  'pushoverToken'
];

const DEFAULT_SETTINGS = {
  preferredLanguage: 'it-IT',
  serviceList: '',
  tagList: '',
  autoTagDetect: true,
  autoNoGroupTag: true,
  renameLangInFolders: true,
  renameLangInFiles: true,
  renameOmitNoGroupInPaths: false,
  askRename: true,
  torrentMkbrrWorkers: 1,
  screenshotsCount: 6,
  screenshotCutoff: 4,
  screenshotScalePar: false,
  screenshotScaleDvd: true,
  screenshotFfmpegLimit: true,
  screenshotProcesses: 1,
  screenshotCompression: 6,
  screenshotDvdTimeout: 1800,
  screenshotTonemap: true,
  screenshotLibplacebo: true,
  screenshotFfmpegIsGood: false,
  screenshotFfmpegWarmup: false,
  screenshotAlgorithm: 'mobius',
  screenshotDesat: 10,
  overlayEnabled: false,
  overlayTextSize: 18,
  overlayAlign: 'left',
  overlayLayout: 'stacked',
  overlayFrameNumber: false,
  overlayFrameType: false,
  overlayTimestamp: false,
  overlayTonemapped: false,
  dvdMenusAuto: true,
  dvdMenusMax: 6,
  imageHosts: 'ptscreens',
  imageUploadConcurrency: 0,
  imageUploadDelay: 0,
  imageUploadMin: 3,
  unit3dAnonymous: false,
  unit3dPersonalRelease: false,
  unit3dModQueue: false,
  unit3dInternal: false,
  unit3dRefundable: false,
  unit3dDoubleup: false,
  unit3dFree: 0,
  torrentMaxPieceMiB: 0,
  qbitTag: '',
  unit3dCategoryOverrides: '',
  unit3dTypeOverrides: '',
  unit3dResolutionOverrides: '',
  torrentClient: 'qbit',
  qbitHost: '',
  qbitPort: '',
  qbitUsername: '',
  qbitHttps: false,
  qbitAllowSelfSigned: false,
  qbitSavePath: '',
  qbitCategories: '',
  qbitAutoStart: true,
  qbitSkipChecking: true,
  qbitPathMappings: [],
  transmissionHost: '',
  transmissionPort: '',
  transmissionUsername: '',
  transmissionHttps: false,
  transmissionSavePath: '',
  transmissionAutoStart: true,
  transmissionPathMappings: [],
  radarrEnabled: false,
  radarrUrl: '',
  radarrPathMappings: [],
  radarrCategory: 'radarr',
  sonarrEnabled: false,
  sonarrUrl: '',
  sonarrPathMappings: [],
  sonarrCategory: 'tv-sonarr',
  arrAfterUpload: false,
  clientAfterUpload: false,
  notifySuccess: true,
  notifyFailure: true,
  telegramChatId: '',
  ntfyServer: 'https://ntfy.sh',
  ntfyTopic: '',
  mkvTaggerEncoder: 'SHRI'
};

// Valori decisi dal server: il client li legge ma non può cambiarli.
const FIXED_SETTINGS = {
  unit3dBaseUrl: 'https://shareisland.org',
  torrentAnnounceUrl: ''
};

function encryptSecret(text, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return ['aesgcm', iv, cipher.getAuthTag(), encrypted]
    .map((part) => (Buffer.isBuffer(part) ? part.toString('base64') : part))
    .join(':');
}

function decryptSecret(value, key) {
  const [scheme, iv, tag, data] = String(value).split(':');
  if (scheme !== 'aesgcm') {
    throw new Error('formato non supportato');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return decipher.update(Buffer.from(data, 'base64'), undefined, 'utf8') + decipher.final('utf8');
}

function isValidValue(value, fallback) {
  if (Array.isArray(fallback)) {
    return (
      Array.isArray(value) &&
      value.length <= 100 &&
      value.every((item) => typeof item?.local === 'string' && typeof item?.remote === 'string')
    );
  }
  if (typeof fallback === 'number') {
    return Number.isFinite(value);
  }
  return typeof value === typeof fallback && (typeof value !== 'string' || value.length <= 20000);
}

// Fino alla 6.4 gli host immagini erano due: preferito e riserva.
function upgrade({ imageHostPrimary, imageHostFallback, ...stored }) {
  if (imageHostPrimary && !stored.imageHosts) {
    stored.imageHosts = [...new Set([imageHostPrimary, imageHostFallback])].filter(Boolean).join(',');
  }
  return stored;
}

// `fixed`: altri valori in sola lettura, noti solo all'avvio (programmi e cartelle).
function createSettings({ dataDir, secretKey, fixed = {}, log = console }) {
  const settingsPath = path.join(dataDir, 'settings.json');
  const secretsPath = path.join(dataDir, 'secrets.json');
  const keyFromEnv = secretKey ? crypto.createHash('sha256').update(secretKey).digest() : null;

  function loadKey() {
    if (keyFromEnv) {
      return keyFromEnv;
    }
    const keyPath = path.join(dataDir, '.secret-key');
    if (!fs.existsSync(keyPath)) {
      fs.writeFileSync(keyPath, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' });
    }
    return fs.readFileSync(keyPath);
  }

  const key = loadKey();
  let settings = { ...DEFAULT_SETTINGS, ...upgrade(readJson(settingsPath) || {}) };
  let secrets = {};

  function decryptAll(stored, withKey, source) {
    const result = {};
    for (const name of SECRET_SETTING_KEYS) {
      if (!stored[name]) {
        continue;
      }
      try {
        result[name] = decryptSecret(stored[name], withKey);
      } catch {
        log.warn(`[impostazioni] ${source}: "${name}" non decifrabile, va reinserita.`);
      }
    }
    return result;
  }

  function writeSecrets() {
    writeJson(
      secretsPath,
      Object.fromEntries(Object.entries(secrets).map(([name, value]) => [name, encryptSecret(value, key)]))
    );
  }

  // La versione Electron in Docker salvava i segreti in /data/.config/shri-tools.
  function importLegacySecrets() {
    const legacyDir = path.join(dataDir, '.config', 'shri-tools');
    const stored = readJson(path.join(legacyDir, 'secrets.json'));
    if (!stored) {
      return;
    }
    const legacyKeyPath = path.join(legacyDir, '.secret-key');
    const legacyKey = keyFromEnv || (fs.existsSync(legacyKeyPath) ? fs.readFileSync(legacyKeyPath) : null);
    secrets = decryptAll(stored, legacyKey, 'importazione dalla versione Electron');
    writeSecrets();
    log.info(`[impostazioni] importate ${Object.keys(secrets).length} chiavi dalla versione Electron.`);
  }

  const storedSecrets = readJson(secretsPath);
  if (storedSecrets) {
    secrets = decryptAll(storedSecrets, key, 'secrets.json');
  } else {
    try {
      importLegacySecrets();
    } catch (error) {
      log.warn(`[impostazioni] chiavi della versione Electron non importate: ${error.message}`);
    }
  }

  function getPublic() {
    const masked = Object.fromEntries(
      SECRET_SETTING_KEYS.map((name) => [name, secrets[name] ? SECRET_PLACEHOLDER : ''])
    );
    return { ...settings, ...masked, ...FIXED_SETTINGS, ...fixed };
  }

  // Aggiornamento parziale: le chiavi assenti restano come sono.
  // Segreti: segnaposto = invariato, vuoto = cancella, altro = nuovo valore.
  function update(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new AppError(400, 'Impostazioni non valide.');
    }
    const nextSettings = { ...settings };
    const nextSecrets = { ...secrets };
    for (const [name, value] of Object.entries(patch)) {
      if (SECRET_SETTING_KEYS.includes(name)) {
        if (typeof value !== 'string' || value.length > 4096) {
          throw new AppError(400, `Valore non valido per "${name}".`);
        }
        const text = value.trim();
        if (text === SECRET_PLACEHOLDER) {
          continue;
        }
        if (text.includes('•')) {
          throw new AppError(400, `"${name}": cancella il segnaposto e incolla la chiave completa.`);
        }
        if (text) {
          nextSecrets[name] = text;
        } else {
          delete nextSecrets[name];
        }
      } else if (Object.hasOwn(DEFAULT_SETTINGS, name)) {
        if (!isValidValue(value, DEFAULT_SETTINGS[name])) {
          throw new AppError(400, `Valore non valido per "${name}".`);
        }
        nextSettings[name] = Array.isArray(value)
          ? value.map(({ local, remote }) => ({ local, remote }))
          : value;
      }
    }
    settings = nextSettings;
    secrets = nextSecrets;
    writeJson(settingsPath, settings);
    writeSecrets();
    return getPublic();
  }

  return {
    getPublic,
    update,
    getSecret: (name) => secrets[name] || '',
    encrypt: (text) => encryptSecret(text, key),
    decrypt: (value) => decryptSecret(value, key)
  };
}

module.exports = { createSettings, DEFAULT_SETTINGS, SECRET_PLACEHOLDER, SECRET_SETTING_KEYS };
