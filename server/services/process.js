'use strict';

const { spawn } = require('child_process');

// Avvia un programma senza shell e con un ambiente minimo, così le credenziali
// del server non arrivano ai processi figli. L'esito si legge da `code`.
// `signal` lo interrompe, `onOutput` riceve il testo man mano che arriva.
function runTool(command, args, { signal, cwd, onOutput, binary = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      signal,
      killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: process.env.HOME, LC_ALL: 'C.UTF-8' }
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on('data', (chunk) => {
      stdout.push(chunk);
      onOutput?.(chunk.toString());
    });
    child.stderr.on('data', (chunk) => {
      stderr.push(chunk);
      onOutput?.(chunk.toString());
    });
    child.on('error', (error) => {
      if (error.name === 'AbortError') {
        reject(new Error(signal.reason?.name === 'TimeoutError' ? 'Tempo scaduto.' : 'Operazione annullata.'));
      } else {
        reject(error.code === 'ENOENT' ? new Error(`Programma non trovato: ${command}`) : error);
      }
    });
    child.on('close', (code) => {
      const output = Buffer.concat(stdout);
      resolve({ code, stdout: binary ? output : output.toString(), stderr: Buffer.concat(stderr).toString() });
    });
  });
}

module.exports = { runTool };
