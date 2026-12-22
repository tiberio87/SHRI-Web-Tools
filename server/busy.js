'use strict';

// Una sola operazione alla volta può modificare i file: rinominare mentre si
// scrivono i tag cambierebbe i percorsi sotto i piedi al lavoro in corso.
const { AppError } = require('./errors');

function createBusy() {
  let label = '';
  let running = Promise.resolve();

  // Se è occupato lancia subito un errore, senza mettere in coda.
  function runExclusive(nextLabel, task) {
    if (label) {
      throw new AppError(409, `Operazione già in corso: ${label}. Attendi che finisca.`);
    }
    label = nextLabel;
    const result = Promise.resolve()
      .then(task)
      .finally(() => {
        label = '';
      });
    running = result.then(() => {}, () => {});
    return result;
  }

  return { runExclusive, idle: () => running };
}

module.exports = { createBusy };
