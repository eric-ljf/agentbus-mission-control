import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { buildExecutionPlan } from './plan.js';

// Feature: agentbus-mission-control, Property 32: Wave layering
//
// Generated graphs are acyclic by construction. Tasks are indexed 0..n-1 and an edge always goes
// from a lower index (prerequisite) to a higher index (dependent), so buildExecutionPlan never
// throws on these inputs. createdAt is drawn independently of the index order, so the layering
// does not rely on the plan's createdAt tie-break.

const NUM_RUNS = 200;
const MAX_TASKS = 7;
const STATUSES = ['Queued', 'In Progress', 'Blocked', 'In Review', 'Done'];
const CREATED_AT_CHOICES = [1000, 2000, 3000];
const AGENTS = [
  { id: 'agent-rumi', name: 'Rumi' },
  { id: 'agent-hermes', name: 'Hermes' },
];
const ID_ARB = fc.stringMatching(/^[a-z0-9]{1,4}$/);

/** Every pair (a, b) with a < b. Each pair is an allowed edge: task b depends on task a. */
function forwardPairs(n) {
  const pairs = [];
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) pairs.push([a, b]);
  }
  return pairs;
}

const graphArb = fc
  .integer({ min: 1, max: MAX_TASKS })
  .chain((n) =>
    fc.tuple(
      fc.uniqueArray(ID_ARB, { minLength: n, maxLength: n }),
      fc.array(fc.constantFrom(...CREATED_AT_CHOICES), { minLength: n, maxLength: n }),
      fc.array(fc.constantFrom(...STATUSES), { minLength: n, maxLength: n }),
      fc.array(fc.boolean(), { minLength: n, maxLength: n }),
      n < 2 ? fc.constant([]) : fc.subarray(forwardPairs(n)),
    ),
  )
  .map(([ids, createdAts, statuses, attention, pairs]) => {
    const tasks = ids.map((id, i) => ({
      id,
      title: `Task ${i}`,
      status: statuses[i],
      createdAt: createdAts[i],
      assigneeId: null,
      needsAttention: attention[i],
      reviewerId: null,
    }));
    const dependencies = pairs.map(([a, b], k) => ({
      id: `dep-${k}`,
      taskId: ids[b],
      dependsOnTaskId: ids[a],
      createdAt: 1,
      seq: k + 1,
    }));
    return { tasks, dependencies };
  });

function buildState(tasks, dependencies) {
  return {
    version: 2,
    agents: AGENTS.map((a) => ({ ...a })),
    tasks: tasks.map((t) => ({ ...t })),
    dependencies: dependencies.map((d) => ({ ...d })),
    handoffs: [],
    recoveries: [],
    events: [],
    seq: 0,
  };
}

/**
 * Independent oracle for the Wave index of every unfinished Task. A Task with no unfinished
 * prerequisite gets 0. Otherwise its index is 1 + the largest index among its unfinished
 * prerequisites, computed by memoized recursion. Done prerequisites are ignored.
 * Returns Map<taskId, waveIndex> for unfinished Tasks only.
 */
function expectedWaveIndexes(tasks, dependencies) {
  const open = new Set(tasks.filter((t) => t.status !== 'Done').map((t) => t.id));
  const openPrerequisites = new Map([...open].map((id) => [id, []]));
  for (const edge of dependencies) {
    if (open.has(edge.taskId) && open.has(edge.dependsOnTaskId)) {
      openPrerequisites.get(edge.taskId).push(edge.dependsOnTaskId);
    }
  }

  const memo = new Map();
  const indexOf = (id) => {
    if (memo.has(id)) return memo.get(id);
    const prerequisites = openPrerequisites.get(id);
    const index = prerequisites.length === 0 ? 0 : 1 + Math.max(...prerequisites.map(indexOf));
    memo.set(id, index);
    return index;
  };
  return new Map([...open].map((id) => [id, indexOf(id)]));
}

/** Every Task id placed in a wave, with the wave index it was placed in. */
function placementsOf(plan) {
  return plan.waves.flatMap((wave) => wave.tasks.map((row) => ({ id: row.id, index: wave.index })));
}

describe('Property 32: Wave layering', () => {
  /**
   * Layering: each unfinished Task's Wave index is 0 with no unfinished prerequisite, and
   * otherwise 1 + the largest Wave index among its unfinished prerequisites.
   * **Validates: Requirements 19.2**
   */
  it('places each unfinished Task at the index given by the layering rule', () => {
    fc.assert(
      fc.property(graphArb, ({ tasks, dependencies }) => {
        const plan = buildExecutionPlan(buildState(tasks, dependencies));
        const expected = expectedWaveIndexes(tasks, dependencies);
        const actual = new Map(placementsOf(plan).map((p) => [p.id, p.index]));
        expect(actual).toEqual(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  /**
   * No two Tasks in the same Wave have a Dependency between them, in either direction.
   * **Validates: Requirements 19.7**
   */
  it('never places two Tasks with a Dependency between them in the same Wave', () => {
    fc.assert(
      fc.property(graphArb, ({ tasks, dependencies }) => {
        const plan = buildExecutionPlan(buildState(tasks, dependencies));
        const edgeKeys = new Set(dependencies.map((e) => `${e.taskId}|${e.dependsOnTaskId}`));
        for (const wave of plan.waves) {
          const ids = wave.tasks.map((row) => row.id);
          for (const x of ids) {
            for (const y of ids) {
              if (x !== y) expect(edgeKeys.has(`${x}|${y}`)).toBe(false);
            }
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  /**
   * Every unfinished Task appears in exactly one Wave, and no Done Task appears in any Wave.
   * **Validates: Requirements 19.2**
   */
  it('places every unfinished Task in exactly one Wave and no Done Task in any Wave', () => {
    fc.assert(
      fc.property(graphArb, ({ tasks, dependencies }) => {
        const plan = buildExecutionPlan(buildState(tasks, dependencies));
        const placedIds = placementsOf(plan).map((p) => p.id);
        const openIds = tasks.filter((t) => t.status !== 'Done').map((t) => t.id);
        const doneIds = new Set(tasks.filter((t) => t.status === 'Done').map((t) => t.id));

        expect([...placedIds].sort()).toEqual([...openIds].sort());
        for (const id of placedIds) expect(doneIds.has(id)).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  /**
   * Waves are listed in ascending index order, no Wave is empty, and the indexes run
   * 0, 1, 2, ... with no gaps.
   * **Validates: Requirements 19.2**
   */
  it('returns non-empty waves in ascending order with consecutive indexes from zero', () => {
    fc.assert(
      fc.property(graphArb, ({ tasks, dependencies }) => {
        const plan = buildExecutionPlan(buildState(tasks, dependencies));
        const indexes = plan.waves.map((wave) => wave.index);
        expect(indexes).toEqual(indexes.map((_, k) => k));
        for (const wave of plan.waves) expect(wave.tasks.length).toBeGreaterThan(0);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
