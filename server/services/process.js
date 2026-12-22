'use strict';

const { spawn } = require('child_process');

// Avvia un programma senza shell e con un ambiente minimo, così le credenziali
// del server non arrivano ai processi figli. L'esito si legge da `code`.
function runTool(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: process.env.HOME, LC_ALL: 'C.UTF-8' }
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.on('error', (error) =>
      reject(error.code === 'ENOENT' ? new Error(`Programma non trovato: ${command}`) : error)
    );
    child.on('close', (code) =>
      resolve({ code, stdout: Buffer.concat(stdout).toString(), stderr: Buffer.concat(stderr).toString() })
    );
  });
}

module.exports = { runTool };
