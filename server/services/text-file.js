'use strict';

// Lettura di un file di testo (.txt, .nfo) scelto dalle cartelle configurate.
const fs = require('fs/promises');
const path = require('path');
const { AppError } = require('../errors');

const MAX_BYTES = 256 * 1024;

// Metà alta della tabella CP437, usata da molti NFO per i disegni.
const CP437 =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';

function decode(buffer, isNfo) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return isNfo
      ? Array.from(buffer, (byte) => (byte < 128 ? String.fromCharCode(byte) : CP437[byte - 128])).join('')
      : new TextDecoder('windows-1252').decode(buffer);
  }
}

function createTextFile({ guard }) {
  return async function read({ path: input }) {
    const file = await guard.resolveExisting(input);
    const extension = path.extname(file).toLowerCase();
    if (!['.txt', '.nfo'].includes(extension)) {
      throw new AppError(400, 'Scegli un file .txt o .nfo.');
    }
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_BYTES) {
      throw new AppError(400, 'Il file di testo supera 256 KB.');
    }
    const text = decode(await fs.readFile(file), extension === '.nfo').replace(/\r\n?/g, '\n').replace(/\0/g, '').trim();
    return { ok: true, name: path.basename(file), text };
  };
}

module.exports = { createTextFile };
