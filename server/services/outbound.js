'use strict';

// Richieste ai servizi esterni: chi le fa pubblica qui servizio, esito e durata,
// mai l'indirizzo, che contiene chiavi e ID. Le ascoltano le statistiche.
const diagnostics = require('node:diagnostics_channel');

const channel = diagnostics.channel('shri:outbound');

const SERVICES = {
  'api.themoviedb.org': 'tmdb',
  'www.omdbapi.com': 'omdb',
  'api4.thetvdb.com': 'tvdb',
  'graphql.anilist.co': 'anilist',
  'api.graphql.imdb.com': 'imdb',
  'api.srrdb.com': 'srrdb',
  'www.srrdb.com': 'srrdb',
  'api.predb.net': 'predb'
};

async function trackedFetch(url, options) {
  const service = SERVICES[new URL(url).host] || 'altro';
  const started = performance.now();
  // Un 404 è una risposta valida: "non trovato".
  const publish = (ok) => channel.publish({ kind: 'api', service, ok, ms: performance.now() - started });
  try {
    const response = await fetch(url, options);
    publish(response.ok || response.status === 404);
    return response;
  } catch (error) {
    publish(false);
    throw error;
  }
}

const publishCache = (hit) => channel.publish({ kind: 'cache', hit });

module.exports = { channel, publishCache, trackedFetch };
