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

// Lavori lunghi: il server risponde con un id e l'esito si chiede a intervalli.
async function task(url, body) {
  const { task: id } = await post(url, body);
  for (;;) {
    let status;
    try {
      status = await get(`/tasks/${id}`);
    } catch (error) {
      if (error.status) {
        throw error;
      }
      // Rete assente per un momento: il lavoro sul server continua.
      await new Promise((resolve) => setTimeout(resolve, 3000));
      continue;
    }
    if (status.done) {
      return status.result;
    }
  }
}

// Le chiavi le conosce solo il server: il segnaposto non serve a nulla.
const withoutKeys = (payload) =>
  Object.fromEntries(Object.entries(payload).filter(([name]) => !name.endsWith('Key')));

function download(name, content) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content]));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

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
  mkvInspect: (path) => post('/mkv/inspect', { path }),
  mkvRun: (payload) => post('/mkv/run', payload),
  mkvCancel: () => post('/mkv/cancel'),
  onMkvProgress: (handler) => subscribe('mkv-progress', handler),
  openExternal: async (url) => {
    if (/^https?:\/\//i.test(url)) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  },
  saveFile: async ({ defaultName, content }) => download(defaultName, content),


  fetchMetadata: (payload) => post('/metadata', withoutKeys(payload)),
  searchTitles: (payload) => post('/metadata/search', payload),
  getRememberedIds: (path) => soft(post('/ids', { path }), { ids: null }),
  saveRememberedIds: (path, ids) => soft(post('/ids/save', { path, ids })),
  testNotification: (payload) => soft(post('/notifications/test', payload)),
  getSchedule: () => soft(get('/schedule'), { jobs: [] }),
  scheduleUpload: (payload) => soft(post('/schedule', payload)),
  cancelScheduledUpload: (id) => soft(post('/schedule/cancel', { id })),
  runScheduledUpload: (id) => soft(post('/schedule/run', { id })),
  onScheduleChange: (handler) => subscribe('schedule', handler),
  verifyApiKey: ({ service, apiKey }) => soft(post('/keys/verify', { service, apiKey })),
  detectScene: (payload) => soft(post('/scene/detect', payload)),
  // Nel browser "aprire" un file del server significa scaricarlo. Oggi serve solo agli NFO.
  openPath: async (nfoPath) => {
    const { name, content } = await post('/scene/nfo', { nfoPath });
    download(name, Uint8Array.from(atob(content), (char) => char.charCodeAt(0)));
  },
  saveNfoToJob: (payload) => soft(post('/scene/nfo/save', payload)),
  getBdInfoText: (payload) => soft(task('/bdinfo/run', payload), { text: '' }),
  cancelBdInfo: (payload) => soft(post('/bdinfo/cancel', payload)),
  onBdInfoProgress: (handler) => subscribe('bdinfo-progress', handler),
  generateScreenshots: (payload) => soft(task('/screens/generate', withoutKeys(payload))),
  previewOverlays: (payload) => soft(post('/screens/overlay', withoutKeys(payload))),
  captureFrame: (payload) => soft(task('/screens/capture', withoutKeys(payload))),
  probeVideo: (payload) => soft(post('/screens/probe', payload)),
  previewFrame: (payload) => soft(post('/screens/preview', payload)),
  onScreensProgress: (handler) => subscribe('screens-progress', handler),
  saveFileDirect: (payload) => soft(post('/jobs/write', payload), { saved: false }),
  readFileText: (filePath) => soft(post('/jobs/read', { filePath }), { content: '' }),
  deleteFile: (filePath) => soft(post('/jobs/delete-screenshot', { filePath })),

  createTorrent: (payload) => soft(task('/torrents/create', payload)),
  cancelTorrent: (requestId) => soft(post('/torrents/cancel', { requestId })),
  findTorrent: (payload) => soft(post('/torrents/find', payload), { torrentPath: '' }),
  onTorrentProgress: (handler) => subscribe('torrent-progress', handler),
  downloadTorrentFile: (path) => {
    const link = document.createElement('a');
    link.href = `/api/jobs/torrent?path=${encodeURIComponent(path)}`;
    link.download = '';
    link.click();
  },
  unit3dFetchTorrent: (payload) => soft(post('/tracker/torrent', payload)),
  unit3dSearchDuplicates: (payload) => soft(post('/tracker/duplicates', payload)),
  unit3dUpload: (payload) => soft(task('/tracker/upload', payload)),
  unit3dDownloadTorrent: (payload) => soft(post('/tracker/download', payload)),
  clientAddTorrent: (payload) => soft(post('/client/add', payload)),
  qbitTest: (payload) => soft(post('/client/test', { ...payload, client: 'qbit' })),
  transmissionTest: (payload) => soft(post('/client/test', { ...payload, client: 'transmission' })),
  findArrIds: (payload) => soft(post('/arr/ids', payload), { ids: null }),
  arrTest: (payload) => soft(post('/arr/test', payload)),
  arrPreview: (payload) => soft(task('/arr/preview', payload)),
  arrImport: (payload) => soft(task('/arr/import', payload)),
  searchFiles: ({ query, path }) => get(`/files/search?${new URLSearchParams({ query, path })}`),
  readTextFile: (path) => post('/files/text', { path }),
  getUploadHistory: () => soft(get('/uploads'), { entries: [] }),
  addUploadHistory: (entry) => soft(post('/uploads', entry)),
  deleteUploadHistory: (id) => post('/uploads/delete', { id }),
  clearUploadHistory: () => post('/uploads/clear'),
  fillHistoryPosters: () => soft(post('/uploads/posters'), { entries: [] }),
  getStats: () => soft(get('/stats'), { uploads: [], hours: {} }),
  resetStats: () => post('/stats/reset'),
  recordDuplicateCheck: (payload) => soft(post('/stats/duplicates', payload)),
  checkUpdate: () => soft(get('/update'))
};
