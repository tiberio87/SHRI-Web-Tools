'use strict';

// Configurazione da variabili d'ambiente, validata all'avvio.
const fs = require('fs');
const path = require('path');
const { isInside } = require('./paths');

const MIN_PASSWORD_LENGTH = 8;

function readPassword(env) {
  if (env.SHRI_PASSWORD_FILE) {
    try {
      return fs.readFileSync(env.SHRI_PASSWORD_FILE, 'utf8').replace(/\r?\n$/, '');
    } catch (error) {
      throw new Error(`Impossibile leggere SHRI_PASSWORD_FILE: ${error.message}`);
    }
  }
  return env.SHRI_PASSWORD || '';
}

function readRoots(env, dataDir) {
  const configured = String(env.SHRI_MEDIA_DIRS || '/media').split(':').map((item) => item.trim()).filter(Boolean);
  const roots = [];
  for (const dir of configured) {
    if (!path.isAbsolute(dir)) {
      throw new Error(`SHRI_MEDIA_DIRS: "${dir}" deve essere un percorso assoluto.`);
    }
    let real;
    try {
      real = fs.realpathSync(dir);
      if (!fs.statSync(real).isDirectory()) {
        throw new Error('non è una cartella');
      }
    } catch (error) {
      throw new Error(`SHRI_MEDIA_DIRS: "${dir}" non utilizzabile (${error.message}).`);
    }
    // Le credenziali cifrate e la loro chiave non devono essere raggiungibili dall'esploratore.
    if (isInside(real, dataDir) || isInside(dataDir, real)) {
      throw new Error(`SHRI_MEDIA_DIRS: "${dir}" non può contenere la cartella dati (${dataDir}) né starci dentro.`);
    }
    if (!roots.includes(real)) {
      roots.push(real);
    }
  }
  if (!roots.length) {
    throw new Error('SHRI_MEDIA_DIRS non contiene cartelle.');
  }
  return roots;
}

// Percorso del programma, oppure '' se non è installato.
function findTool(name, env) {
  const candidates = name.includes('/')
    ? [path.resolve(name)]
    : String(env.PATH || process.env.PATH || '').split(':').map((dir) => path.join(dir, name));
  return candidates.find((file) => {
    try {
      fs.accessSync(file, fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  }) || '';
}

function loadConfig(env = process.env) {
  const password = readPassword(env);
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `Imposta SHRI_PASSWORD (o SHRI_PASSWORD_FILE) con almeno ${MIN_PASSWORD_LENGTH} caratteri: il login è obbligatorio.`
    );
  }
  const port = Number(env.SHRI_PORT || 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('SHRI_PORT non valida.');
  }
  const requestedDataDir = path.resolve(env.SHRI_DATA_DIR || '/data');
  fs.mkdirSync(requestedDataDir, { recursive: true });
  const dataDir = fs.realpathSync(requestedDataDir);
  const requestedOutputDir = path.resolve(env.SHRI_OUTPUT_DIR || path.join(dataDir, 'jobs'));
  fs.mkdirSync(requestedOutputDir, { recursive: true });
  const outputDir = fs.realpathSync(requestedOutputDir);
  if (isInside(outputDir, dataDir)) {
    throw new Error('SHRI_OUTPUT_DIR non può contenere la cartella dati.');
  }
  return {
    username: env.SHRI_USERNAME || 'admin',
    password,
    host: env.SHRI_HOST || '0.0.0.0',
    port,
    dataDir,
    outputDir,
    roots: readRoots(env, dataDir),
    trustProxy: /^(1|true)$/i.test(env.SHRI_TRUST_PROXY || ''),
    secretKey: String(env.SHRI_TOOLS_SECRET_KEY || '').trim(),
    // Decisi qui e mai dal client: chi è collegato non deve poter avviare altri programmi.
    tools: {
      mkvmerge: env.SHRI_MKVMERGE || 'mkvmerge',
      mkvpropedit: env.SHRI_MKVPROPEDIT || 'mkvpropedit',
      ffmpeg: findTool(env.SHRI_FFMPEG || 'ffmpeg', env),
      ffprobe: findTool(env.SHRI_FFPROBE || 'ffprobe', env),
      bdinfo: findTool(env.SHRI_BDINFO || 'bdinfo', env),
      mkbrr: findTool(env.SHRI_MKBRR || 'mkbrr', env)
    }
  };
}

module.exports = { loadConfig };
