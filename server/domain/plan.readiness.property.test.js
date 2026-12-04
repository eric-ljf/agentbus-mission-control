import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { buildExecutionPlan } from './plan.js';
import { TASK_PHASES } from './phase.js';

/**
 * Property-based tests for the readiness rule (Requirements 19.4, 19.5).
 * The expected classification is computed here from the raw state, without calling plan.js.
 * Generators produce at most 7 Tasks with acyclic Dependencies, so every state is valid input.
 */

const NUM_RUNS = 200;
const MAX_TASKS = 7;
const STATUSES = ['Queued', 'In Progress', 'Blocked', 'In Review', 'Done'];

/**
 * Random Task set plus an acyclic edge set. A random order of the Tasks is chosen, and edges only go
 * from a later position to an earlier one, so the stored graph has no Dependency_Cycle.
 * Edges are pairs of indices `[dependent, prerequisite]` into `tasks`.
 */
const scenarioArb = fc
  .integer({ min: 1, max: MAX_TASKS })
  .chain((n) =>
    fc.tuple(
      fc.uniqueArray(fc.stringMatching(/^[a-z0-9]{1,6}$/), { minLength: n, maxLength: n }),
      fc.array(fc.integer({ min: 0, max: 3 }), { minLength: n, maxLength: n }),
      fc.array(fc.constantFrom(...STATUSES), { minLength: n, maxLength: n }),
      fc.array(fc.boolean(), { minLength: n, maxLength: n }),
      fc.array(fc.constantFrom(...TASK_PHASES), { minLength: n, maxLength: n }),
      fc.shuffledSubarray(
        Array.from({ length: n }, (_, i) => i),
        { minLength: n, maxLength: n },
      ),
    ),
  )
  .chain(([ids, createdAts, statuses, attention, phases, order]) => {
    const forward = [];
    for (let i = 0; i < order.length; i++) {
      for (let j = i + 1; j < order.length; j++) {
        forward.push([order[j], order[i]]);
      }
    }
    return fc.subarray(forward).map((edges) => ({
      tasks: ids.map((id, i) => ({
        id,
        title: `Task ${i}`,
        status: statuses[i],
        needsAttention: attention[i],
        phase: phases[i],
        createdAt: createdAts[i],
      })),
      edges,
    }));
  });

function buildState({ tasks, edges }) {
  const ids = tasks.map((t) => t.id);
  return {
    version: 2,
    seq: 0,
    settings: { simulatorEnabled: false },
    agents: [],
    tasks: tasks.map((t) => ({ ...t, assigneeId: null, consecutiveRejections: 0 })),
    handoffs: [],
    verdicts: [],
    notes: [],
    events: [],
    dependencies: edges.map(([d, p], i) => ({
      id: `dep-${i}`,
      taskId: ids[d],
      dependsOnTaskId: ids[p],
      createdAt: 1,
      seq: i + 1,
    })),
    recoveries: [],
  };
}

/** Direct prerequisite ids of a task, read straight from the stored edges. */
function prerequisiteIdsOf(state, taskId) {
  return state.dependencies.filter((d) => d.taskId === taskId).map((d) => d.dependsOnTaskId);
}

/** Task record for an id, read straight from the state. */
function taskById(state, id) {
  return state.tasks.find((t) => t.id === id);
}

/** Every stored prerequisite of the task is Done. */
function allPrerequisitesDone(state, taskId) {
  return prerequisiteIdsOf(state, taskId).every((id) => taskById(state, id).status === 'Done');
}

/** Expected classification of one unfinished Task, computed from the raw state. */
function expectedClassification(state, task) {
  switch (task.status) {
    case 'Queued':
      if (!allPrerequisitesDone(state, task.id)) return { readiness: 'waiting', reason: 'waiting_on' };
      if (task.needsAttention) return { readiness: 'waiting', reason: 'needs_attention' };
      return { readiness: 'ready', reason: null };
    case 'In Progress':
    case 'In Review':
      return { readiness: 'active', reason: task.phase };
    case 'Blocked':
      return { readiness: 'blocked', reason: task.phase };
    default:
      throw new Error(`Unexpected status ${task.status}`);
  }
}

function rowsOf(plan) {
  return plan.waves.flatMap((wave) => wave.tasks.map((row) => ({ ...row, waveIndex: wave.index })));
}

describe('Property 34: Readiness rule', () => {
  // Feature: agentbus-mission-control, Property 34: Readiness rule

  /**
   * **Property 34: Readiness rule**
   * **Validates: Requirements 19.4, 19.5**
   */
  it('a row is ready if and only if it is Queued, not needing attention, and all prerequisites are Done', () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const state = buildState(scenario);
        const plan = buildExecutionPlan(state);
        const rows = rowsOf(plan);

        const expectedReadySet = state.tasks
          .filter(
            (t) =>
              t.status === 'Queued' &&
              t.needsAttention === false &&
              allPrerequisitesDone(state, t.id),
          )
          .map((t) => t.id)
          .sort();
        const actualReadySet = rows
          .filter((r) => r.readiness === 'ready')
          .map((r) => r.id)
          .sort();

        expect(actualReadySet).toEqual(expectedReadySet);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  /**
   * **Property 34: Readiness rule**
   * **Validates: Requirements 19.4, 19.5**
   */
  it('every row matches the independently computed readiness and reason', () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const state = buildState(scenario);
        const rows = rowsOf(buildExecutionPlan(state));

        for (const row of rows) {
          const task = taskById(state, row.id);
          const expected = expectedClassification(state, task);
          expect(row.readiness).toBe(expected.readiness);
          expect(row.reason).toBe(expected.reason);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  /**
   * **Property 34: Readiness rule**
   * **Validates: Requirements 19.4**
   */
  it('every ready Task is in Wave 0', () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const state = buildState(scenario);
        const rows = rowsOf(buildExecutionPlan(state));

        for (const row of rows.filter((r) => r.readiness === 'ready')) {
          expect(row.waveIndex).toBe(0);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  /**
   * **Property 34: Readiness rule**
   * **Validates: Requirements 19.5**
   */
  it('a Queued Task with all prerequisites Done and Needs_Attention set is waiting with reason needs_attention', () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const state = buildState(scenario);
        const rows = rowsOf(buildExecutionPlan(state));

        const targets = state.tasks.filter(
          (t) => t.status === 'Queued' && t.needsAttention && allPrerequisitesDone(state, t.id),
        );
        for (const task of targets) {
          const row = rows.find((r) => r.id === task.id);
          expect(row).toBeDefined();
          expect(row.readiness).toBe('waiting');
          expect(row.reason).toBe('needs_attention');
          expect(row.readiness).not.toBe('ready');
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  /**
   * **Property 34: Readiness rule**
   * **Validates: Requirements 19.4**
   */
  it('In Progress and In Review Tasks are active, Blocked Tasks are blocked, and their reason is their phase', () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const state = buildState(scenario);
        const rows = rowsOf(buildExecutionPlan(state));

        for (const row of rows) {
          const task = taskById(state, row.id);
          if (task.status === 'In Progress' || task.status === 'In Review') {
            expect(row.readiness).toBe('active');
            expect(row.reason).toBe(task.phase);
          }
          if (task.status === 'Blocked') {
            expect(row.readiness).toBe('blocked');
            expect(row.reason).toBe(task.phase);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  /**
   * **Property 34: Readiness rule**
   * **Validates: Requirements 19.4, 19.5**
   */
  it('Done Tasks never appear in the plan, and every unfinished Task appears exactly once', () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const state = buildState(scenario);
        const rows = rowsOf(buildExecutionPlan(state));

        const expectedIds = state.tasks
          .filter((t) => t.status !== 'Done')
          .map((t) => t.id)
          .sort();
        const actualIds = rows.map((r) => r.id).sort();

        expect(actualIds).toEqual(expectedIds);
        expect(rows.some((r) => r.status === 'Done')).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  /**
   * **Property 34: Readiness rule**
   * **Validates: Requirements 19.5**
   */
  it('a Queued Task with an unfinished prerequisite is waiting_on, listing every direct prerequisite with its status', () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const state = buildState(scenario);
        const rows = rowsOf(buildExecutionPlan(state));

        const targets = state.tasks.filter(
          (t) => t.status === 'Queued' && !allPrerequisitesDone(state, t.id),
        );
        for (const task of targets) {
          const row = rows.find((r) => r.id === task.id);
          expect(row.readiness).toBe('waiting');
          expect(row.reason).toBe('waiting_on');

          const expectedPrerequisites = prerequisiteIdsOf(state, task.id)
            .map((id) => ({ taskId: id, title: taskById(state, id).title, status: taskById(state, id).status }))
            .sort((a, b) => (a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0));
          const actualPrerequisites = [...row.prerequisites].sort((a, b) =>
            a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0,
          );
          expect(actualPrerequisites).toEqual(expectedPrerequisites);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
