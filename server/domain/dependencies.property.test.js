import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { addDependency, findDependencyCycle, removeDependency } from './dependencies.js';
import { DomainError } from './errors.js';

/**
 * Property-based tests for dependency cycle rejection (Requirements 14.1, 14.2, 15.1, 15.3, 15.5).
 * The oracle is a plain BFS over the stored edges, written independently of dependencies.js.
 * Generators stay small (at most 6 Tasks) so every run is fast.
 */

const NUM_RUNS = 200;
const MAX_TASKS = 6;
const OPEN_STATUSES = ['Queued', 'In Progress'];

function makeCtx() {
  let counter = 0;
  return { now: () => 1000, newId: () => `ev-${++counter}` };
}

function makeState(tasks) {
  return { tasks: structuredClone(tasks), events: [], seq: 0, dependencies: [] };
}

/** Independent oracle: can `to` be reached from `from` by following taskId -> dependsOnTaskId edges? */
function reachable(edges, from, to) {
  const next = new Map();
  for (const e of edges) {
    if (!next.has(e.taskId)) next.set(e.taskId, []);
    next.get(e.taskId).push(e.dependsOnTaskId);
  }
  const seen = new Set([from]);
  const queue = [from];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === to) return true;
    for (const n of next.get(current) ?? []) {
      if (!seen.has(n)) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  return false;
}

const taskListArb = fc.integer({ min: 2, max: MAX_TASKS }).chain((n) =>
  fc
    .tuple(
      fc.uniqueArray(fc.stringMatching(/^[a-z0-9]{1,4}$/), { minLength: n, maxLength: n }),
      fc.array(fc.integer({ min: 0, max: 3 }), { minLength: n, maxLength: n }),
      fc.array(fc.constantFrom(...OPEN_STATUSES), { minLength: n, maxLength: n }),
    )
    .map(([ids, createdAts, statuses]) =>
      ids.map((id, i) => ({
        id,
        title: `Task ${i}`,
        status: statuses[i],
        createdAt: createdAts[i],
      })),
    ),
);

/**
 * Acyclic stored graph plus a candidate edge that is not already stored.
 * Stored edges all point from a later task to an earlier task in a random order,
 * so the stored graph has no Dependency_Cycle by construction.
 * Indices refer to positions in `tasks`.
 */
const acyclicScenarioArb = taskListArb.chain((tasks) => {
  const n = tasks.length;
  const indices = tasks.map((_, i) => i);
  return fc.shuffledSubarray(indices, { minLength: n, maxLength: n }).chain((order) => {
    const forward = [];
    for (let i = 0; i < order.length; i++) {
      for (let j = i + 1; j < order.length; j++) {
        forward.push([order[j], order[i]]);
      }
    }
    return fc.subarray(forward).chain((stored) => {
      const storedKeys = new Set(stored.map(([d, p]) => `${d}>${p}`));
      const nonStored = [];
      for (const a of indices) {
        for (const b of indices) {
          if (a !== b && !storedKeys.has(`${a}>${b}`)) nonStored.push([a, b]);
        }
      }
      return fc.constantFrom(...nonStored).map((candidate) => ({ tasks, stored, candidate }));
    });
  });
});

function buildStoredState(scenario, ctx) {
  const ids = scenario.tasks.map((t) => t.id);
  let state = makeState(scenario.tasks);
  for (const [d, p] of scenario.stored) {
    state = addDependency(state, ids[d], ids[p], ctx).state;
  }
  return state;
}

// Feature: agentbus-mission-control, Property 31: Cycle rejection matches reachability
describe('Property 31: Cycle rejection matches reachability', () => {
  /**
   * **Property 31: Cycle rejection matches reachability**
   * **Validates: Requirements 14.1, 15.1, 15.3**
   */
  it('addDependency rejects a candidate edge exactly when the prerequisite already reaches the dependent', () => {
    fc.assert(
      fc.property(acyclicScenarioArb, (scenario) => {
        const ctx = makeCtx();
        const ids = scenario.tasks.map((t) => t.id);
        const state = buildStoredState(scenario, ctx);
        const taskId = ids[scenario.candidate[0]];
        const dependsOnTaskId = ids[scenario.candidate[1]];
        const storedEdges = state.dependencies.map((e) => ({
          taskId: e.taskId,
          dependsOnTaskId: e.dependsOnTaskId,
        }));
        const expectCycle = reachable(storedEdges, dependsOnTaskId, taskId);

        const before = structuredClone(state);
        let result;
        let thrown;
        try {
          result = addDependency(state, taskId, dependsOnTaskId, ctx);
        } catch (err) {
          thrown = err;
        }

        // The input state is never mutated, whether the call succeeds or fails.
        expect(state).toEqual(before);

        if (expectCycle) {
          expect(thrown).toBeInstanceOf(DomainError);
          expect(thrown.code).toBe('validation');
          expect(thrown.reason).toBe('dependency_cycle');

          const cycle = thrown.cycle;
          expect(cycle[0]).toBe(taskId);
          expect(cycle[cycle.length - 1]).toBe(taskId);
          expect(cycle[1]).toBe(dependsOnTaskId);
          for (let k = 0; k < cycle.length - 1; k++) {
            const from = cycle[k];
            const to = cycle[k + 1];
            const isCandidate = from === taskId && to === dependsOnTaskId;
            const isStored = storedEdges.some((e) => e.taskId === from && e.dependsOnTaskId === to);
            expect(isCandidate || isStored).toBe(true);
          }
        } else {
          if (thrown) throw thrown;
          const next = result.state;
          expect(next.dependencies).toHaveLength(before.dependencies.length + 1);
          expect(next.dependencies.slice(0, before.dependencies.length)).toEqual(before.dependencies);
          const added = next.dependencies[next.dependencies.length - 1];
          expect(added.taskId).toBe(taskId);
          expect(added.dependsOnTaskId).toBe(dependsOnTaskId);
          expect(next.tasks).toEqual(before.tasks);
          expect(next.events).toHaveLength(before.events.length + 1);
          expect(findDependencyCycle(next)).toBeNull();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  /**
   * **Validates: Requirements 15.1, 15.3**
   */
  it('a graph built only from successful addDependency calls never contains a Dependency_Cycle', () => {
    const opsArb = taskListArb.chain((tasks) =>
      fc.tuple(
        fc.constant(tasks),
        fc.array(
          fc.tuple(
            fc.integer({ min: 0, max: tasks.length - 1 }),
            fc.integer({ min: 0, max: tasks.length - 1 }),
          ),
          { maxLength: 25 },
        ),
      ),
    );

    fc.assert(
      fc.property(opsArb, ([tasks, ops]) => {
        const ctx = makeCtx();
        const ids = tasks.map((t) => t.id);
        let state = makeState(tasks);
        let accepted = 0;
        for (const [a, b] of ops) {
          try {
            state = addDependency(state, ids[a], ids[b], ctx).state;
            accepted += 1;
          } catch (err) {
            if (!(err instanceof DomainError)) throw err;
          }
        }

        expect(state.dependencies).toHaveLength(accepted);
        expect(findDependencyCycle(state)).toBeNull();
        for (const e of state.dependencies) {
          const storedEdges = state.dependencies.map((x) => ({
            taskId: x.taskId,
            dependsOnTaskId: x.dependsOnTaskId,
          }));
          expect(reachable(storedEdges, e.dependsOnTaskId, e.taskId)).toBe(false);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  /**
   * **Validates: Requirements 14.2, 15.5**
   */
  it('removeDependency succeeds for every stored edge, even when the stored graph has a cycle', () => {
    const storedGraphArb = taskListArb.chain((tasks) => {
      const n = tasks.length;
      const pairArb = fc
        .tuple(fc.integer({ min: 0, max: n - 1 }), fc.integer({ min: 0, max: n - 1 }))
        .filter(([a, b]) => a !== b);
      return fc
        .uniqueArray(pairArb, {
          selector: ([a, b]) => `${a}>${b}`,
          minLength: 1,
          maxLength: 12,
        })
        .chain((edges) =>
          fc.integer({ min: 0, max: edges.length - 1 }).map((removeIndex) => ({
            tasks,
            edges,
            removeIndex,
          })),
        );
    });

    fc.assert(
      fc.property(storedGraphArb, ({ tasks, edges, removeIndex }) => {
        const ctx = makeCtx();
        const ids = tasks.map((t) => t.id);
        const state = makeState(tasks);
        state.dependencies = edges.map(([a, b], i) => ({
          id: `dep-${i}`,
          taskId: ids[a],
          dependsOnTaskId: ids[b],
          createdAt: 1,
          seq: i + 1,
        }));
        const [ra, rb] = edges[removeIndex];
        const taskId = ids[ra];
        const dependsOnTaskId = ids[rb];

        const result = removeDependency(state, taskId, dependsOnTaskId, ctx);

        expect(result.state.dependencies).toHaveLength(edges.length - 1);
        expect(
          result.state.dependencies.some(
            (e) => e.taskId === taskId && e.dependsOnTaskId === dependsOnTaskId,
          ),
        ).toBe(false);
        expect(result.state.dependencies).toEqual(
          state.dependencies.filter((_, i) => i !== removeIndex),
        );
        expect(result.state.events.at(-1).type).toBe('dependency_removed');

        let secondRemoval;
        try {
          removeDependency(result.state, taskId, dependsOnTaskId, ctx);
        } catch (err) {
          secondRemoval = err;
        }
        expect(secondRemoval).toBeInstanceOf(DomainError);
        expect(secondRemoval.code).toBe('not_found');
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
