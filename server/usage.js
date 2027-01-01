'use strict';

// Unico punto in cui le operazioni vengono contate: avvolge i servizi, che delle
// statistiche non sanno nulla.
const fs = require('fs/promises');
const { channel } = require('./services/outbound');

const ok = (result) => result?.ok !== false;

function createUsage(stats) {
  // Chiama `work` e ne registra durata ed esito. `describe` aggiunge altri conteggi.
  function timed(stage, work, describe = () => {}) {
    return async (...args) => {
      const started = performance.now();
      let result;
      try {
        result = await work(...args);
      } catch (error) {
        // Una richiesta sbagliata (4xx) non è mai partita.
        if (!error.status) {
          stats.count(`stage|${stage}|error`, { ms: performance.now() - started });
        }
        throw error;
      }
      const ms = performance.now() - started;
      if (!/annullat/i.test(result?.error || '')) {
        stats.count(`stage|${stage}|${ok(result) ? 'ok' : 'error'}`, { ms });
        describe(result, ms, ...args);
      }
      return result;
    };
  }

  const api = (service, result, ms) => stats.count(`api|${service}|${ok(result) ? 'ok' : 'error'}`, { ms });

  channel.subscribe(onOutbound);
  function onOutbound({ kind, service, ok: success, ms, hit }) {
    if (kind === 'cache') {
      stats.count(`cache|scene|${hit ? 'hit' : 'miss'}`);
    } else {
      stats.count(`api|${service}|${success ? 'ok' : 'error'}`, { ms });
    }
  }

  function watchImageUpload(upload) {
    return async (filePath, host, ...rest) => {
      const started = performance.now();
      const image = await upload(filePath, host, ...rest);
      const ms = performance.now() - started;
      const size = image.ok ? (await fs.stat(filePath).catch(() => null))?.size || 0 : 0;
      stats.count(`image|${host}|${image.ok ? 'ok' : 'error'}`, { ms, bytes: size });
      return image;
    };
  }

  function watch(services) {
    const { metadata, screenshots, bdinfo, torrents, tracker, torrentClients, arr, uploadHistory, rename, mkv } = services;
    const reused = new Set();

    const shots = (images = []) => {
      const made = { auto: 0, menu: 0, manual: 0 };
      for (const image of images) {
        made[image.menu ? 'menu' : image.manual ? 'manual' : 'auto'] += 1;
      }
      for (const [kind, times] of Object.entries(made)) {
        if (times) {
          stats.count(`shots|${kind}`, { times });
        }
      }
    };

    return {
      ...services,
      timed,
      metadata: { ...metadata, fetchMetadata: timed('metadata', metadata.fetchMetadata) },
      screenshots: {
        ...screenshots,
        generate: timed('screens', screenshots.generate, (result) => shots(result.images)),
        capture: async (body) => {
          const result = await screenshots.capture(body);
          shots(result.image ? [result.image] : []);
          return result;
        }
      },
      bdinfo: { ...bdinfo, scan: timed('bdinfo', bdinfo.scan) },
      torrents: {
        ...torrents,
        create: timed('torrent', torrents.create, (result, ms) => {
          if (result.ok) {
            reused.delete(result.outputPath);
            stats.count('torrent|created', { ms, bytes: result.size });
          }
        }),
        async find(body) {
          const result = await torrents.find(body);
          if (result.torrentPath) {
            reused.add(result.torrentPath);
          }
          return result;
        }
      },
      tracker: {
        ...tracker,
        fetchTorrent: counted(tracker.fetchTorrent),
        searchDuplicates: timed('dupes', tracker.searchDuplicates, (result, ms) => api('shareisland', result, ms)),
        upload: timed('upload', tracker.upload, (result, ms, job) => {
          api('shareisland', result, ms);
          // Un .torrent già pronto ha risparmiato la lettura di tutti i file.
          if (result.ok && reused.delete(job.torrent)) {
            stats.count('torrent|reused', { bytes: job.size });
          }
        }),
        downloadTorrent: counted(tracker.downloadTorrent)
      },
      torrentClients: {
        ...torrentClients,
        add: timed('client', torrentClients.add, (result) => stats.count(`after|client|${ok(result) ? 'ok' : 'error'}`))
      },
      arr: {
        ...arr,
        run: timed('arr', arr.run, (result, _ms, job) => {
          const files = (result.imported || 0) + (result.updated || 0);
          if (files) {
            stats.count(`after|${job.service}|ok`, { times: files });
          }
          if (!ok(result)) {
            stats.count(`after|${job.service}|error`);
          }
        })
      },
      rename: {
        ...rename,
        async apply(body) {
          const result = await rename.apply(body);
          if (result.ok) {
            stats.count('prepare|rename', { times: result.results.length });
          }
          return result;
        }
      },
      mkv: {
        ...mkv,
        async runJob(job) {
          const result = await mkv.runJob(job);
          const done = (result?.results || []).filter((file) => file.ok).length;
          if (done) {
            stats.count('prepare|tags', { times: done });
          }
          return result;
        }
      },
      uploadHistory: {
        ...uploadHistory,
        add(entry) {
          const result = uploadHistory.add(entry);
          stats.addUpload(result.entry).catch(() => {});
          return result;
        }
      }
    };

    function counted(work) {
      return async (...args) => {
        const started = performance.now();
        const result = await work(...args);
        api('shareisland', result, performance.now() - started);
        return result;
      };
    }
  }

  return { watch, watchImageUpload, stop: () => channel.unsubscribe(onOutbound) };
}

module.exports = { createUsage };
