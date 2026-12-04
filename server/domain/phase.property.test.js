import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { createSeedState } from '../store/seed.js';
import { DomainError } from './errors.js';
import { TASK_PHASES, permittedPhasesFor, setPhase } from './phase.js';
import { submitVerdict } from './review.js';
import { NEXT_ACTIONS, recordRecovery } from './recovery.js';
import { canTransition } from './transitions.js';
import { changeStatus } from './tasks.js';

/**
 * Property-based tests for the phase compatibility invariant (Requirements 23.2, 23.3, 23.5).
 * Operations run through the real domain functions, with no mocks. Each property runs at least 100 times.
 */

const NUM_RUNS = 200;
const STATUSES = ['Queued', 'In Progress', 'Blocked', 'In Review', 'Done'];
const AGENT_IDS = ['rumi', 'hermes'];

/** Fixed clock and a deterministic id counter, created fresh for each generated run. */
function makeCtx() {
  let counter = 0;
  return { now: () => 1000, newId: () => `id-${++counter}` };
}

/** Builds a state whose tasks carry a phase permitted for their status. */
function buildState(specs) {
  const state = createSeedState();
  state.tasks = specs.map((s, i) => {
    const permitted = permittedPhasesFor(s.status);
    return {
      id: `t${i + 1}`,
      title: `Task ${i + 1}`,
      description: '',
      assigneeId: s.assigneeId,
      priority: 'Medium',
      status: s.status,
      phase: permitted[s.phaseIdx % permitted.length],
      worktree: null,
      reviewerId: null,
      createdAt: 0,
      consecutiveRejections: 0,
      needsAttention: s.needsAttention,
    };
  });
  return state;
}

function expectPhasesPermitted(state) {
  for (const task of state.tasks) {
    expect(permittedPhasesFor(task.status)).toContain(task.phase);
  }
}

const taskSpecArb = fc.record({
  status: fc.constantFrom(...STATUSES),
  assigneeId: fc.constantFrom(...AGENT_IDS, null),
  phaseIdx: fc.integer({ min: 0, max: TASK_PHASES.length - 1 }),
  needsAttention: fc.boolean(),
});

const stateArb = fc.array(taskSpecArb, { minLength: 1, maxLength: 2 }).map(buildState);

const opArb = fc.oneof(
  fc.record({
    kind: fc.constant('changeStatus'),
    taskIdx: fc.integer({ min: 0, max: 1 }),
    to: fc.constantFrom(...STATUSES),
    reviewerId: fc.constantFrom(...AGENT_IDS),
    agentId: fc.constantFrom(...AGENT_IDS, null),
  }),
  fc.record({
    kind: fc.constant('verdict'),
    taskIdx: fc.integer({ min: 0, max: 1 }),
    verdict: fc.constantFrom('Approved', 'Rejected'),
    reviewerId: fc.constantFrom(...AGENT_IDS),
  }),
  fc.record({
    kind: fc.constant('recovery'),
    taskIdx: fc.integer({ min: 0, max: 1 }),
    nextAction: fc.constantFrom(...NEXT_ACTIONS),
  }),
  fc.record({
    kind: fc.constant('setPhase'),
    taskIdx: fc.integer({ min: 0, max: 1 }),
    phaseIdx: fc.integer({ min: 0, max: TASK_PHASES.length - 1 }),
  }),
  fc.record({
    kind: fc.constant('setPermittedPhase'),
    taskIdx: fc.integer({ min: 0, max: 1 }),
    phaseIdx: fc.integer({ min: 0, max: 5 }),
  }),
);

/** Runs one operation against `state`. Returns the { state, events, result } of the domain call. */
function applyOp(state, op, ctx) {
  const task = state.tasks[op.taskIdx % state.tasks.length];
  switch (op.kind) {
    case 'changeStatus':
      return changeStatus(state, task.id, op.to, { reviewerId: op.reviewerId, agentId: op.agentId }, ctx);
    case 'verdict':
      return submitVerdict(
        state,
        task.id,
        { verdict: op.verdict, comment: 'Checked.', reviewerId: op.reviewerId },
        ctx,
      );
    case 'recovery':
      return recordRecovery(
        state,
        task.id,
        {
          failure: 'Build failed',
          attempted: 'Retried the build',
          nextAction: op.nextAction,
          safeNextAction: 'Re-run the build',
        },
        ctx,
      );
    case 'setPhase':
      return setPhase(state, task.id, TASK_PHASES[op.phaseIdx], ctx);
    case 'setPermittedPhase': {
      const permitted = permittedPhasesFor(task.status);
      return setPhase(state, task.id, permitted[op.phaseIdx % permitted.length], ctx);
    }
    default:
      throw new Error(`Unknown operation kind: ${op.kind}`);
  }
}

describe('Phase compatibility invariant (Property 36)', () => {
  // Feature: agentbus-mission-control, Property 36: Phase compatibility invariant
  // **Validates: Requirements 23.2, 23.3, 23.5**
  it('every Task has a permitted phase after each successful operation in a random sequence', () => {
    fc.assert(
      fc.property(stateArb, fc.array(opArb, { minLength: 1, maxLength: 8 }), (initial, ops) => {
        const ctx = makeCtx();
        expectPhasesPermitted(initial);
        let current = initial;
        for (const op of ops) {
          const before = JSON.stringify(current);
          try {
            current = applyOp(current, op, ctx).state;
          } catch (err) {
            if (!(err instanceof DomainError)) throw err;
            expect(JSON.stringify(current)).toBe(before);
          }
          expectPhasesPermitted(current);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: agentbus-mission-control, Property 36: Phase compatibility invariant
  // **Validates: Requirements 23.2, 23.3, 23.5**
  it('a setPhase outside the permitted set throws phase_status_mismatch and leaves the state unchanged', () => {
    const rejectedCaseArb = stateArb.chain((state) =>
      fc.integer({ min: 0, max: state.tasks.length - 1 }).chain((taskIdx) => {
        const task = state.tasks[taskIdx];
        const permitted = permittedPhasesFor(task.status);
        const disallowed = TASK_PHASES.filter((p) => !permitted.includes(p));
        return fc.constantFrom(...disallowed).map((phase) => ({ state, taskId: task.id, phase }));
      }),
    );

    fc.assert(
      fc.property(rejectedCaseArb, ({ state, taskId, phase }) => {
        const before = JSON.stringify(state);
        let thrown;
        try {
          setPhase(state, taskId, phase, makeCtx());
        } catch (err) {
          thrown = err;
        }
        expect(thrown).toBeInstanceOf(DomainError);
        expect(thrown.code).toBe('conflict');
        expect(thrown.reason).toBe('phase_status_mismatch');
        expect(JSON.stringify(state)).toBe(before);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: agentbus-mission-control, Property 36: Phase compatibility invariant
  // **Validates: Requirements 23.6**
  it('canTransition matches the Requirement 4 Transition_Table for every status pair', () => {
    // Legal pairs from Requirement 4, status endpoint only. Requeue to Queued is handled below.
    const legalPairs = [
      ['Queued', 'In Progress'],
      ['In Progress', 'Blocked'],
      ['In Progress', 'In Review'],
      ['Blocked', 'In Progress'],
    ];
    const expectedLegal = (from, to) => {
      if (from === to || from === 'Done') return false;
      if (to === 'Queued') return true;
      return legalPairs.some(([f, t]) => f === from && t === to);
    };

    fc.assert(
      fc.property(fc.constantFrom(...STATUSES), fc.constantFrom(...STATUSES), (from, to) => {
        expect(canTransition(from, to)).toBe(expectedLegal(from, to));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: agentbus-mission-control, Property 36: Phase compatibility invariant
  // **Validates: Requirements 23.3**
  it('a successful status change records exactly one status_changed event and no phase_changed event', () => {
    fc.assert(
      fc.property(
        stateArb,
        fc.integer({ min: 0, max: 1 }),
        fc.constantFrom(...STATUSES),
        fc.constantFrom(...AGENT_IDS),
        fc.constantFrom(...AGENT_IDS, null),
        (state, taskIdx, to, reviewerId, agentId) => {
          const task = state.tasks[taskIdx % state.tasks.length];
          const before = JSON.stringify(state);
          let out;
          try {
            out = changeStatus(state, task.id, to, { reviewerId, agentId }, makeCtx());
          } catch (err) {
            if (!(err instanceof DomainError)) throw err;
            expect(JSON.stringify(state)).toBe(before);
            return;
          }
          const recorded = out.state.events.slice(state.events.length);
          if (to === task.status) {
            expect(recorded).toHaveLength(0);
            return;
          }
          expect(recorded.map((e) => e.type)).toEqual(['status_changed']);
          expect(out.events).toEqual(recorded);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
