'use strict';

// Login a utente singolo, sessioni in memoria, protezione da richieste di altri siti.
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

const COOKIE_NAME = 'shri_session';
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest();

function readCookie(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === COOKIE_NAME) {
      return part.slice(index + 1).trim();
    }
  }
  return '';
}

function isSameOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  if (site) {
    return site === 'same-origin';
  }
  try {
    return new URL(req.headers.origin).host === req.host;
  } catch {
    return false;
  }
}

function createAuth({ username, password }) {
  const salt = crypto.randomBytes(16);
  const passwordHash = crypto.scryptSync(password, salt, 64);
  const sessions = new Map(); // sha256(token) -> { expires, onClose }
  const attempts = new Map(); // ip -> { count, resetAt }

  const cookieOptions = (req) => ({ httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/' });

  function getSession(req) {
    const token = readCookie(req);
    if (!token) {
      return null;
    }
    const key = sha256(token).toString('hex');
    const session = sessions.get(key);
    if (!session) {
      return null;
    }
    if (session.expires <= Date.now()) {
      endSession(key);
      return null;
    }
    return { key, session };
  }

  function endSession(key) {
    const session = sessions.get(key);
    sessions.delete(key);
    session?.onClose.forEach((close) => close());
  }

  async function login(req, res) {
    const now = Date.now();
    for (const [ip, entry] of attempts) {
      if (entry.resetAt <= now) {
        attempts.delete(ip);
      }
    }
    const entry = attempts.get(req.ip) || { count: 0, resetAt: now + ATTEMPT_WINDOW_MS };
    if (entry.count >= MAX_ATTEMPTS) {
      const seconds = Math.ceil((entry.resetAt - now) / 1000);
      res.set('Retry-After', String(seconds));
      return res.status(429).json({ ok: false, error: `Troppi tentativi. Riprova tra ${Math.ceil(seconds / 60)} minuti.` });
    }
    // Contato prima della verifica, così richieste parallele non aggirano il limite.
    entry.count += 1;
    attempts.set(req.ip, entry);

    const given = await scrypt(String(req.body?.password ?? '').slice(0, 1024), salt, 64);
    const userOk = crypto.timingSafeEqual(sha256(req.body?.username ?? ''), sha256(username));
    if (!crypto.timingSafeEqual(given, passwordHash) || !userOk) {
      return res.status(401).json({ ok: false, error: 'Nome utente o password errati.' });
    }
    attempts.delete(req.ip);
    for (const [key, session] of sessions) {
      if (session.expires <= now) {
        endSession(key);
      }
    }
    const token = crypto.randomBytes(32).toString('base64url');
    sessions.set(sha256(token).toString('hex'), { expires: now + SESSION_MS, onClose: new Set() });
    res.cookie(COOKIE_NAME, token, { ...cookieOptions(req), maxAge: SESSION_MS });
    return res.json({ ok: true });
  }

  function logout(req, res) {
    const current = getSession(req);
    if (current) {
      endSession(current.key);
    }
    res.clearCookie(COOKIE_NAME, cookieOptions(req));
    res.json({ ok: true });
  }

  function requireSession(req, res, next) {
    const current = getSession(req);
    if (current) {
      req.session = current.session;
      return next();
    }
    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ ok: false, error: 'Sessione scaduta: accedi di nuovo.' });
    }
    return res.redirect('/login');
  }

  function requireSafeWrite(req, res, next) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      return next();
    }
    if (!isSameOrigin(req)) {
      return res.status(403).json({ ok: false, error: 'Richiesta da un altro sito rifiutata.' });
    }
    if (!req.is('application/json')) {
      return res.status(415).json({ ok: false, error: 'Contenuto non supportato: serve JSON.' });
    }
    return next();
  }

  return { login, logout, requireSession, requireSafeWrite };
}

module.exports = { createAuth, COOKIE_NAME };
