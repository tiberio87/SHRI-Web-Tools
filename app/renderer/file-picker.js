// Scelta di una cartella o di un file di testo fra le cartelle del server, in una piccola finestra.
// Restituisce il percorso, oppure '' se si annulla.
export function pickPath({ title, start = '', extensions = null, listFiles, showToast }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'path-picker';
  dialog.innerHTML = `
    <h2></h2>
    <p class="path-picker-current"></p>
    <ul class="path-picker-list"></ul>
    <div class="path-picker-foot">
      <button class="secondary" type="button" value="">Annulla</button>
      <button class="primary" type="button">Usa questa cartella</button>
    </div>`;
  const [cancel, use] = dialog.querySelectorAll('.path-picker-foot button');
  const list = dialog.querySelector('.path-picker-list');
  const current = dialog.querySelector('.path-picker-current');
  dialog.querySelector('h2').textContent = title;
  dialog.setAttribute('aria-label', title);
  use.hidden = Boolean(extensions);

  let folder = '';
  const accepts = (entry) =>
    entry.kind === 'dir' || (extensions && entry.kind === 'file' && extensions.some((ext) => entry.name.toLowerCase().endsWith(ext)));

  function row(label, className, onClick) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', onClick);
    item.append(button);
    return item;
  }

  async function open(path) {
    let result;
    try {
      result = await listFiles(path);
    } catch (error) {
      showToast(error.message, 'error');
      return false;
    }
    folder = result.path;
    current.textContent = folder || 'Cartelle configurate';
    use.disabled = !folder;
    const rows = result.entries.filter((entry) => entry.path && accepts(entry)).map((entry) =>
      entry.kind === 'dir'
        ? row(entry.name, 'is-dir', () => open(entry.path))
        : row(entry.name, 'is-file', () => dialog.close(entry.path))
    );
    if (folder) {
      rows.unshift(row('Cartella superiore', 'is-up', () => open(result.parent)));
    }
    if (!rows.length || (folder && rows.length === 1)) {
      const empty = document.createElement('li');
      empty.className = 'path-picker-empty';
      empty.textContent = extensions ? `Nessun file ${extensions.join(' o ')} qui.` : 'Nessuna sottocartella.';
      rows.push(empty);
    }
    list.replaceChildren(...rows);
    list.scrollTop = 0;
    return true;
  }

  return new Promise((resolve) => {
    cancel.addEventListener('click', () => dialog.close(''));
    use.addEventListener('click', () => dialog.close(folder));
    dialog.addEventListener('cancel', () => {
      dialog.returnValue = '';
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue);
    });
    document.body.append(dialog);
    dialog.showModal();
    open(start).then((ok) => ok || (start && open('')));
  });
}
