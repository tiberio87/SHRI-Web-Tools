// Upload programmati, in cima allo Storico: si possono annullare o far partire subito.
const STATUS = {
  waiting: ({ toClient }) => (toClient ? 'In attesa, poi va al client' : 'In attesa'),
  running: () => 'In corso…',
  stopped: () => 'Non partito',
  uncertain: () => 'Esito sconosciuto'
};

export function formatWhen(time, now = Date.now()) {
  const day = (value) => new Date(value).toDateString();
  const hour = new Date(time).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  if (day(time) === day(now)) {
    return `oggi alle ${hour}`;
  }
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const date = new Date(time).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  return `${day(time) === day(tomorrow) ? 'domani' : date} alle ${hour}`;
}

export function createScheduledUploads({ showToast, openConfirmModal, onDone }) {
  const section = document.getElementById('scheduledUploads');
  const list = section.querySelector('ul');
  let jobs = [];

  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }

  function button(label, action, className = '') {
    const node = element('button', `secondary small ${className}`, label);
    node.type = 'button';
    node.dataset.action = action;
    return node;
  }

  function renderJob(job) {
    const row = element('li', `scheduled-job ${job.status}`, '');
    row.dataset.id = job.id;
    const body = element('div', 'scheduled-body', '');
    body.append(
      element('span', 'history-title', job.title),
      element('span', 'history-facts', `${formatWhen(job.at)} · ${STATUS[job.status](job)}`)
    );
    if (job.message) {
      body.append(element('span', 'scheduled-message', job.message));
    }
    row.append(body);
    if (job.status !== 'running') {
      const waiting = job.status === 'waiting';
      const actions = element('div', 'history-actions', '');
      actions.append(button(waiting ? 'Carica ora' : 'Riprova ora', 'run'), button(waiting ? 'Annulla' : 'Togli', 'cancel', 'danger-outline'));
      row.append(actions);
    }
    return row;
  }

  async function load() {
    const response = await window.api.getSchedule();
    jobs = response?.jobs || [];
    list.replaceChildren(...jobs.map(renderJob));
    section.hidden = !jobs.length;
  }

  const actions = {
    run: {
      question: ({ title, status }) => `Caricare adesso "${title}" su ShareIsland?${status === 'uncertain' ? '\nControlla prima sul sito che non ci sia già.' : ''}`,
      options: { title: 'Carica ora', okLabel: 'Carica' },
      call: (id) => window.api.runScheduledUpload(id)
    },
    cancel: {
      question: ({ title }) => `Togliere "${title}" dagli upload programmati?\nNon verrà caricato. Il .torrent e gli screenshot restano.`,
      options: { title: 'Togli dai programmati', okLabel: 'Togli' },
      call: (id) => window.api.cancelScheduledUpload(id)
    }
  };

  list.addEventListener('click', async (event) => {
    const action = actions[event.target.closest('[data-action]')?.dataset.action];
    const job = jobs.find(({ id }) => id === event.target.closest('li')?.dataset.id);
    if (!action || !job || !(await openConfirmModal(action.question(job), action.options))) {
      return;
    }
    const result = await action.call(job.id);
    if (!result?.ok) {
      showToast(result?.error || 'Operazione non riuscita.', 'error');
    }
    load();
  });

  window.api.onScheduleChange(() => {
    if (document.querySelector('.app').dataset.view === 'storico') {
      const before = jobs.length;
      load().then(() => jobs.length < before && onDone());
    }
  });

  return { load };
}
