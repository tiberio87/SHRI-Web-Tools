'use strict';

// Lavori lunghi (screenshot, BDInfo): la richiesta risponde subito con un id e il
// browser chiede l'esito a intervalli, così i limiti di tempo dei proxy non contano.
const crypto = require('crypto');
const { AppError } = require('./errors');

const WAIT_MS = 20000;
const KEEP_MS = 10 * 60 * 1000;

function createTasks({ waitMs = WAIT_MS } = {}) {
  const tasks = new Map();

  function start(run) {
    const id = crypto.randomUUID();
    const done = Promise.resolve()
      .then(run)
      .catch((error) => ({ ok: false, error: error.message }));
    tasks.set(id, done);
    done.then(() => setTimeout(() => tasks.delete(id), KEEP_MS).unref());
    return { ok: true, task: id };
  }

  async function wait(id) {
    const done = tasks.get(id);
    if (!done) {
      throw new AppError(404, 'Operazione non trovata: il server potrebbe essere stato riavviato.');
    }
    let timer;
    const pending = new Promise((resolve) => {
      timer = setTimeout(resolve, waitMs, { ok: true, done: false });
    });
    const outcome = await Promise.race([done.then((result) => ({ ok: true, done: true, result })), pending]);
    clearTimeout(timer);
    return outcome;
  }

  return { start, wait };
}

module.exports = { createTasks };
