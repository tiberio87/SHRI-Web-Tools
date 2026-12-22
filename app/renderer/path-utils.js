export function pad2(value) {
  const num = parseInt(value, 10);
  if (Number.isNaN(num)) {
    return '';
  }
  return String(num).padStart(2, '0');
}

export function sanitizeName(name) {
  return String(name || '')
    .replace(/\?/g, '')
    .replace(/:/g, '')
    .replace(/[<>"/\\|*]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/\.+/g, '.')
    .replace(/[. ]+$/g, '')
    .trim();
}

export function getPathBaseName(filePath) {
  const parts = String(filePath || '').split(/[/\\]/);
  return parts[parts.length - 1] || '';
}

export function getParentPath(filePath) {
  const value = String(filePath || '');
  if (!value) {
    return '';
  }
  const separator = value.includes('\\') ? '\\' : '/';
  const parts = value.split(/[/\\]/);
  parts.pop();
  return parts.join(separator);
}

// I percorsi arrivano dal server, già reali e in formato Linux: il confronto è
// esatto, perché "a.mkv" e "A.mkv" sono due file diversi.
export function isSamePath(left, right) {
  return String(left || '') === String(right || '');
}

export function applyFolderRenamePath(value, folderFrom, folderTo) {
  if (!value || !folderFrom || !folderTo) {
    return value;
  }
  if (value === folderFrom) {
    return folderTo;
  }
  const prefix = `${folderFrom.replace(/\/+$/, '')}/`;
  return value.startsWith(prefix) ? `${folderTo.replace(/\/+$/, '')}/${value.slice(prefix.length)}` : value;
}

export function stripExtension(name) {
  return String(name || '').replace(/\.[^/.]+$/, '');
}

// Percorso di questo server -> percorso visto dal client torrent. Vale la
// corrispondenza più specifica, solo su nomi di cartella interi.
export function applyPathMappings(source, mappings) {
  const candidates = mappings
    .map(({ local, remote }) => ({ local: local.replace(/\/+$/, ''), remote }))
    .filter(({ local }) => source === (local || '/') || source.startsWith(`${local}/`))
    .sort((a, b) => b.local.length - a.local.length);
  if (!candidates.length) {
    return source;
  }
  const { local, remote } = candidates[0];
  const separator = remote.includes('\\') ? '\\' : '/';
  const rest = source.slice(local.length).split('/').filter(Boolean);
  return rest.length ? [remote.replace(/[\\/]+$/, ''), ...rest].join(separator) : remote;
}
