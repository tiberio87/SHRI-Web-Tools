'use strict';

// Calcolo degli hash con create-torrent in un thread separato: non rallenta il
// server e si può interrompere. Si usa quando mkbrr non è disponibile.
const fs = require('fs');
const { parentPort, workerData } = require('worker_threads');

async function main() {
  const { default: createTorrent } = await import('create-torrent');
  const { targetPath, outputPath, options } = workerData;
  let last = 0;
  const onProgress = (hashed, total) => {
    const progress = total ? Math.floor((hashed / total) * 100) / 100 : 0;
    if (progress > last) {
      last = progress;
      parentPort.postMessage({ progress });
    }
  };
  createTorrent(targetPath, { ...options, onProgress }, (error, torrent) => {
    if (error) {
      throw error;
    }
    fs.writeFileSync(outputPath, torrent);
    parentPort.postMessage({ done: true });
  });
}

main();
