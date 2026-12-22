'use strict';

// Rinomina di file e cartelle: piano, applicazione senza sovrascritture,
// registro persistente e annullamento.
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { AppError } = require('../errors');
const { assertValidName, isInside } = require('../paths');
const { readJson, writeJson } = require('../json-file');

const MAX_JOURNAL_ENTRIES = 200;

// lstat o null se non esiste.
async function lstatOrNull(target) {
  try {
    return await fs.lstat(target, { bigint: true });
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      return null;
    }
    throw error;
  }
}

function identity(stats) {
  return { ino: String(stats.ino), size: String(stats.size), mtime: String(stats.mtimeNs) };
}

// Stesso file: stesso inode (scrivere i tag cambia dimensione e data ma non
// l'inode), oppure stessa dimensione e data (certi NAS riassegnano gli inode).
function isSameEntry(saved, stats, type) {
  if (type === 'folder') {
    return stats.isDirectory();
  }
  const now = identity(stats);
  return stats.isFile() && (now.ino === saved.ino || (now.size === saved.size && now.mtime === saved.mtime));
}

async function isTaken(from, to) {
  const target = await lstatOrNull(to);
  if (!target) {
    return false;
  }
  // Su dischi che ignorano le maiuscole "a.mkv" → "A.mkv" trova se stesso:
  // è libero solo se nella cartella non esiste una voce con quel nome esatto.
  if (from.toLowerCase() === to.toLowerCase()) {
    return (await fs.readdir(path.dirname(to))).includes(path.basename(to));
  }
  return true;
}

function remap(target, folderOp) {
  return folderOp && isInside(folderOp.from, target)
    ? path.join(folderOp.to, path.relative(folderOp.from, target))
    : target;
}

function createRename({ guard, dataDir, rename = fs.rename }) {
  const journalPath = path.join(dataDir, 'rename-journal.json');

  const readJournal = () => readJson(journalPath) || [];

  function saveEntry(entry) {
    const entries = readJournal();
    const index = entries.findIndex((item) => item.id === entry.id);
    if (index === -1) {
      entries.unshift(entry);
    } else {
      entries[index] = entry;
    }
    writeJson(journalPath, entries.slice(0, MAX_JOURNAL_ENTRIES));
  }

  // Prima i file, poi la cartella che li contiene.
  async function buildPlan(payload) {
    const targetPath = await guard.resolveExisting(payload?.targetPath);
    const targetStats = await fs.lstat(targetPath, { bigint: true });
    const isDir = targetStats.isDirectory();
    const errors = [];
    const ops = [];
    const identities = [];

    const fileRenames = payload.renameFiles && Array.isArray(payload.fileRenames) ? payload.fileRenames : [];
    for (const item of fileRenames) {
      if (!item?.path || !item?.baseName) {
        errors.push('Nome base mancante per uno dei file.');
        continue;
      }
      const from = await guard.resolveExisting(item.path);
      if (isDir ? !isInside(targetPath, from) : from !== targetPath) {
        throw new AppError(400, 'Un file da rinominare non appartiene alla sorgente selezionata.');
      }
      const stats = await fs.lstat(from, { bigint: true });
      if (!stats.isFile()) {
        throw new AppError(400, `Non è un file: ${path.basename(from)}`);
      }
      const newName = assertValidName(`${item.baseName}${path.extname(from)}`);
      // Anche i file già a posto contano nella ricerca dei nomi duplicati.
      ops.push({ from, to: path.join(path.dirname(from), newName), type: 'file' });
      identities.push(identity(stats));
    }

    if (isDir && payload.renameFolder && payload.folderName) {
      if (guard.isRoot(targetPath)) {
        errors.push('Questa è una delle cartelle configurate: non può essere rinominata.');
      } else {
        const to = path.join(path.dirname(targetPath), assertValidName(payload.folderName));
        ops.push({ from: targetPath, to, type: 'folder' });
        identities.push(identity(targetStats));
      }
    }

    const byTarget = new Map();
    for (const op of ops) {
      byTarget.set(op.to, [...(byTarget.get(op.to) || []), path.basename(op.from)]);
    }
    for (const [target, sources] of byTarget) {
      if (sources.length > 1) {
        errors.push(
          `${sources.length} file otterrebbero lo stesso nome "${path.basename(target)}": ${sources.join(', ')}.`
        );
      }
    }

    const changed = ops.map((op, index) => ({ ...op, identity: identities[index] })).filter((op) => op.from !== op.to);
    for (const op of changed) {
      if (byTarget.get(op.to).length === 1 && (await isTaken(op.from, op.to))) {
        errors.push(`Esiste già: ${path.basename(op.to)}`);
      }
    }

    const publicOps = changed.map(({ from, to, type }) => ({ from, to, type }));
    // La cartella cambia data quando cambia il contenuto: conta solo l'inode.
    const fingerprint = changed.map((op) => [op.from, op.to, op.type === 'file' ? op.identity : op.identity.ino]);
    return {
      targetPath,
      changed,
      ops: publicOps,
      warnings: errors,
      blocked: errors.length > 0,
      planId: crypto.createHash('sha256').update(JSON.stringify([fingerprint, errors])).digest('hex')
    };
  }

  async function preview(payload) {
    const { ops, warnings, blocked, planId } = await buildPlan(payload);
    return { ok: true, ops, warnings, blocked, planId };
  }

  // Esegue gli spostamenti in ordine; al primo errore riporta indietro i precedenti.
  async function execute(moves) {
    const done = [];
    const move = async (from, to) => {
      await guard.assertSafeMove(from, to);
      if (await isTaken(from, to)) {
        throw new AppError(409, `Esiste già: ${path.basename(to)}`);
      }
      await rename(from, to);
    };
    for (const item of moves) {
      try {
        await move(item.from, item.to);
        done.push(item);
      } catch (error) {
        const stuck = [];
        for (const previous of done.reverse()) {
          try {
            await move(previous.to, previous.from);
          } catch {
            stuck.push(path.basename(previous.to));
          }
        }
        return {
          ok: false,
          error: `${path.basename(item.from)}: ${describeError(error)}`,
          rolledBack: stuck.length === 0,
          stuck
        };
      }
    }
    return { ok: true };
  }

  function describeError(error) {
    if (error instanceof AppError) {
      return error.message;
    }
    const known = {
      EACCES: 'permesso negato (controlla PUID/PGID)',
      EPERM: 'permesso negato (controlla PUID/PGID)',
      EROFS: 'la cartella è in sola lettura',
      ENOENT: 'non esiste più'
    };
    return known[error.code] || error.code || 'errore imprevisto';
  }

  function failure(result) {
    const suffix = result.rolledBack
      ? ' Nessuna modifica: tutto è stato riportato com’era.'
      : ` Ripristino incompleto, controlla: ${result.stuck.join(', ')}.`;
    return `Operazione non riuscita. ${result.error}.${suffix}`;
  }

  async function apply(payload) {
    const plan = await buildPlan(payload);
    if (plan.blocked) {
      return { ok: false, warnings: plan.warnings, results: [] };
    }
    if (!payload.planId || payload.planId !== plan.planId) {
      throw new AppError(409, 'I file sono cambiati dopo l’anteprima: ricontrolla il piano e riprova.', { stale: true });
    }
    if (!plan.changed.length) {
      return { ok: false, warnings: ['Nessuna rinomina necessaria.'], results: [] };
    }
    const entry = {
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      status: 'pending',
      ops: plan.changed
    };
    saveEntry(entry); // prima del disco: un'interruzione resta annullabile
    const result = await execute(plan.changed);
    entry.status = result.ok ? 'done' : result.rolledBack ? 'failed' : 'pending';
    saveEntry(entry);
    if (!result.ok) {
      return { ok: false, warnings: [failure(result)], results: [] };
    }
    return {
      ok: true,
      id: entry.id,
      warnings: plan.warnings,
      results: plan.ops.map(({ from, to }) => ({ from, to, ok: true }))
    };
  }

  function history() {
    return {
      ok: true,
      entries: readJournal()
        .filter((entry) => entry.status !== 'failed')
        .map(({ id, createdAt, status, ops }) => ({
          id,
          createdAt,
          status,
          ops: ops.map(({ from, to, type }) => ({ from, to, type }))
        }))
    };
  }

  async function undo(id) {
    const entry = readJournal().find((item) => item.id === id);
    if (!entry || !['done', 'pending'].includes(entry.status)) {
      throw new AppError(404, 'Rinomina non trovata o già annullata.');
    }
    const refuse = (message) => {
      throw new AppError(409, `Annullamento non possibile: ${message}`);
    };

    const folderOp = entry.ops.find((op) => op.type === 'folder');
    // Un'operazione interrotta a metà può non aver raggiunto la cartella.
    const folderMoved = Boolean(folderOp) && !(entry.status === 'pending' && (await lstatOrNull(folderOp.from)));
    const moves = [];
    if (folderMoved) {
      const stats = await lstatOrNull(folderOp.to);
      if (!stats || !isSameEntry(folderOp.identity, stats, 'folder')) {
        refuse(`la cartella "${path.basename(folderOp.to)}" non c’è più.`);
      }
      if (await isTaken(folderOp.to, folderOp.from)) {
        refuse(`esiste già "${path.basename(folderOp.from)}".`);
      }
      moves.push({ from: folderOp.to, to: folderOp.from });
    }

    const current = (target) => (folderMoved ? remap(target, folderOp) : target);
    for (const op of [...entry.ops].reverse()) {
      if (op.type === 'folder') {
        continue;
      }
      const renamed = await lstatOrNull(current(op.to));
      const original = await lstatOrNull(current(op.from));
      if (entry.status === 'pending' && !renamed && original) {
        continue; // mai eseguita
      }
      if (!renamed || !isSameEntry(op.identity, renamed, 'file')) {
        refuse(`"${path.basename(op.to)}" è stato spostato o sostituito.`);
      }
      if (original && (await isTaken(current(op.to), current(op.from)))) {
        refuse(`esiste già "${path.basename(op.from)}".`);
      }
      moves.push({ from: op.to, to: op.from });
    }

    const result = await execute(moves);
    if (!result.ok) {
      throw new AppError(409, failure(result));
    }
    entry.status = 'undone';
    saveEntry(entry);
    return { ok: true, results: moves };
  }

  return { preview, apply, undo, history };
}

module.exports = { createRename };
