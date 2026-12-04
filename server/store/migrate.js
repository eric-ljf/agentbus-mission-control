// Pure Schema_Version 1 -> 2 migration (design "Migration v1 to v2").
// No clock, no randomness, no I/O: the same input always yields the same JSON.
import { defaultPhaseFor } from '../domain/phase.js';

export const LOAD_ERROR_MESSAGE = 'Store could not be loaded';

/**
 * Raised when a document cannot be migrated. Code `STORE_LOAD` matches the
 * store-load failure code. It is defined here rather than imported from
 * fileStore.js, because fileStore.js imports this module and an import back
 * would form a cycle.
 */
export class MigrationError extends Error {
  constructor(detail, cause) {
    super(LOAD_ERROR_MESSAGE);
    this.name = 'MigrationError';
    this.code = 'STORE_LOAD';
    this.detail = detail;
    if (cause) this.cause = cause;
  }
}

const ARRAY_KEYS = ['agents', 'tasks', 'handoffs', 'verdicts', 'notes', 'events'];

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Migrate a store document to Schema_Version 2.
 * Returns { doc, migrated }:
 *   version 2: `doc` is the same object, `migrated` is false.
 *   version 1: `doc` is a new object, `migrated` is true. The input is not mutated.
 * Any other version throws MigrationError.
 */
export function migrateStore(doc) {
  if (!isPlainObject(doc)) throw new MigrationError('document is not an object');
  if (doc.version === 2) return { doc, migrated: false };
  if (doc.version !== 1) {
    throw new MigrationError(`unsupported schema version ${String(doc.version)}`);
  }
  return { doc: migrateFromV1(doc), migrated: true };
}

function migrateFromV1(input) {
  const src = structuredClone(input);
  for (const key of ARRAY_KEYS) {
    if (!Array.isArray(src[key])) throw new MigrationError(`${key} must be an array`);
  }

  const tasks = src.tasks.map(migrateTask);
  const handoffs = src.handoffs.map(migrateHandoff);

  // Fixed top-level key order of a Schema_Version 2 document (design).
  const out = {
    version: 2,
    seq: src.seq,
    settings: src.settings,
    agents: src.agents,
    tasks,
    handoffs,
    verdicts: src.verdicts,
    notes: src.notes,
    events: src.events,
    dependencies: [],
    recoveries: [],
  };
  // Keep any other top-level keys unchanged, after the fixed keys, so no data is dropped.
  for (const key of Object.keys(src)) {
    if (!Object.hasOwn(out, key)) out[key] = src[key];
  }
  return out;
}

function migrateTask(task) {
  if (!isPlainObject(task)) throw new MigrationError('task is not an object');
  let phase;
  try {
    phase = defaultPhaseFor(task.status);
  } catch (err) {
    throw new MigrationError(`task ${String(task.id)} has an unknown status`, err);
  }
  return { ...task, phase, worktree: null };
}

function migrateHandoff(handoff) {
  if (!isPlainObject(handoff)) throw new MigrationError('handoff is not an object');
  return { ...handoff, context: null };
}
