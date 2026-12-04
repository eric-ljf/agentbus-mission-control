import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileStore, StoreLoadError } from './fileStore.js';
import { createSeedState } from './seed.js';

let dir;
let file;
let backup;
let calls;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentbus-store-test-'));
  file = path.join(dir, 'agentbus.json');
  backup = `${file}.v1.bak`;
  calls = [];
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/**
 * Writer that records each call and then performs the real write, so rename and
 * file state are exercised. `failOn(path)` makes a call throw before writing.
 */
function recordingWriter({ failOn = null } = {}) {
  return (filePath, data, options) => {
    calls.push({ path: filePath, data, options });
    if (failOn && failOn(filePath)) {
      const err = new Error('injected write failure');
      err.code = 'EIO';
      throw err;
    }
    fs.writeFileSync(filePath, data, options);
  };
}

function storeWith(writer = recordingWriter()) {
  return createFileStore({ filePath: file, writeFile: writer });
}

/** Schema_Version 1 document with one Task per status, plus Handoffs. */
function v1Document() {
  const statuses = ['Queued', 'In Progress', 'Blocked', 'In Review', 'Done'];
  return {
    version: 1,
    seq: 8,
    settings: { simulatorEnabled: false },
    agents: [
      { id: 'rumi', name: 'Rumi', role: 'Coordinator', tags: ['coordinator'], status: 'online' },
      { id: 'hermes', name: 'Hermes', role: 'Verifier', tags: ['verifier'], status: 'online' },
    ],
    tasks: statuses.map((status, i) => ({
      id: `task-${i + 1}`,
      title: `Task ${i + 1} (${status})`,
      description: '',
      assigneeId: 'rumi',
      priority: 'High',
      status,
      reviewerId: null,
      createdAt: `2025-02-0${i + 1}T00:00:00.000Z`,
      consecutiveRejections: 0,
      needsAttention: false,
    })),
    handoffs: [
      {
        id: 'handoff-1',
        taskId: 'task-2',
        fromAgentId: null,
        toAgentId: 'rumi',
        note: 'Start the build',
        at: '2025-02-02T09:00:00.000Z',
        seq: 4,
      },
    ],
    verdicts: [],
    notes: [],
    events: [
      {
        id: 'event-1',
        seq: 1,
        at: '2025-02-01T00:00:00.000Z',
        type: 'task_created',
        taskId: 'task-1',
        taskTitle: 'Task 1 (Queued)',
        agentId: 'rumi',
        summary: 'Created Task 1 (Queued)',
      },
    ],
  };
}

function writeFixture(doc) {
  const text = typeof doc === 'string' ? doc : JSON.stringify(doc, null, 2);
  fs.writeFileSync(file, text);
  return fs.readFileSync(file);
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

describe('createFileStore.load: Schema_Version 1 migration', () => {
  it('writes the backup first, then the migrated document', () => {
    const original = writeFixture(v1Document());
    const store = storeWith();

    const state = store.load();

    expect(calls).toHaveLength(2);
    expect(calls[0].path).toBe(backup);
    expect(calls[0].data.equals(original)).toBe(true);
    expect(calls[1].path).not.toBe(file);
    expect(calls[1].path.startsWith(`${file}.`)).toBe(true);
    expect(calls[1].path.endsWith('.tmp')).toBe(true);
    expect(JSON.parse(calls[1].data).version).toBe(2);

    expect(state.version).toBe(2);
    expect(state.tasks.map((t) => t.phase)).toEqual([
      'Planned',
      'Executing',
      'Recovering',
      'Reviewing',
      'Completed',
    ]);
    expect(state.handoffs[0].context).toBeNull();
    expect(readJson(file).version).toBe(2);
    expect(fs.readdirSync(dir).sort()).toEqual(['agentbus.json', 'agentbus.json.v1.bak']);
  });

  it('leaves the original bytes unchanged when the backup write fails', () => {
    const original = writeFixture(v1Document());
    const store = storeWith(recordingWriter({ failOn: (p) => p === backup }));

    expect(() => store.load()).toThrow(StoreLoadError);

    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe(backup);
    expect(fs.readFileSync(file).equals(original)).toBe(true);
    expect(fs.existsSync(backup)).toBe(false);
  });

  it('leaves the original bytes unchanged when the migrated write fails after the backup', () => {
    const original = writeFixture(v1Document());
    const store = storeWith(recordingWriter({ failOn: (p) => p.endsWith('.tmp') }));

    expect(() => store.load()).toThrow(StoreLoadError);

    expect(fs.readFileSync(file).equals(original)).toBe(true);
    expect(fs.readFileSync(backup).equals(original)).toBe(true);
    expect(fs.readdirSync(dir).some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it('never overwrites an existing backup and writes the new one to .v1.bak.2', () => {
    const original = writeFixture(v1Document());
    const oldBackup = Buffer.from('previous backup contents');
    fs.writeFileSync(backup, oldBackup);

    storeWith().load();

    const backupTwo = `${backup}.2`;
    expect(calls[0].path).toBe(backupTwo);
    expect(fs.readFileSync(backup).equals(oldBackup)).toBe(true);
    expect(fs.readFileSync(backupTwo).equals(original)).toBe(true);
  });
});

describe('createFileStore.load: rejected documents perform no write', () => {
  it('throws StoreLoadError for an unknown schema version and writes nothing', () => {
    const original = writeFixture({ ...v1Document(), version: 3 });

    expect(() => storeWith().load()).toThrow(StoreLoadError);

    expect(calls).toHaveLength(0);
    expect(fs.readFileSync(file).equals(original)).toBe(true);
    expect(fs.readdirSync(dir)).toEqual(['agentbus.json']);
  });

  it('throws StoreLoadError for an invalid Schema_Version 2 document and writes nothing', () => {
    const doc = createSeedState();
    doc.tasks = [
      {
        id: 'task-1',
        title: 'Bad phase',
        description: '',
        assigneeId: null,
        priority: 'Low',
        status: 'Queued',
        phase: 'Bogus',
        worktree: null,
        reviewerId: null,
        createdAt: '2025-03-01T00:00:00.000Z',
        consecutiveRejections: 0,
        needsAttention: false,
      },
    ];
    const original = writeFixture(doc);

    expect(() => storeWith().load()).toThrow(StoreLoadError);

    expect(calls).toHaveLength(0);
    expect(fs.readFileSync(file).equals(original)).toBe(true);
  });

  it('throws StoreLoadError for corrupted JSON and leaves the bytes unchanged', () => {
    const original = writeFixture('{"version": 2, "tasks": [');

    expect(() => storeWith().load()).toThrow(StoreLoadError);

    expect(calls).toHaveLength(0);
    expect(fs.readFileSync(file).equals(original)).toBe(true);
  });
});

describe('createFileStore.load: Schema_Version 2 documents', () => {
  it('loads a document that already has agents without rewriting the file', () => {
    const original = writeFixture(createSeedState());

    const state = storeWith().load();

    expect(calls).toHaveLength(0);
    expect(fs.readFileSync(file).equals(original)).toBe(true);
    expect(state.agents.map((a) => a.id)).toEqual(['rumi', 'hermes', 'antigravity', 'lin']);
  });

  it('seeds a Schema_Version 2 document when the file is missing', () => {
    expect(fs.existsSync(file)).toBe(false);

    const state = storeWith().load();

    expect(calls).toHaveLength(1);
    const saved = readJson(file);
    expect(saved.version).toBe(2);
    expect(saved.agents.map((a) => a.name)).toEqual(['Rumi', 'Hermes', 'Antigravity', 'Lin']);
    expect(saved.tasks).toEqual([]);
    expect(saved.dependencies).toEqual([]);
    expect(saved.recoveries).toEqual([]);
    expect(state.version).toBe(2);
    expect(fs.existsSync(backup)).toBe(false);
  });
});
