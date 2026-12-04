import { describe, expect, it } from 'vitest';
import { createSeedState } from '../store/seed.js';
import { coordinationTimeline, queryActivity } from './activity.js';
import { addDependency, removeDependency } from './dependencies.js';
import { setAssignee } from './handoffs.js';
import { setPhase } from './phase.js';
import { recordRecovery } from './recovery.js';
import { changeStatus, createTask, deleteTask } from './tasks.js';
import { setWorktree } from './worktree.js';

/**
 * Deterministic tests for the Coordination_Timeline and the activity query (Req 18.1 to 18.4).
 * Time and ids come from an injected ctx. Nothing is read from or written to disk.
 */

function makeCtx(start = 1_000) {
  const clock = { time: start };
  let counter = 0;
  return {
    clock,
    now: () => clock.time,
    newId: () => {
      counter += 1;
      return `id-${String(counter).padStart(4, '0')}`;
    },
  };
}

const RECOVERY_INPUT = Object.freeze({
  failure: 'Migration left a stale index',
  attempted: 'Rebuilt the index',
  nextAction: 'retry',
  safeNextAction: 'Re-run the migration on a copy',
});

/** Build a Task with a coordination history that covers every Coordination_Event_Type. */
function coordinatedScenario() {
  const ctx = makeCtx(1_000);
  let s = createSeedState();
  const created = createTask(s, { title: 'Ship API', priority: 'High' }, ctx);
  s = created.state;
  const taskId = created.result.id;
  const prereq = createTask(s, { title: 'Schema', priority: 'Medium' }, ctx);
  s = prereq.state;
  const prereqId = prereq.result.id;

  s = setAssignee(s, taskId, 'rumi', null, ctx).state;
  s = changeStatus(s, taskId, 'In Progress', { agentId: 'rumi' }, ctx).state;

  ctx.clock.time = 2_000;
  s = setPhase(s, taskId, 'Verifying', ctx).state;
  s = setWorktree(s, taskId, { path: 'worktrees/api', branch: 'feature/api' }, ctx).state;

  ctx.clock.time = 3_000;
  s = addDependency(s, taskId, prereqId, ctx).state;
  s = recordRecovery(s, taskId, RECOVERY_INPUT, ctx).state;

  ctx.clock.time = 4_000;
  s = removeDependency(s, taskId, prereqId, ctx).state;

  return { ctx, state: s, taskId, prereqId };
}

const COORDINATED_TYPES = [
  'task_created',
  'assigned',
  'status_changed',
  'phase_changed',
  'worktree_updated',
  'dependency_added',
  'recovery_recorded',
  'dependency_removed',
];

describe('coordinationTimeline ordering and content', () => {
  it('returns the Task events in ascending (at, seq) order, including coordination event types', () => {
    const { state, taskId } = coordinatedScenario();

    const { taskExists, items } = coordinationTimeline(state, taskId);

    expect(taskExists).toBe(true);
    expect(items.map((e) => e.type)).toEqual(COORDINATED_TYPES);
    expect(items.every((e) => e.taskId === taskId)).toBe(true);
    expect(items.every((e) => e.taskExists === true)).toBe(true);
    const keys = items.map((e) => [e.at, e.seq]);
    expect(keys).toEqual([...keys].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
  });

  it('orders by (at, seq) even when the stored events array is in another order', () => {
    const { state, taskId } = coordinatedScenario();
    const expected = coordinationTimeline(state, taskId).items.map((e) => e.id);

    const reversed = { ...state, events: [...state.events].reverse() };

    expect(coordinationTimeline(reversed, taskId).items.map((e) => e.id)).toEqual(expected);
  });

  it('keeps events with the same timestamp in recording order', () => {
    const { state, taskId } = coordinatedScenario();
    const sameTime = coordinationTimeline(state, taskId).items.filter((e) => e.at === 1_000);

    expect(sameTime.map((e) => e.seq)).toEqual([...sameTime.map((e) => e.seq)].sort((a, b) => a - b));
    expect(sameTime.map((e) => e.type)).toEqual(['task_created', 'assigned', 'status_changed']);
  });

  it('does not include events of other Tasks', () => {
    const { state, taskId, prereqId } = coordinatedScenario();

    const { items } = coordinationTimeline(state, prereqId);

    expect(items.map((e) => e.type)).toEqual(['task_created']);
    expect(items.some((e) => e.taskId === taskId)).toBe(false);
  });
});

describe('coordinationTimeline for a deleted Task', () => {
  it('reports taskExists false and keeps the events, including task_deleted', () => {
    const { ctx, state, taskId } = coordinatedScenario();
    const deleted = deleteTask(state, taskId, ctx).state;

    const { taskExists, items } = coordinationTimeline(deleted, taskId);

    expect(taskExists).toBe(false);
    expect(items.map((e) => e.type)).toEqual([...COORDINATED_TYPES, 'task_deleted']);
    expect(items.every((e) => e.taskExists === false)).toBe(true);
  });

  it('returns no items and taskExists false for an id that never had events', () => {
    expect(coordinationTimeline(createSeedState(), 'never-existed')).toEqual({
      taskExists: false,
      items: [],
    });
  });
});

describe('queryActivity taskId filter', () => {
  function twoTaskScenario() {
    const ctx = makeCtx(1_000);
    let s = createSeedState();
    const a = createTask(s, { title: 'Task A', priority: 'Low', assigneeId: 'rumi' }, ctx);
    s = a.state;
    const b = createTask(s, { title: 'Task B', priority: 'Low', assigneeId: 'hermes' }, ctx);
    s = b.state;
    s = changeStatus(s, a.result.id, 'In Progress', { agentId: 'rumi' }, ctx).state;
    s = changeStatus(s, b.result.id, 'In Progress', { agentId: 'hermes' }, ctx).state;
    s = changeStatus(s, a.result.id, 'Blocked', {}, ctx).state;
    return { state: s, a: a.result.id, b: b.result.id };
  }

  it('returns only the events of the given Task', () => {
    const { state, a } = twoTaskScenario();

    const { items } = queryActivity(state, { taskId: a });

    expect(items.map((e) => e.type)).toEqual(['status_changed', 'status_changed', 'task_created']);
    expect(items.every((e) => e.taskId === a)).toBe(true);
  });

  it('ANDs the taskId filter with the type filter', () => {
    const { state, a } = twoTaskScenario();

    const { items } = queryActivity(state, { taskId: a, type: 'status_changed' });

    expect(items).toHaveLength(2);
    expect(items.every((e) => e.type === 'status_changed' && e.taskId === a)).toBe(true);
  });

  it('ANDs the taskId filter with the agent filter', () => {
    const { state, a, b } = twoTaskScenario();

    const first = queryActivity(state, { taskId: a, agentId: 'rumi' });
    const wrongTask = queryActivity(state, { taskId: a, agentId: 'hermes' });
    const otherTaskOnly = queryActivity(state, { taskId: b, agentId: 'rumi' });

    // Task A was created for rumi and moved to In Progress by rumi. The Blocked move has no agent.
    expect(first.items.map((e) => e.type)).toEqual(['status_changed', 'task_created']);
    expect(first.items.every((e) => e.taskId === a && e.agentId === 'rumi')).toBe(true);
    expect(wrongTask.items).toEqual([]);
    expect(otherTaskOnly.items).toEqual([]);
  });

  it('ANDs all three filters, and reports taskExists false for a deleted Task', () => {
    const { state, a } = twoTaskScenario();

    const exact = queryActivity(state, { taskId: a, type: 'status_changed', agentId: 'rumi' });
    expect(exact.items).toHaveLength(1);
    expect(exact.items[0].meta).toEqual({ from: 'Queued', to: 'In Progress' });

    const none = queryActivity(state, { taskId: a, type: 'handoff', agentId: 'rumi' });
    expect(none.items).toEqual([]);

    const deleted = deleteTask(state, a, makeCtx(9_000)).state;
    const afterDelete = queryActivity(deleted, { taskId: a });
    expect(afterDelete.items.length).toBeGreaterThan(0);
    expect(afterDelete.items.every((e) => e.taskExists === false)).toBe(true);
  });
});
