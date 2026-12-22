'use strict';

// Errore previsto, con messaggio mostrabile all'utente.
class AppError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

module.exports = { AppError };
