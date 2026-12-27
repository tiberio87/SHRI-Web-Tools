// Host immagini: `key` è l'impostazione con la chiave API, vuota se non serve.
export const IMAGE_HOSTS = [
  { id: 'ptscreens', label: 'PTScreens', key: 'ptscreensKey' },
  { id: 'imgbb', label: 'imgBB', key: 'imgbbKey' },
  { id: 'onlyimage', label: 'OnlyImage', key: 'onlyimageKey' },
  { id: 'imgbox', label: 'imgbox', key: '' }
];

// Gli host scelti, in ordine di priorità.
export function getChosenHosts(settings) {
  const ids = [...new Set(String(settings.imageHosts || '').split(',').map((id) => id.trim()))];
  return ids.map((id) => IMAGE_HOSTS.find((host) => host.id === id)).filter(Boolean);
}

export const isHostReady = (host, settings) => !host.key || Boolean(settings[host.key]);

// Motivo per cui non si possono caricare immagini, oppure ''.
export function getHostProblem(settings) {
  const hosts = getChosenHosts(settings);
  if (!hosts.length) {
    return 'Nessun host immagini scelto nelle Impostazioni.';
  }
  return hosts.some((host) => isHostReady(host, settings)) ? '' : `Chiave API mancante per ${hosts.map(({ label }) => label).join(', ')}.`;
}
