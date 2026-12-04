import { describe, expect, it } from 'vitest';
import { DomainError } from './errors.js';
import { buildExecutionPlan } from './plan.js';
import { defaultPhaseFor } from './phase.js';

/**
 * Deterministic unit tests for buildExecutionPlan (Requirements 19.1 to 19.8, 20.3, 20.4,
 * 22.3, 22.4). Every timestamp is fixed, and the tests use no randomness, timers or network.
 */

const at = (minute) => `2024-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`;

/** Build a Task. The phase defaults to the one its status enters (design phase table). */
function task(id, createdAt, overrides = {}) {
  const status = overrides.status ?? 'Queued';
  return {
    id,
    title: `Task ${id.slice('task-'.length).toUpperCase()}`,
    status,
    phase: defaultPhaseFor(status),
    assigneeId: null,
    needsAttention: false,
    createdAt,
    ...overrides,
  };
}

/** Dependency edge: `taskId` waits on `dependsOnTaskId`. */
function dependsOn(taskId, dependsOnTaskId) {
  return { id: `dep-${taskId}-${dependsOnTaskId}`, taskId, dependsOnTaskId, createdAt: at(0), seq: 0 };
}

function agent(id, name) {
  return { id, name, role: 'Engineer', status: 'online', tags: [] };
}

function makeState(tasks, { dependencies = [], handoffs = [], agents = [] } = {}) {
  return { version: 2, agents, tasks, dependencies, handoffs, recoveries: [], events: [], seq: 0 };
}

/** Return the error thrown by fn. Fails the test when fn does not throw. */
function errorOf(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('Expected the call to throw a DomainError');
}

describe('buildExecutionPlan: wave layering', () => {
  it('places a chain A -> B -> C in waves 0, 1 and 2, with only A ready in wave 0', () => {
    const state = makeState(
      [task('task-a', at(1)), task('task-b', at(2)), task('task-c', at(3))],
      { dependencies: [dependsOn('task-b', 'task-a'), dependsOn('task-c', 'task-b')] },
    );

    const plan = buildExecutionPlan(state);

    expect(plan.waves.map((w) => w.index)).toEqual([0, 1, 2]);
    expect(plan.waves.map((w) => w.tasks.map((t) => t.id))).toEqual([['task-a'], ['task-b'], ['task-c']]);

    expect(plan.waves[0].tasks[0]).toMatchObject({ readiness: 'ready', reason: null });
    expect(plan.waves[1].tasks[0]).toMatchObject({ readiness: 'waiting', reason: 'waiting_on' });
    expect(plan.waves[2].tasks[0]).toMatchObject({ readiness: 'waiting', reason: 'waiting_on' });
    expect(plan.waves[2].tasks[0].prerequisites).toEqual([
      { taskId: 'task-b', title: 'Task B', status: 'Queued' },
    ]);
  });

  it('puts the diamond layers {A}, {B, C}, {D} in separate waves, with B and C ordered by createdAt', () => {
    // C has the earlier createdAt but the larger id is B's, so createdAt decides the order.
    const state = makeState(
      [
        task('task-a', at(1)),
        task('task-b', at(3)),
        task('task-c', at(2)),
        task('task-d', at(4)),
      ],
      {
        dependencies: [
          dependsOn('task-b', 'task-a'),
          dependsOn('task-c', 'task-a'),
          dependsOn('task-d', 'task-b'),
          dependsOn('task-d', 'task-c'),
        ],
      },
    );

    const plan = buildExecutionPlan(state);

    expect(plan.waves.map((w) => w.tasks.map((t) => t.id))).toEqual([
      ['task-a'],
      ['task-c', 'task-b'],
      ['task-d'],
    ]);
    expect(plan.waves[1].tasks.map((t) => t.readiness)).toEqual(['waiting', 'waiting']);
  });

  it('places independent tasks in wave 0 ordered by createdAt, with ties broken by id ascending', () => {
    const state = makeState([
      task('task-c', at(2)),
      task('task-b', at(1)),
      task('task-a', at(1)),
    ]);

    const plan = buildExecutionPlan(state);

    expect(plan.waves).toHaveLength(1);
    expect(plan.waves[0].index).toBe(0);
    expect(plan.waves[0].tasks.map((t) => t.id)).toEqual(['task-a', 'task-b', 'task-c']);
    expect(plan.waves[0].tasks.every((t) => t.readiness === 'ready')).toBe(true);
  });

  it('breaks a full createdAt tie by id ascending', () => {
    const state = makeState([task('task-z', at(5)), task('task-m', at(5)), task('task-b', at(5))]);

    const plan = buildExecutionPlan(state);

    expect(plan.waves[0].tasks.map((t) => t.id)).toEqual(['task-b', 'task-m', 'task-z']);
  });

  it('removes a Done prerequisite from the graph, so the dependent Queued task is ready in wave 0', () => {
    const state = makeState(
      [task('task-a', at(1), { status: 'Done' }), task('task-b', at(2))],
      { dependencies: [dependsOn('task-b', 'task-a')] },
    );

    const plan = buildExecutionPlan(state);

    expect(plan.waves).toHaveLength(1);
    expect(plan.waves[0].index).toBe(0);
    expect(plan.waves[0].tasks).toHaveLength(1);
    expect(plan.waves[0].tasks[0]).toMatchObject({ id: 'task-b', readiness: 'ready', reason: null });
    // The Done prerequisite is still listed on the row (Req 20.3), but it does not block the task.
    expect(plan.waves[0].tasks[0].prerequisites).toEqual([
      { taskId: 'task-a', title: 'Task A', status: 'Done' },
    ]);
  });
});

describe('buildExecutionPlan: readiness classification', () => {
  it('classifies a Queued task with needs_attention and no open prerequisite as waiting with reason needs_attention', () => {
    const state = makeState([task('task-a', at(1), { needsAttention: true })]);

    const plan = buildExecutionPlan(state);

    expect(plan.waves[0].tasks[0]).toMatchObject({ readiness: 'waiting', reason: 'needs_attention' });
    expect(plan.hud.waiting).toEqual([
      expect.objectContaining({ taskId: 'task-a', reason: 'needs_attention' }),
    ]);
    expect(plan.hud.counts.ready).toBe(0);
  });

  it('keeps a dependent waiting while its prerequisite is In Progress, and reports the active task with its phase', () => {
    const state = makeState(
      [task('task-a', at(1), { status: 'In Progress', phase: 'Verifying' }), task('task-b', at(2))],
      { dependencies: [dependsOn('task-b', 'task-a')] },
    );

    const plan = buildExecutionPlan(state);

    expect(plan.waves[0].tasks[0]).toMatchObject({
      id: 'task-a',
      readiness: 'active',
      reason: 'Verifying',
    });
    expect(plan.waves[1].tasks[0]).toMatchObject({ id: 'task-b', readiness: 'waiting', reason: 'waiting_on' });
    expect(plan.waves[1].tasks[0].prerequisites).toEqual([
      { taskId: 'task-a', title: 'Task A', status: 'In Progress' },
    ]);
  });

  it('classifies a Blocked task as blocked with its phase as reason', () => {
    const state = makeState([task('task-a', at(1), { status: 'Blocked', phase: 'Recovering' })]);

    const plan = buildExecutionPlan(state);

    expect(plan.waves[0].tasks[0]).toMatchObject({ readiness: 'blocked', reason: 'Recovering' });
    expect(plan.hud.blocked).toEqual([expect.objectContaining({ taskId: 'task-a', phase: 'Recovering' })]);
  });
});

describe('buildExecutionPlan: empty plan', () => {
  it('returns no waves and zero HUD counts with currentWave null when no task is open', () => {
    const plan = buildExecutionPlan(makeState([]));

    expect(plan.waves).toEqual([]);
    expect(plan.hud.currentWave).toBeNull();
    expect(plan.hud.counts).toEqual({ ready: 0, waiting: 0, blocked: 0, active: 0, done: 0 });
    expect(plan.hud.ready).toEqual([]);
    expect(plan.hud.waiting).toEqual([]);
    expect(plan.hud.blocked).toEqual([]);
    expect(plan.hud.active).toEqual([]);
  });
});

describe('buildExecutionPlan: HUD', () => {
  it('counts ready, waiting, blocked, active and done, with currentWave as the lowest open wave', () => {
    const state = makeState(
      [
        task('task-done-1', at(1), { status: 'Done' }),
        task('task-done-2', at(2), { status: 'Done' }),
        task('task-q-ready', at(3)),
        task('task-q-wait', at(4)),
        task('task-q-attn', at(5), { needsAttention: true }),
        task('task-blocked', at(6), { status: 'Blocked', phase: 'Recovering' }),
        task('task-progress', at(7), { status: 'In Progress', assigneeId: 'agent-rumi' }),
        task('task-review', at(8), { status: 'In Review' }),
      ],
      {
        dependencies: [dependsOn('task-q-wait', 'task-q-ready')],
        agents: [agent('agent-rumi', 'Rumi')],
      },
    );

    const { hud } = buildExecutionPlan(state);

    expect(hud.currentWave).toBe(0);
    expect(hud.counts).toEqual({ ready: 1, waiting: 2, blocked: 1, active: 2, done: 2 });
    expect(hud.ready.map((r) => r.taskId)).toEqual(['task-q-ready']);
    expect(hud.waiting.map((r) => r.taskId).sort()).toEqual(['task-q-attn', 'task-q-wait']);
    expect(hud.active).toEqual([
      expect.objectContaining({ taskId: 'task-progress', assigneeName: 'Rumi', phase: 'Executing' }),
      expect.objectContaining({ taskId: 'task-review', assigneeName: 'Unassigned', phase: 'Reviewing' }),
    ]);
  });

  it('counts Done tasks over the whole state when no task is open, and keeps currentWave null', () => {
    const state = makeState([
      task('task-a', at(1), { status: 'Done' }),
      task('task-b', at(2), { status: 'Done' }),
    ]);

    const { hud, waves } = buildExecutionPlan(state);

    expect(waves).toEqual([]);
    expect(hud.currentWave).toBeNull();
    expect(hud.counts.done).toBe(2);
    expect(hud.counts.ready).toBe(0);
  });

  it('flags an In Progress task as started before its dependencies only when a prerequisite is unfinished', () => {
    const state = makeState(
      [
        task('task-a', at(1)),
        task('task-done', at(2), { status: 'Done' }),
        task('task-p1', at(3), { status: 'In Progress' }),
        task('task-p2', at(4), { status: 'In Progress' }),
        task('task-p3', at(5), { status: 'In Progress' }),
      ],
      {
        dependencies: [
          dependsOn('task-p1', 'task-a'),
          dependsOn('task-p3', 'task-done'),
        ],
      },
    );

    const { hud } = buildExecutionPlan(state);
    const flagged = Object.fromEntries(
      hud.active.map((row) => [row.taskId, row.startedBeforeDependencies]),
    );

    expect(flagged).toEqual({
      'task-p1': true,
      'task-p2': false,
      'task-p3': false,
    });
  });
});

describe('buildExecutionPlan: team', () => {
  it('groups open tasks per agent in (createdAt, id) order, adds an unassigned group, and excludes Done tasks', () => {
    const state = makeState(
      [
        task('task-3', at(3), { assigneeId: 'agent-rumi' }),
        task('task-1', at(1), { assigneeId: 'agent-rumi', status: 'In Progress' }),
        task('task-2', at(2), { assigneeId: 'agent-hermes' }),
        task('task-4', at(4)),
        task('task-5', at(5), { status: 'Done' }),
        task('task-6', at(6), { status: 'Done', assigneeId: 'agent-hermes' }),
      ],
      {
        agents: [agent('agent-rumi', 'Rumi'), agent('agent-hermes', 'Hermes'), agent('agent-lin', 'Lin')],
      },
    );

    const { team } = buildExecutionPlan(state);

    expect(team.groups.map((g) => ({ agentId: g.agentId, name: g.name, ids: g.tasks.map((t) => t.id) }))).toEqual([
      { agentId: 'agent-rumi', name: 'Rumi', ids: ['task-1', 'task-3'] },
      { agentId: 'agent-hermes', name: 'Hermes', ids: ['task-2'] },
      { agentId: 'agent-lin', name: 'Lin', ids: [] },
    ]);
    expect(team.groups[0].tasks[0]).toEqual({
      id: 'task-1',
      title: 'Task 1',
      status: 'In Progress',
      phase: 'Executing',
    });
    expect(team.unassigned.map((t) => t.id)).toEqual(['task-4']);
  });
});

describe('buildExecutionPlan: wave handoff context', () => {
  it('lists every prerequisite, Done ones included, with its latest Handoff note by (at, seq) or null', () => {
    const state = makeState(
      [
        task('task-a', at(1), { status: 'Done' }),
        task('task-b', at(2), { status: 'Done' }),
        task('task-t', at(3)),
        task('task-u', at(4)),
      ],
      {
        dependencies: [
          dependsOn('task-t', 'task-a'),
          dependsOn('task-t', 'task-b'),
          dependsOn('task-u', 'task-a'),
        ],
        // Stored out of order on purpose. Note `first` has the later seq but the earlier at,
        // so the latest handoff is the one with the greatest at, then seq (note `second`).
        handoffs: [
          { id: 'h-older', taskId: 'task-a', fromAgentId: null, toAgentId: null, note: 'older by time', context: null, at: at(9), seq: 9 },
          { id: 'h-second', taskId: 'task-a', fromAgentId: null, toAgentId: null, note: 'second', context: null, at: at(10), seq: 7 },
          { id: 'h-first', taskId: 'task-a', fromAgentId: null, toAgentId: null, note: 'first', context: null, at: at(10), seq: 5 },
        ],
      },
    );

    const { waves } = buildExecutionPlan(state);

    expect(waves).toHaveLength(1);
    expect(waves[0].contextHandoff).toEqual([
      { taskId: 'task-a', title: 'Task A', latestHandoffNote: 'second' },
      { taskId: 'task-b', title: 'Task B', latestHandoffNote: null },
    ]);
  });
});

describe('buildExecutionPlan: wave checkpoint', () => {
  it('is pending with three requires entries when no task in the wave is Blocked or needs attention', () => {
    const state = makeState([task('task-a', at(1))]);

    const [wave] = buildExecutionPlan(state).waves;

    expect(wave.checkpoint.id).toBe('wave-0');
    expect(wave.checkpoint.status).toBe('pending');
    expect(wave.checkpoint.requires).toHaveLength(3);
    expect(wave.checkpoint.requires.every((r) => typeof r === 'string' && r.length > 0)).toBe(true);
  });

  it('is blocked for a wave holding a Blocked task, and pending for the next wave with no blocked task', () => {
    const state = makeState(
      [task('task-a', at(1), { status: 'Blocked', phase: 'Recovering' }), task('task-b', at(2))],
      { dependencies: [dependsOn('task-b', 'task-a')] },
    );

    const { waves } = buildExecutionPlan(state);

    expect(waves[0].checkpoint.status).toBe('blocked');
    expect(waves[1].checkpoint.status).toBe('pending');
  });

  it('is blocked when a task in the wave has its needs-attention flag set', () => {
    const state = makeState([task('task-a', at(1), { needsAttention: true })]);

    const [wave] = buildExecutionPlan(state).waves;

    expect(wave.checkpoint.status).toBe('blocked');
  });
});

describe('buildExecutionPlan: stored cycle', () => {
  it('throws a conflict DomainError with reason dependency_cycle and returns no plan', () => {
    const state = makeState(
      [task('task-a', at(1)), task('task-b', at(2))],
      { dependencies: [dependsOn('task-a', 'task-b'), dependsOn('task-b', 'task-a')] },
    );

    let plan;
    const err = errorOf(() => {
      plan = buildExecutionPlan(state);
    });

    expect(plan).toBeUndefined();
    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe('conflict');
    expect(err.reason).toBe('dependency_cycle');
    expect(err.cycle).toEqual(['task-a', 'task-b', 'task-a']);
    expect(err.message).toBe('Dependency cycle: Task A -> Task B -> Task A');
  });
});
