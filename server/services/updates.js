'use strict';

// Controllo di una nuova versione pubblicata su GitHub.
const URL_LATEST = 'https://api.github.com/repos/tiberio87/SHRI-Web-Tools/releases/latest';
const KEEP_MS = 6 * 60 * 60 * 1000;

function parse(version) {
  const [numbers, prerelease = ''] = String(version).replace(/^v/, '').split('-', 2);
  return { numbers: numbers.split('.').map((part) => Number(part) || 0), prerelease };
}

function isNewer(latest, current) {
  const a = parse(latest);
  const b = parse(current);
  for (let i = 0; i < 3; i += 1) {
    const difference = (a.numbers[i] || 0) - (b.numbers[i] || 0);
    if (difference) {
      return difference > 0;
    }
  }
  // 6.0.0 è più recente di 6.0.0-alpha.1.
  return Boolean(b.prerelease) && !a.prerelease;
}

function createUpdates({ current }) {
  let cached = null;

  async function check() {
    if (cached && Date.now() - cached.time < KEEP_MS) {
      return cached.result;
    }
    let result = { ok: true, hasUpdate: false, currentVersion: current };
    try {
      const response = await fetch(URL_LATEST, {
        headers: { 'User-Agent': 'SHRI-Web-Tools', accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(10000)
      });
      if (response.ok) {
        const { tag_name: tag, html_url: releaseUrl } = await response.json();
        const latestVersion = String(tag || '').replace(/^v/, '');
        result = { ...result, hasUpdate: Boolean(latestVersion) && isNewer(latestVersion, current), latestVersion, releaseUrl };
      }
    } catch {
      // Senza rete l'app funziona comunque.
    }
    cached = { time: Date.now(), result };
    return result;
  }

  return { check };
}

module.exports = { createUpdates, isNewer };
