import { describe, expect, it } from 'vitest';
import { createSeedState } from '../store/seed.js';
import { migrateStore } from '../store/migrate.js';
import { addDependency } from './dependencies.js';
import { handoffContext, setAssignee } from './handoffs.js';
import { recordRecovery } from './recovery.js';
import { submitVerdict } from './review.js';
import { changeStatus, createTask } from './tasks.js';

/**
 * Deterministic tests for Handoff_Context (Req 16.1 to 16.6).
 * The clock and ids come from the injected ctx, so createdAt ties and (at, seq) ties are exact.
 */

function makeCtx(start = 1_000) {
  const clock = { time: start };
  const queued = [];
  let counter = 0;
  return {
    clock,
    queue: (...ids) => queued.push(...ids),
    now: () => clock.time,
    newId: () => {
      if (queued.length > 0) return queued.shift();
      counter += 1;
      return `id-${String(counter).padStart(4, '0')}`;
    },
  };
}

const RECOVERY_INPUT = Object.freeze({
  failure: 'Lint step failed on generated code',
  attempted: 'Regenerated the file once',
  nextAction: 'retry',
  safeNextAction: 'Run lint after regenerating the schema',
});

/** Create a Task at the clock's current time. Returns the new state and the task id. */
function addTask(state, ctx, { id, title, at, assigneeId = null }) {
  ctx.clock.time = at;
  if (id) ctx.queue(id);
  const created = createTask(state, { title, priority: 'Medium', assigneeId }, ctx);
  return { state: created.state, id: created.result.id };
}

/** Move a Queued Task to Done through In Progress, In Review and an Approved verdict. */
function finishTask(state, id, ctx) {
  let s = changeStatus(state, id, 'In Progress', {}, ctx).state;
  s = changeStatus(s, id, 'In Review', { reviewerId: 'rumi' }, ctx).state;
  return submitVerdict(s, id, { verdict: 'Approved', reviewerId: 'rumi' }, ctx).state;
}

describe('handoffContext unmet prerequisites', () => {
  it('lists only unfinished direct prerequisites, with status, sorted by createdAt then id', () => {
    const ctx = makeCtx();
    let s = createSeedState();
    ({ state: s } = addTask(s, ctx, { id: 'dependent', title: 'Dependent', at: 1_000 }));
    ({ state: s } = addTask(s, ctx, { id: 'indirect', title: 'Indirect', at: 500 }));
    ({ state: s } = addTask(s, ctx, { id: 'alpha-late', title: 'Alpha late', at: 3_000 }));
    ({ state: s } = addTask(s, ctx, { id: 'zeta-early', title: 'Zeta early', at: 2_000 }));
    ({ state: s } = addTask(s, ctx, { id: 'beta-tie', title: 'Beta tie', at: 2_000 }));
    ({ state: s } = addTask(s, ctx, { id: 'done-one', title: 'Done one', at: 2_000 }));

    // zeta-early is In Progress; done-one is Done; the rest are Queued.
    s = changeStatus(s, 'zeta-early', 'In Progress', {}, ctx).state;
    s = finishTask(s, 'done-one', ctx);

    s = addDependency(s, 'dependent', 'alpha-late', ctx).state;
    s = addDependency(s, 'dependent', 'zeta-early', ctx).state;
    s = addDependency(s, 'dependent', 'beta-tie', ctx).state;
    s = addDependency(s, 'dependent', 'done-one', ctx).state;
    // A prerequisite of a prerequisite is not a direct prerequisite of the dependent.
    s = addDependency(s, 'zeta-early', 'indirect', ctx).state;

    const { unmetPrerequisites } = handoffContext(s, 'dependent');

    expect(unmetPrerequisites).toEqual([
      { taskId: 'beta-tie', title: 'Beta tie', status: 'Queued' },
      { taskId: 'zeta-early', title: 'Zeta early', status: 'In Progress' },
      { taskId: 'alpha-late', title: 'Alpha late', status: 'Queued' },
    ]);
  });

  it('returns an empty prerequisite list and a null recovery for a Task with neither', () => {
    const ctx = makeCtx();
    const { state } = addTask(createSeedState(), ctx, { id: 'solo', title: 'Solo', at: 1_000 });

    expect(handoffContext(state, 'solo')).toEqual({ unmetPrerequisites: [], latestRecovery: null });
  });

  it('reports not_found for a missing Task', () => {
    let caught;
    try {
      handoffContext(createSeedState(), 'missing');
    } catch (err) {
      caught = err;
    }
    expect(caught?.code).toBe('not_found');
  });
});

describe('handoffContext latest recovery', () => {
  it('returns the record with the greatest (at, seq) for the Task, not the last one in the array', () => {
    const ctx = makeCtx();
    let s = addTask(createSeedState(), ctx, { id: 'work', title: 'Work', at: 1_000 }).state;
    s = addTask(s, ctx, { id: 'other', title: 'Other', at: 1_000 }).state;
    s = changeStatus(s, 'work', 'In Progress', {}, ctx).state;
    s = changeStatus(s, 'other', 'In Progress', {}, ctx).state;

    ctx.clock.time = 2_000;
    s = recordRecovery(s, 'work', { ...RECOVERY_INPUT, failure: 'first at 2000' }, ctx).state;
    ctx.clock.time = 1_500;
    s = recordRecovery(s, 'work', { ...RECOVERY_INPUT, failure: 'earlier time' }, ctx).state;
    ctx.clock.time = 3_000;
    s = recordRecovery(s, 'other', { ...RECOVERY_INPUT, failure: 'other task later' }, ctx).state;
    ctx.clock.time = 2_000;
    const newest = recordRecovery(s, 'work', { ...RECOVERY_INPUT, failure: 'same time, later seq' }, ctx);
    s = newest.state;

    const reversed = { ...s, recoveries: [...s.recoveries].reverse() };

    expect(handoffContext(s, 'work').latestRecovery).toEqual(newest.result);
    expect(handoffContext(reversed, 'work').latestRecovery).toEqual(newest.result);
    expect(handoffContext(s, 'work').latestRecovery.failure).toBe('same time, later seq');
  });
});

describe('handoff storage of context', () => {
  it('stores the context in the same transition as a re-assignment Handoff', () => {
    const ctx = makeCtx();
    let s = addTask(createSeedState(), ctx, { id: 'build', title: 'Build', at: 1_000, assigneeId: 'rumi' }).state;
    s = addTask(s, ctx, { id: 'schema', title: 'Schema', at: 1_000 }).state;
    s = addDependency(s, 'build', 'schema', ctx).state;
    s = changeStatus(s, 'build', 'In Progress', {}, ctx).state;
    ctx.clock.time = 2_000;
    s = recordRecovery(s, 'build', RECOVERY_INPUT, ctx).state;

    const expected = handoffContext(s, 'build');
    const { state, events } = setAssignee(s, 'build', 'hermes', 'Taking over after the schema fix', ctx);

    expect(state.handoffs).toHaveLength(1);
    expect(state.handoffs[0].note).toBe('Taking over after the schema fix');
    expect(state.handoffs[0].context).toEqual(expected);
    expect(state.handoffs[0].context.unmetPrerequisites).toEqual([
      { taskId: 'schema', title: 'Schema', status: 'Queued' },
    ]);
    expect(state.handoffs[0].context.latestRecovery.failure).toBe(RECOVERY_INPUT.failure);
    expect(events.map((e) => e.type)).toEqual(['handoff']);
  });

  it('stores an empty context on an unassign Handoff with no prerequisites or recovery', () => {
    const ctx = makeCtx();
    const { state: s } = addTask(createSeedState(), ctx, { id: 'plain', title: 'Plain', at: 1_000, assigneeId: 'lin' });

    const { state } = setAssignee(s, 'plain', null, 'Releasing this task', ctx);

    expect(state.handoffs[0].context).toEqual({ unmetPrerequisites: [], latestRecovery: null });
  });

  it('stores no Handoff and no context on a first assignment', () => {
    const ctx = makeCtx();
    const { state: s } = addTask(createSeedState(), ctx, { id: 'fresh', title: 'Fresh', at: 1_000 });

    const { state, events } = setAssignee(s, 'fresh', 'rumi', null, ctx);

    expect(state.handoffs).toHaveLength(0);
    expect(events.map((e) => e.type)).toEqual(['assigned']);
  });
});

describe('Handoffs stored before this change', () => {
  it('have no context field, and the migration sets context to null without changing other fields', () => {
    const legacyHandoff = {
      id: 'handoff-legacy',
      taskId: 'task-legacy',
      fromAgentId: 'rumi',
      toAgentId: 'hermes',
      note: 'Picking this up',
      at: 1_500,
      seq: 2,
    };
    const v1Document = {
      version: 1,
      seq: 2,
      settings: { simulatorEnabled: false },
      agents: createSeedState().agents,
      tasks: [
        {
          id: 'task-legacy',
          title: 'Legacy task',
          description: '',
          assigneeId: 'hermes',
          priority: 'Low',
          status: 'In Progress',
          reviewerId: null,
          createdAt: 1_000,
          consecutiveRejections: 0,
          needsAttention: false,
        },
      ],
      handoffs: [legacyHandoff],
      verdicts: [],
      notes: [],
      events: [],
    };

    expect('context' in legacyHandoff).toBe(false);

    const { doc, migrated } = migrateStore(v1Document);

    expect(migrated).toBe(true);
    expect(doc.handoffs).toEqual([{ ...legacyHandoff, context: null }]);
    expect(doc.handoffs[0].context).toBeNull();
  });
});
