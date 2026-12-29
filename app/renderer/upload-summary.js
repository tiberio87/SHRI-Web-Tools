// Finestra finale dell'upload: riepilogo, avanzamento ed esito, senza aprirne altre.
const ICONS = { ok: '✓', warn: '!', missing: '✕', loading: '…' };
const CATEGORIES = { TV: 'Serie TV', MOVIE: 'Film', FOREIGN: 'Foreign Movie' };
const trimZeros = (value) => String(value).replace(/^0+(?=\d)/, '');

export function describeUploadFacts({ category, format, resolution, season, episode, isSeasonPack, fullDisc, region }) {
  const isTv = category === 'TV';
  return [
    CATEGORIES[category] || category,
    isTv && (isSeasonPack
      ? `Stagione ${trimZeros(season) || '?'} completa`
      : `Stagione ${trimZeros(season) || '?'}, episodio ${trimZeros(episode) || '?'}`),
    format || 'Formato non impostato',
    resolution || 'Risoluzione non impostata',
    fullDisc && `Regione ${region || 'non impostata'}`
  ].filter(Boolean).join(' · ');
}

// Pulsanti e passaggi dopo la conferma, in base a com'è andata.
export function getUploadOutcome({ upload, error = '', details = '', torrent = '', canDownload = false, client = null, sending = '', message = '' }) {
  if (upload !== 'ok') {
    const rejected = upload === 'failed';
    return {
      title: rejected ? 'Upload non riuscito' : 'Upload in corso',
      steps: [rejected
        ? { status: 'missing', text: error || 'Errore upload.', detail: details }
        : { status: 'loading', text: 'Carico su ShareIsland' }],
      busy: !rejected, main: '', close: 'Torna all’upload', canSave: false, showClient: false
    };
  }
  const steps = [{ status: 'ok', text: 'Caricato su ShareIsland', link: true }];
  if (!canDownload) {
    steps.push({ status: 'warn', text: 'Il .torrent va scaricato dalla sua pagina', detail: 'Il tracker non ha indicato da dove prenderlo.' });
  } else if (torrent) {
    steps.push({
      loading: { status: 'loading', text: 'Scarico il .torrent del tracker' },
      ok: { status: 'ok', text: 'Torrent del tracker scaricato' },
      failed: { status: 'warn', text: 'Torrent del tracker non scaricato', detail: message }
    }[torrent]);
  }
  if (client && torrent !== 'failed') {
    const step = {
      loading: { status: 'loading', text: `Invio a ${client}` },
      ok: { status: 'ok', text: `Aggiunto a ${client}`, detail: message },
      failed: { status: 'warn', text: `Non inviato a ${client}`, detail: `${message}\nL’upload è riuscito: ripeti solo l’invio.` }
    }[sending];
    if (step && torrent !== 'loading') {
      steps.push(step);
    }
  }
  const busy = torrent === 'loading' || sending === 'loading';
  const canSend = Boolean(client) && canDownload && sending !== 'ok';
  return {
    title: 'Upload completato',
    steps,
    busy,
    main: canSend ? (sending === 'failed' ? 'Riprova l’invio' : `Invia a ${client}`) : '',
    close: 'Chiudi',
    canSave: canDownload,
    showClient: canSend && !busy
  };
}

export function createUploadSummary({ onEditOptions, onSend, onSave, onClose, onOpenPage }) {
  const find = (id) => document.getElementById(id);
  const modal = find('uploadSummaryModal');
  const content = modal.querySelector('.modal-content');
  const mainBtn = find('summaryMainBtn');
  const closeBtn = find('summaryCloseBtn');
  const saveBtn = find('saveTrackerTorrentBtn');
  const clientBox = find('summaryClient');
  const toggle = find('summaryClientToggle');
  const optionsRow = find('summaryOptions');
  let resolveReview = null;
  let busy = false;

  function renderSteps(steps) {
    find('summarySteps').replaceChildren(...steps.map(({ status, text, detail, link }) => {
      const row = document.createElement('li');
      row.className = `summary-step ${status}`;
      const icon = document.createElement('span');
      icon.className = 'summary-step-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = ICONS[status];
      const body = document.createElement('div');
      body.append(text);
      if (detail) {
        const small = document.createElement('small');
        small.textContent = detail;
        body.append(small);
      }
      if (link) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'summary-link';
        button.textContent = 'Apri la pagina del torrent';
        button.addEventListener('click', onOpenPage);
        body.append(button);
      }
      row.append(icon, body);
      return row;
    }));
  }

  function updateMainLabel() {
    if (resolveReview) {
      mainBtn.textContent = !clientBox.classList.contains('hidden') && toggle.checked ? 'Carica e invia al client' : 'Carica sul tracker';
    }
    clientBox.classList.toggle('on', toggle.checked);
  }

  function review({ title, facts, ids, checks, options, client }) {
    find('summaryTitle').textContent = 'Riepilogo';
    find('summaryName').textContent = title;
    find('summaryFacts').textContent = facts;
    find('summaryIds').textContent = ids;
    find('summaryDetails').classList.remove('hidden');
    renderSteps(checks);
    find('summaryOptionsList').replaceChildren(...(options.length ? options : ['Nessuna']).map((text) => {
      const chip = document.createElement('span');
      chip.className = options.length ? 'summary-chip' : '';
      chip.textContent = text;
      return chip;
    }));
    optionsRow.classList.remove('hidden');

    clientBox.classList.toggle('hidden', !client);
    find('summaryClientSwitch').classList.remove('hidden');
    if (client) {
      find('summaryClientName').textContent = `Invia a ${client.name} dopo l’upload`;
      find('summaryClientNote').textContent = client.problem || client.note;
      find('summaryClientNote').classList.toggle('warning', Boolean(client.problem));
      find('summaryClientPath').textContent = client.savePath || '-';
      toggle.disabled = Boolean(client.problem);
      toggle.checked = client.enabled && !client.problem;
    } else {
      toggle.checked = false;
    }

    busy = false;
    saveBtn.classList.add('hidden');
    closeBtn.textContent = 'Annulla';
    closeBtn.className = 'secondary';
    closeBtn.disabled = false;
    mainBtn.classList.remove('hidden');
    mainBtn.disabled = false;
    modal.classList.remove('hidden');
    content.scrollTop = 0;
    content.focus({ preventScroll: true });
    return new Promise((resolve) => {
      resolveReview = resolve;
      updateMainLabel();
    });
  }

  function showOutcome(outcome) {
    const { title, steps, main, close, canSave, showClient } = outcome;
    busy = outcome.busy;
    find('summaryTitle').textContent = title;
    find('summaryDetails').classList.add('hidden');
    optionsRow.classList.add('hidden');
    renderSteps(steps);
    clientBox.classList.toggle('hidden', !showClient);
    clientBox.classList.remove('on');
    find('summaryClientSwitch').classList.add('hidden');
    find('summaryClientNote').textContent = '';
    saveBtn.classList.toggle('hidden', !canSave);
    saveBtn.disabled = busy;
    mainBtn.classList.toggle('hidden', !main || busy);
    mainBtn.textContent = main;
    closeBtn.textContent = close;
    closeBtn.className = main ? 'secondary' : 'primary';
    closeBtn.disabled = busy;
  }

  function finishReview(confirmed) {
    const resolve = resolveReview;
    resolveReview = null;
    if (!confirmed) {
      modal.classList.add('hidden');
    }
    resolve({ confirmed, sendToClient: confirmed && toggle.checked });
  }

  function close() {
    if (busy) {
      return;
    }
    if (resolveReview) {
      finishReview(false);
    } else {
      modal.classList.add('hidden');
      onClose();
    }
  }

  mainBtn.addEventListener('click', () => (resolveReview ? finishReview(true) : onSend()));
  closeBtn.addEventListener('click', close);
  saveBtn.addEventListener('click', onSave);
  toggle.addEventListener('change', updateMainLabel);
  find('summaryEditBtn').addEventListener('click', () => {
    finishReview(false);
    onEditOptions();
  });
  modal.querySelector('.modal-backdrop').addEventListener('click', close);
  modal.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      close();
    } else if (event.key === 'Tab') {
      // Il fuoco resta nella finestra: dietro c'è ancora il pulsante per caricare.
      const items = [...content.querySelectorAll('button, input, select')].filter((item) => !item.disabled && item.offsetParent);
      const edge = event.shiftKey ? items[0] : items.at(-1);
      if (!items.length || document.activeElement === edge || document.activeElement === content && event.shiftKey) {
        event.preventDefault();
        (event.shiftKey ? items.at(-1) : items[0])?.focus();
      }
    }
  });

  return { review, showOutcome };
}
