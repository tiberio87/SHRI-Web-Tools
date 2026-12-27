// Da quale file prendere gli screenshot e quando bastano per l'upload.
const fileName = (filePath) => String(filePath).split(/[\\/]/).pop();

// Regola 11.1.4 di ShareIsland.
export const MIN_SCREENSHOTS = 3;

// BDInfo scrive i nomi in maiuscolo, ma su Linux 00010.M2TS e 00010.m2ts sono file
// diversi: si usa il percorso vero, fra quelli trovati sul disco.
export function findStreamFile(videoFiles, streamName) {
  const wanted = String(streamName || '').toUpperCase();
  const matches = (videoFiles || []).filter((file) => fileName(file).toUpperCase() === wanted);
  return matches.find((file) => !/[\\/]BACKUP[\\/]/i.test(file)) || '';
}

// Nei DVD il file principale è l'IFO, che non contiene immagini: si prende un VOB
// a metà dello stesso titolo, lontano da sigla e titoli di coda.
export function pickDvdVob(videoFiles, ifoPath) {
  const title = /^VTS_(\d+)_0\.IFO$/i.exec(fileName(ifoPath || ''))?.[1];
  const vobs = (videoFiles || [])
    .filter((file) => {
      const match = /^VTS_(\d+)_[1-9]\.VOB$/i.exec(fileName(file));
      return match && (!title || match[1] === title);
    })
    .sort((a, b) => fileName(a).localeCompare(fileName(b)));
  return vobs[Math.floor((vobs.length - 1) / 2)] || '';
}

// Una descrizione modificata a mano va sul tracker così com'è: deve contenere
// anche lei gli screenshot, che possono essere arrivati dopo la modifica.
export function getDescriptionBlocker(text, screenshots) {
  const urls = new Set(screenshots.filter((shot) => shot.ok && shot.displayUrl && !shot.menu).map((shot) => shot.displayUrl));
  const found = [...urls].filter((url) => text.includes(url)).length;
  if (found >= MIN_SCREENSHOTS) {
    return '';
  }
  return `La descrizione modificata a mano contiene ${found} screenshot su ${urls.size}, ne servono almeno ${MIN_SCREENSHOTS}. Aggiungili con "Copia BBCode" degli screenshot, oppure svuota il testo per tornare alla descrizione automatica.`;
}

// Motivo per cui gli screenshot non bastano ancora per l'upload, oppure ''.
export function getScreenshotsBlocker(screenshots, busy) {
  if (busy) {
    return 'Screenshot in corso: attendi che finiscano prima di caricare.';
  }
  // Le immagini dei menu del disco non sono fotogrammi del video.
  const ready = screenshots.filter((shot) => shot.ok && shot.displayUrl && !shot.menu).length;
  if (ready >= MIN_SCREENSHOTS) {
    return '';
  }
  const failed = screenshots.find((shot) => !shot.ok && shot.error)?.error;
  return `Servono almeno ${MIN_SCREENSHOTS} screenshot, pronti ${ready}. ${failed ? `Ultimo errore: ${failed}. ` : ''}Premi "Genera & Carica" o usa "Cattura manuale".`;
}
