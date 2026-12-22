// window.api sopra HTTP: stesso contratto del vecchio preload di Electron.
// Le impostazioni sono in memoria perché l'interfaccia le legge in modo sincrono.

let settings = {};
let version = '';

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function request(method, url, body) {
  let response;
  try {
    response = await fetch(`/api${url}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new ApiError('Server non raggiungibile.', 0, {});
  }
  if (response.status === 401) {
    window.location.assign('/login');
    throw new ApiError('Sessione scaduta.', 401, {});
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data.error || `Errore ${response.status}`, response.status, data);
  }
  return data;
}

const get = (url) => request('GET', url);
const post = (url, body = {}) => request('POST', url, body);

// Per i moduli che si aspettano { ok: false, error } invece di un'eccezione.
const soft = (promise, extra = {}) => promise.catch((error) => ({ ok: false, error: error.message, ...extra }));
const later = (phase) => () => Promise.resolve({ ok: false, error: `Disponibile dalla Fase ${phase}.` });

let eventSource = null;
function subscribe(name, handler) {
  eventSource ??= new EventSource('/api/events');
  const listener = (event) => handler(JSON.parse(event.data));
  eventSource.addEventListener(name, listener);
  return () => eventSource.removeEventListener(name, listener);
}

export async function initApi() {
  const [session, stored] = await Promise.all([get('/session'), get('/settings')]);
  version = session.version;
  settings = stored.settings;
}

window.api = {
  // Fase 1
  getSettings: () => structuredClone(settings),
  saveSettings: async (patch) => {
    settings = (await request('PUT', '/settings', patch)).settings;
  },
  getAppVersion: async () => version,
  logout: () => post('/logout'),
  readServices: () => soft(get('/services'), { data: [] }),
  listFiles: (path) => get(`/files?path=${encodeURIComponent(path)}`),
  scanPath: (path) => post('/media/scan', { path }),
  getMediaInfoText: (path) => soft(post('/media/mediainfo', { path }), { text: '' }),
  previewRename: (payload) =>
    post('/rename/preview', payload).catch((error) => ({ ops: [], warnings: [error.message], blocked: true })),
  applyRename: (payload) =>
    post('/rename/apply', payload).catch((error) => ({ ok: false, warnings: [error.message], results: [] })),
  getRenameHistory: () => get('/rename/history'),
  undoRename: (id) => post('/rename/undo', { id }),
  mkvInspect: (path) => post('/mkv/inspect', { path }),
  mkvRun: (payload) => post('/mkv/run', payload),
  mkvCancel: () => post('/mkv/cancel'),
  onMkvProgress: (handler) => subscribe('mkv-progress', handler),
  openExternal: async (url) => {
    if (/^https?:\/\//i.test(url)) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  },
  saveFile: async ({ defaultName, content }) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
    link.download = defaultName;
    link.click();
    URL.revokeObjectURL(link.href);
  },

  // Handler ancora in main.js
  fetchMetadata: async () => {
    throw new Error('la ricerca automatica arriva con la Fase 2, compila titolo e ID a mano.');
  },
  verifyApiKey: later(2),
  detectScene: later(2)
};
