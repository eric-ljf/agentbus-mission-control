import { describe, it, expect } from 'vitest';
import { migrateStore, MigrationError } from './migrate.js';
import { defaultPhaseFor } from '../domain/phase.js';

const STATUSES = ['Queued', 'In Progress', 'Blocked', 'In Review', 'Done'];

/** Schema_Version 1 fixture: one Task per status, plus Handoffs, Verdicts, notes and events. */
function v1Fixture() {
  const tasks = STATUSES.map((status, i) => ({
    id: `task-${i + 1}`,
    title: `Task in ${status}`,
    description: '',
    assigneeId: i === 0 ? null : 'rumi',
    priority: 'Medium',
    status,
    reviewerId: null,
    createdAt: `2025-01-0${i + 1}T00:00:00.000Z`,
    consecutiveRejections: i === 3 ? 1 : 0,
    needsAttention: false,
  }));
  return {
    version: 1,
    seq: 20,
    settings: { simulatorEnabled: false },
    agents: [
      { id: 'rumi', name: 'Rumi', role: 'Coordinator', tags: ['coordinator'], status: 'online' },
    ],
    tasks,
    handoffs: [
      {
        id: 'handoff-1',
        taskId: 'task-2',
        fromAgentId: null,
        toAgentId: 'rumi',
        note: 'Take over the build',
        at: '2025-01-02T10:00:00.000Z',
        seq: 5,
      },
    ],
    verdicts: [
      {
        id: 'verdict-1',
        taskId: 'task-4',
        verdict: 'Rejected',
        comment: 'Needs tests',
        reviewerId: 'hermes',
        at: '2025-01-04T12:00:00.000Z',
        seq: 9,
      },
    ],
    notes: [
      {
        id: 'note-1',
        taskId: 'task-2',
        text: 'Halfway there',
        authorAgentId: 'rumi',
        at: '2025-01-02T11:00:00.000Z',
        seq: 7,
      },
    ],
    events: [
      {
        id: 'event-1',
        seq: 1,
        at: '2025-01-01T00:00:00.000Z',
        type: 'task_created',
        taskId: 'task-1',
        taskTitle: 'Task in Queued',
        agentId: null,
        summary: 'Created Task in Queued',
      },
      {
        id: 'event-2',
        seq: 2,
        at: '2025-01-02T00:00:00.000Z',
        type: 'status_changed',
        taskId: 'task-2',
        taskTitle: 'Task in In Progress',
        agentId: 'rumi',
        summary: 'Task in In Progress: Queued → In Progress',
        meta: { from: 'Queued', to: 'In Progress' },
      },
    ],
  };
}

describe('migrateStore: Schema_Version 1 documents', () => {
  it('adds the phase for each status, worktree null, handoff context null, and empty collections', () => {
    const v1 = v1Fixture();
    const { doc, migrated } = migrateStore(v1);

    expect(migrated).toBe(true);
    expect(doc.version).toBe(2);

    expect(doc.tasks).toHaveLength(STATUSES.length);
    for (const task of doc.tasks) {
      expect(task.phase).toBe(defaultPhaseFor(task.status));
      expect(task.worktree).toBeNull();
    }
    expect(doc.tasks.map((t) => [t.status, t.phase])).toEqual([
      ['Queued', 'Planned'],
      ['In Progress', 'Executing'],
      ['Blocked', 'Recovering'],
      ['In Review', 'Reviewing'],
      ['Done', 'Completed'],
    ]);

    for (const handoff of doc.handoffs) {
      expect(handoff.context).toBeNull();
    }

    expect(doc.dependencies).toEqual([]);
    expect(doc.recoveries).toEqual([]);
  });

  it('keeps every existing record unchanged apart from the added fields', () => {
    const v1 = v1Fixture();
    const { doc } = migrateStore(v1);

    expect(doc.agents).toEqual(v1.agents);
    expect(doc.verdicts).toEqual(v1.verdicts);
    expect(doc.notes).toEqual(v1.notes);
    expect(doc.events).toEqual(v1.events);
    expect(doc.seq).toBe(v1.seq);
    expect(doc.settings).toEqual(v1.settings);

    doc.tasks.forEach((task, i) => {
      const { phase, worktree, ...rest } = task;
      expect(rest).toEqual(v1.tasks[i]);
    });
    doc.handoffs.forEach((handoff, i) => {
      const { context, ...rest } = handoff;
      expect(rest).toEqual(v1.handoffs[i]);
    });
  });

  it('does not mutate the input document', () => {
    const v1 = v1Fixture();
    const snapshot = structuredClone(v1);
    migrateStore(v1);
    expect(v1).toEqual(snapshot);
  });
});

describe('migrateStore: Schema_Version 2 documents', () => {
  it('returns the same document unchanged with migrated false', () => {
    const v2 = {
      version: 2,
      seq: 0,
      settings: { simulatorEnabled: false },
      agents: [],
      tasks: [],
      handoffs: [],
      verdicts: [],
      notes: [],
      events: [],
      dependencies: [],
      recoveries: [],
    };
    const snapshot = structuredClone(v2);

    const result = migrateStore(v2);

    expect(result.migrated).toBe(false);
    expect(result.doc).toBe(v2);
    expect(result.doc).toEqual(snapshot);
  });
});

describe('migrateStore: rejected inputs', () => {
  it.each([
    ['version 0', { version: 0, tasks: [] }],
    ['version 3', { version: 3, tasks: [] }],
    ['a missing version', { tasks: [] }],
  ])('throws MigrationError for %s', (_label, doc) => {
    expect(() => migrateStore(doc)).toThrow(MigrationError);
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'agentbus'],
    ['a number', 42],
  ])('throws MigrationError for a non-object (%s)', (_label, doc) => {
    expect(() => migrateStore(doc)).toThrow(MigrationError);
  });
});
