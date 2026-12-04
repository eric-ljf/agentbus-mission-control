import fs from 'node:fs';
import path from 'node:path';
import { cloneState } from '../domain/common.js';
import { TASK_PHASES } from '../domain/phase.js';
import { TASK_STATUSES } from '../domain/validate.js';
import { migrateStore } from './migrate.js';
import { createSeedState, seedAgents } from './seed.js';

export const LOAD_ERROR_MESSAGE = 'Store could not be loaded';

export class StoreLoadError extends Error {
  constructor(cause) {
    super(LOAD_ERROR_MESSAGE);
    this.name = 'StoreLoadError';
    if (cause) this.cause = cause;
  }
}

export class StoreWriteError extends Error {
  constructor(cause) {
    super('Data could not be saved');
    this.name = 'StoreWriteError';
    this.code = 'store_write_failed';
    if (cause) this.cause = cause;
  }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Worktree is null or has text `path` and `branch` (Schema_Version 2). */
const isValidWorktree = (w) =>
  w === null || (isObj(w) && typeof w.path === 'string' && typeof w.branch === 'string');

/** Structural check of a Schema_Version 2 store document. */
export function isValidState(s) {
  if (!isObj(s)) return false;
  if (s.version !== 2) return false;
  if (!Number.isInteger(s.seq) || s.seq < 0) return false;
  if (!isObj(s.settings) || typeof s.settings.simulatorEnabled !== 'boolean') return false;
  for (const k of ['agents', 'tasks', 'handoffs', 'verdicts', 'notes', 'events', 'dependencies', 'recoveries']) {
    if (!Array.isArray(s[k])) return false;
  }
  const tasksValid = s.tasks.every(
    (t) =>
      isObj(t) &&
      TASK_STATUSES.includes(t.status) &&
      Number.isInteger(t.consecutiveRejections) &&
      t.consecutiveRejections >= 0 &&
      typeof t.needsAttention === 'boolean' &&
      TASK_PHASES.includes(t.phase) &&
      isValidWorktree(t.worktree),
  );
  if (!tasksValid) return false;
  return s.handoffs.every((h) => isObj(h) && (h.context === null || isObj(h.context)));
}

/**
 * Default writer: write, fsync, close. `options.flag` selects the open mode
 * (default 'w'; backups use 'wx' for an exclusive create). Replaceable for tests.
 */
export function defaultWriteFile(filePath, data, options = {}) {
  const fd = fs.openSync(filePath, options.flag ?? 'w');
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

const RENAME_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

/**
 * fs.renameSync with a few short retries. On Windows, antivirus scanners and editors briefly
 * hold a freshly written file open, and the rename then fails with EPERM or EBUSY.
 */
export function renameWithRetry(from, to, { rename = fs.renameSync, attempts = 5, delayMs = 40 } = {}) {
  for (let i = 1; ; i++) {
    try {
      rename(from, to);
      return;
    } catch (err) {
      if (i >= attempts || !RENAME_RETRY_CODES.has(err?.code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs * i);
    }
  }
}

/**
 * Create a single-file JSON store.
 * options: { filePath, writeFile?, broadcaster? }
 *   writeFile(path, data, options?) writes and syncs a file (injectable).
 *     Backups pass options { flag: 'wx' } for an exclusive create.
 *   broadcaster: { notify(change) } or a function; called after a successful mutation
 */
export function createFileStore({ filePath, writeFile = defaultWriteFile, broadcaster = null }) {
  let state = null;
  let queue = Promise.resolve();

  function atomicSave(next) {
    const tmp = `${filePath}.${process.pid}.tmp`;
    try {
      writeFile(tmp, JSON.stringify(next, null, 2));
      renameWithRetry(tmp, filePath);
    } catch (err) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* ignore cleanup failure */
      }
      throw new StoreWriteError(err);
    }
  }

  function notify(change) {
    if (!broadcaster) return;
    try {
      if (typeof broadcaster === 'function') broadcaster(change);
      else broadcaster.notify?.(change);
    } catch {
      /* broadcaster failures never affect the mutation */
    }
  }

  /** Save during load. Any write failure is a StoreLoadError. */
  function persistOnLoad(doc) {
    try {
      atomicSave(doc);
    } catch (e) {
      throw new StoreLoadError(e);
    }
  }

  /**
   * Write the original bytes to the first free `<file>.v1.bak`, `<file>.v1.bak.2`, ...
   * The name is claimed with an exclusive create. Existing backups are never overwritten.
   * Returns the path written. Throws StoreLoadError on failure.
   */
  function writeBackup(originalBytes) {
    for (let n = 1; ; n += 1) {
      const candidate = n === 1 ? `${filePath}.v1.bak` : `${filePath}.v1.bak.${n}`;
      if (fs.existsSync(candidate)) continue;
      try {
        writeFile(candidate, originalBytes, { flag: 'wx' });
        return candidate;
      } catch (err) {
        if (err?.code === 'EEXIST') continue;
        throw new StoreLoadError(err);
      }
    }
  }

  /**
   * Load the store. Throws StoreLoadError on an unreadable or invalid file.
   * An invalid document is rejected before any write. A Schema_Version 1 document is
   * backed up, then the migrated document is written. A Schema_Version 2 document is
   * never rewritten (except to seed agents when there are none, as before).
   */
  function load() {
    let bytes;
    try {
      bytes = fs.readFileSync(filePath);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw new StoreLoadError(err);
      // Missing: create and seed.
      const seeded = createSeedState();
      try {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        atomicSave(seeded);
      } catch (e) {
        throw new StoreLoadError(e);
      }
      state = seeded;
      return cloneState(state);
    }

    let parsed;
    try {
      parsed = JSON.parse(bytes.toString('utf8'));
    } catch (err) {
      throw new StoreLoadError(err);
    }

    let migration;
    try {
      migration = migrateStore(parsed);
    } catch (err) {
      throw new StoreLoadError(err);
    }
    const { doc, migrated } = migration;
    if (!isValidState(doc)) throw new StoreLoadError();

    const needsSeed = doc.agents.length === 0;
    if (needsSeed) doc.agents = seedAgents();

    if (migrated) {
      writeBackup(bytes);
      persistOnLoad(doc);
    } else if (needsSeed) {
      persistOnLoad(doc);
    }

    state = doc;
    return cloneState(state);
  }

  function enqueue(fn) {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
  }

  /**
   * Serialized mutation. op(clonedState) returns { state, events, result }.
   * Persists first, then swaps memory. On write failure memory is unchanged.
   * Domain errors thrown by op propagate unchanged.
   */
  function run(op) {
    return enqueue(async () => {
      if (!state) throw new StoreLoadError();
      const out = await op(cloneState(state));
      const next = out?.state;
      if (!next) throw new Error('Operation returned no state');
      atomicSave(next);
      state = next;
      const events = out.events ?? [];
      notify({ events, state: cloneState(state) });
      return out.result;
    });
  }

  /** Reset to the seeded state (persisted before memory swaps). */
  function reset() {
    return run(() => ({ state: createSeedState(), events: [], result: undefined }));
  }

  return {
    load,
    run,
    reset,
    getState: () => cloneState(state),
    get filePath() {
      return filePath;
    },
  };
}
