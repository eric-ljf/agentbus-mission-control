import { describe, expect, it } from 'vitest';
import { addDependency, findDependencyCycle, removeDependency } from './dependencies.js';
import { deleteTask } from './tasks.js';

/**
 * Deterministic unit tests for Dependency validation, cycle detection, and deletion cleanup
 * (Requirements 14.1 to 14.6, 15.1, 15.2, 15.5). No randomness, timers, or property generators.
 */

function makeCtx() {
  let counter = 0;
  return { now: () => 1000, newId: () => `ev-${++counter}` };
}

function task(id, title, createdAt, status = 'Queued') {
  return { id, title, status, createdAt, assigneeId: null };
}

function makeState(tasks, dependencies = []) {
  return { tasks, events: [], seq: 0, dependencies };
}

function storedEdge(taskId, dependsOnTaskId, seq) {
  return { id: `dep-${seq}`, taskId, dependsOnTaskId, createdAt: 1000, seq };
}

/** Apply addDependency for each [taskId, dependsOnTaskId] pair and return the final state. */
function addEdges(state, pairs, ctx) {
  return pairs.reduce((s, [taskId, dependsOnTaskId]) => addDependency(s, taskId, dependsOnTaskId, ctx).state, state);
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

const snapshot = (value) => JSON.stringify(value);

describe('addDependency validation', () => {
  it('rejects a self dependency with validation error, field dependsOnTaskId, reason dependency_self', () => {
    const state = makeState([task('a', 'Task A', 1), task('b', 'Task B', 2)]);
    const before = snapshot(state);

    const err = errorOf(() => addDependency(state, 'a', 'a', makeCtx()));

    expect(err.code).toBe('validation');
    expect(err.field).toBe('dependsOnTaskId');
    expect(err.reason).toBe('dependency_self');
    expect(snapshot(state)).toBe(before);
    expect(state.events).toHaveLength(0);
  });

  it('returns not_found with field taskId when the dependent task is missing', () => {
    const state = makeState([task('b', 'Task B', 1)]);
    const before = snapshot(state);

    const err = errorOf(() => addDependency(state, 'missing', 'b', makeCtx()));

    expect(err.code).toBe('not_found');
    expect(err.field).toBe('taskId');
    expect(snapshot(state)).toBe(before);
    expect(state.events).toHaveLength(0);
  });

  it('returns not_found with field dependsOnTaskId when the prerequisite is missing', () => {
    const state = makeState([task('a', 'Task A', 1)]);
    const before = snapshot(state);

    const err = errorOf(() => addDependency(state, 'a', 'missing', makeCtx()));

    expect(err.code).toBe('not_found');
    expect(err.field).toBe('dependsOnTaskId');
    expect(snapshot(state)).toBe(before);
    expect(state.events).toHaveLength(0);
  });

  it('rejects a Done dependent with conflict reason task_done', () => {
    const state = makeState([task('a', 'Task A', 1, 'Done'), task('b', 'Task B', 2)]);
    const before = snapshot(state);

    const err = errorOf(() => addDependency(state, 'a', 'b', makeCtx()));

    expect(err.code).toBe('conflict');
    expect(err.reason).toBe('task_done');
    expect(snapshot(state)).toBe(before);
    expect(state.events).toHaveLength(0);
  });

  it('rejects a duplicate edge with conflict reason dependency_exists and keeps the first edge only', () => {
    const ctx = makeCtx();
    const state = makeState([task('a', 'Task A', 1), task('b', 'Task B', 2)]);
    const once = addDependency(state, 'a', 'b', ctx).state;
    const before = snapshot(once);

    const err = errorOf(() => addDependency(once, 'a', 'b', ctx));

    expect(err.code).toBe('conflict');
    expect(err.reason).toBe('dependency_exists');
    expect(snapshot(once)).toBe(before);
    expect(once.dependencies).toHaveLength(1);
    expect(once.events).toHaveLength(1);
  });

  it('reports the reverse of an existing edge as a cycle, not as a duplicate', () => {
    const ctx = makeCtx();
    const state = makeState([task('a', 'Task A', 1), task('b', 'Task B', 2)]);

    const once = addDependency(state, 'a', 'b', ctx).state;
    const err = errorOf(() => addDependency(once, 'b', 'a', ctx));

    // The reverse edge closes a two-task cycle, so it is rejected as a cycle, not a duplicate.
    expect(err.reason).toBe('dependency_cycle');
  });
});

describe('removeDependency validation', () => {
  it('returns not_found with field dependsOnTaskId when the edge does not exist', () => {
    const state = makeState([task('a', 'Task A', 1), task('b', 'Task B', 2)]);
    const before = snapshot(state);

    const err = errorOf(() => removeDependency(state, 'a', 'b', makeCtx()));

    expect(err.code).toBe('not_found');
    expect(err.field).toBe('dependsOnTaskId');
    expect(snapshot(state)).toBe(before);
    expect(state.events).toHaveLength(0);
  });

  it('returns not_found when only the reverse edge is stored', () => {
    const state = makeState(
      [task('a', 'Task A', 1), task('b', 'Task B', 2)],
      [storedEdge('b', 'a', 1)],
    );

    const err = errorOf(() => removeDependency(state, 'a', 'b', makeCtx()));

    expect(err.code).toBe('not_found');
    expect(state.dependencies).toHaveLength(1);
  });
});

describe('dependency cycles', () => {
  it('rejects a direct cycle with reason dependency_cycle and cycle [B, A, B], leaving state unchanged', () => {
    const ctx = makeCtx();
    const state = makeState([task('a', 'Task A', 1), task('b', 'Task B', 2)]);
    const waitsOnB = addDependency(state, 'a', 'b', ctx).state;
    const before = snapshot(waitsOnB);

    const err = errorOf(() => addDependency(waitsOnB, 'b', 'a', ctx));

    expect(err.code).toBe('validation');
    expect(err.reason).toBe('dependency_cycle');
    expect(err.cycle).toEqual(['b', 'a', 'b']);
    expect(snapshot(waitsOnB)).toBe(before);
    expect(waitsOnB.dependencies).toHaveLength(1);
    expect(waitsOnB.events).toHaveLength(1);
  });

  it('rejects an indirect three-task cycle with a four-id path whose first and last ids match', () => {
    const ctx = makeCtx();
    const state = addEdges(
      makeState([task('a', 'Task A', 1), task('b', 'Task B', 2), task('c', 'Task C', 3)]),
      [
        ['a', 'b'],
        ['b', 'c'],
      ],
      ctx,
    );
    const before = snapshot(state);

    const err = errorOf(() => addDependency(state, 'c', 'a', ctx));

    expect(err.code).toBe('validation');
    expect(err.reason).toBe('dependency_cycle');
    expect(err.cycle).toEqual(['c', 'a', 'b', 'c']);
    expect(err.cycle).toHaveLength(4);
    expect(err.cycle[0]).toBe(err.cycle[err.cycle.length - 1]);
    expect(snapshot(state)).toBe(before);
    expect(state.dependencies).toHaveLength(2);
  });

  it('accepts a diamond (A->B, A->C, B->D, C->D) with no cycle reported', () => {
    const ctx = makeCtx();
    const state = addEdges(
      makeState([
        task('a', 'Task A', 1),
        task('b', 'Task B', 2),
        task('c', 'Task C', 3),
        task('d', 'Task D', 4),
      ]),
      [
        ['a', 'b'],
        ['a', 'c'],
        ['b', 'd'],
        ['c', 'd'],
      ],
      ctx,
    );

    expect(state.dependencies).toHaveLength(4);
    expect(state.events).toHaveLength(4);
    expect(findDependencyCycle(state)).toBeNull();
  });

  it('builds the cycle message from task titles joined by " -> " and ending with the first title', () => {
    const ctx = makeCtx();
    const state = makeState([task('api', 'Ship API', 1), task('tests', 'Write tests', 2)]);
    const testsWaitOnApi = addDependency(state, 'tests', 'api', ctx).state;

    const err = errorOf(() => addDependency(testsWaitOnApi, 'api', 'tests', ctx));

    expect(err.message).toBe('Dependency cycle: Ship API -> Write tests -> Ship API');
    expect(err.cycle).toEqual(['api', 'tests', 'api']);
  });

  it('finds the stored cycle with findDependencyCycle, in the deterministic (createdAt, id) order', () => {
    const state = makeState(
      [task('a', 'Task A', 1), task('b', 'Task B', 2)],
      [storedEdge('a', 'b', 1), storedEdge('b', 'a', 2)],
    );

    expect(findDependencyCycle(state)).toEqual(['a', 'b', 'a']);
  });

  it('accepts removing an edge while a stored cycle exists, and the cycle is gone afterwards', () => {
    const ctx = makeCtx();
    const state = makeState(
      [task('a', 'Task A', 1), task('b', 'Task B', 2)],
      [storedEdge('a', 'b', 1), storedEdge('b', 'a', 2)],
    );
    expect(findDependencyCycle(state)).not.toBeNull();
    const before = snapshot(state);

    const result = removeDependency(state, 'a', 'b', ctx);

    expect(snapshot(state)).toBe(before);
    expect(result.state.dependencies).toEqual([storedEdge('b', 'a', 2)]);
    expect(result.state.events).toHaveLength(1);
    expect(result.state.events[0].type).toBe('dependency_removed');
    expect(findDependencyCycle(result.state)).toBeNull();
  });
});

describe('deleteTask dependency cleanup', () => {
  it('removes every edge touching the deleted task, keeps other edges, and records one task_deleted event', () => {
    const ctx = makeCtx();
    const state = addEdges(
      makeState([
        task('a', 'Task A', 1),
        task('b', 'Task B', 2),
        task('c', 'Task C', 3),
        task('d', 'Task D', 4),
      ]),
      [
        ['a', 'b'],
        ['b', 'c'],
        ['c', 'd'],
        ['a', 'd'],
      ],
      ctx,
    );
    const eventsBefore = state.events.length;

    const result = deleteTask(state, 'b', ctx);

    expect(result.state.tasks.map((t) => t.id)).toEqual(['a', 'c', 'd']);
    expect(result.state.dependencies.map((e) => [e.taskId, e.dependsOnTaskId])).toEqual([
      ['c', 'd'],
      ['a', 'd'],
    ]);
    expect(result.state.events).toHaveLength(eventsBefore + 1);
    const added = result.state.events.at(-1);
    expect(added.type).toBe('task_deleted');
    expect(added.taskId).toBe('b');
    expect(result.state.events.filter((e) => e.type === 'dependency_removed')).toHaveLength(0);
  });
});

describe('input immutability', () => {
  it('does not mutate the input state on successful addDependency, removeDependency, deleteTask, or findDependencyCycle', () => {
    const ctx = makeCtx();
    const base = addEdges(
      makeState([task('a', 'Task A', 1), task('b', 'Task B', 2), task('c', 'Task C', 3)]),
      [
        ['a', 'b'],
        ['b', 'c'],
      ],
      ctx,
    );

    const beforeAdd = snapshot(base);
    addDependency(base, 'a', 'c', ctx);
    expect(snapshot(base)).toBe(beforeAdd);

    const beforeRemove = snapshot(base);
    removeDependency(base, 'a', 'b', ctx);
    expect(snapshot(base)).toBe(beforeRemove);

    const beforeDelete = snapshot(base);
    deleteTask(base, 'b', ctx);
    expect(snapshot(base)).toBe(beforeDelete);

    const beforeCycle = snapshot(base);
    findDependencyCycle(base);
    expect(snapshot(base)).toBe(beforeCycle);
  });
});
