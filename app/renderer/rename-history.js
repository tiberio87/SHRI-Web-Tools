// Cronologia delle rinomine con annullamento.
import { getPathBaseName } from './path-utils.js';

const STATUS = { undone: 'Annullata', pending: 'Interrotta' };
const VISIBLE = 5;

export function createRenameHistory({ list, openConfirmModal, showToast, onUndone }) {
  let showAll = false;

  function renderEntry(entry) {
    const item = document.createElement('li');
    item.className = 'rename-history-item';
    // La cartella riassume l'operazione meglio del primo file.
    const main = entry.ops.find((op) => op.type === 'folder') || entry.ops[0];

    const names = document.createElement('div');
    names.className = 'rename-history-names';
    names.title = entry.ops.map((op) => `${op.from}\n→ ${op.to}`).join('\n');
    for (const [className, path] of [['old', main.from], ['new', main.to]]) {
      const line = document.createElement('div');
      line.className = `plan-text ${className}`;
      line.textContent = getPathBaseName(path);
      names.append(line);
    }
    const info = document.createElement('div');
    info.className = 'hint';
    const when = new Date(entry.createdAt).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
    const count = entry.ops.length === 1 ? '1 elemento' : `${entry.ops.length} elementi`;
    info.textContent = [when, count, STATUS[entry.status]].filter(Boolean).join(' · ');
    names.append(info);
    item.append(names);

    if (entry.status !== 'undone') {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary small';
      button.textContent = 'Annulla';
      button.setAttribute('aria-label', `Annulla la rinomina di ${getPathBaseName(main.to)}`);
      button.addEventListener('click', () => undo(entry, count, button));
      item.append(button);
    }
    return item;
  }

  async function undo(entry, count, button) {
    if (!(await openConfirmModal(`Riportare ai nomi precedenti ${count}?`, { okLabel: 'Ripristina', cancelLabel: 'Chiudi' }))) {
      return;
    }
    button.disabled = true;
    try {
      await window.api.undoRename(entry.id);
      showToast('Rinomina annullata.', 'success');
      await onUndone(entry);
    } catch (error) {
      showToast(error.message, 'error');
    }
    await refresh();
  }

  async function refresh() {
    let entries;
    try {
      ({ entries } = await window.api.getRenameHistory());
    } catch (error) {
      list.textContent = error.message;
      return;
    }
    if (!entries.length) {
      list.textContent = 'Le rinomine applicate compariranno qui e potrai annullarle.';
      return;
    }
    list.replaceChildren(...(showAll ? entries : entries.slice(0, VISIBLE)).map(renderEntry));
    if (!showAll && entries.length > VISIBLE) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'secondary small';
      more.textContent = `Mostra tutte (${entries.length})`;
      more.addEventListener('click', () => {
        showAll = true;
        refresh();
      });
      const item = document.createElement('li');
      item.append(more);
      list.append(item);
    }
  }

  refresh();
  return { refresh };
}
