// Cosa è pronto e cosa manca nella finestra Upload.
// "missing" e "loading" di torrent, screenshot e descrizione impediscono l'upload;
// nomi e duplicati avvisano soltanto.
export function getUploadChecks({
  badNames = 0,
  dupes = {},
  torrentReady = false,
  torrentBusy = false,
  screensBusy = false,
  screensReady = 0,
  screensBlocker = '',
  descriptionBlocker = '',
  descriptionManual = false
}) {
  const dupeChecks = {
    ok: ['ok', 'nessuno'],
    dupe: ['warn', `${dupes.count} possibili`],
    loading: ['loading', 'verifica…']
  };
  const [dupeStatus, dupeText] = dupeChecks[dupes.status] || ['warn', 'non verificati'];
  const screensStatus = screensBusy ? 'loading' : screensBlocker ? 'missing' : 'ok';
  return [
    { id: 'names', label: 'Nomi', status: badNames ? 'warn' : 'ok', text: badNames ? `${badNames} da rivedere` : 'corretti' },
    { id: 'dupes', label: 'Duplicati', status: dupeStatus, text: dupeText },
    {
      id: 'torrent',
      label: 'Torrent',
      status: torrentBusy ? 'loading' : torrentReady ? 'ok' : 'missing',
      text: torrentBusy ? 'in creazione…' : torrentReady ? 'pronto' : 'da generare'
    },
    {
      id: 'screens',
      label: 'Screenshot',
      status: screensStatus,
      text: screensBusy ? 'in corso…' : screensReady ? `${screensReady} pronti` : 'mancano'
    },
    {
      id: 'description',
      label: 'Descrizione',
      status: descriptionBlocker ? 'missing' : 'ok',
      text: descriptionBlocker ? 'senza screenshot' : descriptionManual ? 'modificata a mano' : 'automatica'
    }
  ];
}

export function summarizeUploadChecks(checks) {
  const pending = checks.filter((check) => check.status === 'missing' || check.status === 'loading');
  const blocking = pending.filter((check) => check.id !== 'dupes');
  if (blocking.length) {
    return `Manca: ${blocking.map((check) => check.label.toLowerCase()).join(', ')}.`;
  }
  const warnings = checks.filter((check) => check.status === 'warn');
  if (warnings.length) {
    return `Pronto. Da controllare: ${warnings.map((check) => check.label.toLowerCase()).join(', ')}.`;
  }
  return pending.length ? 'Verifica dei duplicati in corso…' : 'Tutto pronto.';
}
