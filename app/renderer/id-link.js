// Un ID si tocca per copiarlo; la freccia accanto apre la sua pagina.
// Di IMDb si copiano solo le cifre: è quello che chiede il modulo del tracker.
export function createIdLink({ label, value, text = String(value), link, className, content = [text] }, copy) {
  const group = document.createElement('span');
  group.className = 'id-link';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.title = `Copia ${label}`;
  button.append(...content);
  button.addEventListener('click', () => copy(String(value).replace(/^tt/, ''), `${label} copiato.`));
  const open = document.createElement('a');
  open.href = link;
  open.target = '_blank';
  open.rel = 'noopener noreferrer';
  open.className = 'id-open';
  // Il selettore finale evita che iPad e iPhone la mostrino come emoji.
  open.textContent = '↗\uFE0E';
  open.setAttribute('aria-label', `Apri la pagina ${label}`);
  group.append(button, open);
  return group;
}
