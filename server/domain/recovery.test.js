import { describe, expect, it } from 'vitest';
import { createSeedState } from '../store/seed.js';
import { DomainError } from './errors.js';
import { setAssignee } from './handoffs.js';
import { recordRecovery } from './recovery.js';
import { submitVerdict } from './review.js';
import { changeStatus, createTask } from './tasks.js';

/**
 * Deterministic unit tests for Recovery_Records (Req 17.1 to 17.5).
 * Time and ids come from an injected ctx. No file system, network or randomness.
 */

const BASE_TIME = 1_000;

function makeCtx() {
  const clock = { time: BASE_TIME };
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

function thrownBy(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('expected the call to throw');
}

const VALID_INPUT = Object.freeze({
  failure: 'Build step timed out after 30 seconds',
  attempted: 'Retried once with a longer timeout',
  nextAction: 'reassign',
  safeNextAction: 'Hand the build to Hermes and keep the branch',
});

/** Create a Task, optionally assign it, and move it to In Progress. */
function inProgressTask(state, ctx, { assigneeId = null } = {}) {
  const created = createTask(state, { title: 'Compile bundle', priority: 'High' }, ctx);
  let current = created.state;
  if (assigneeId) current = setAssignee(current, created.result.id, assigneeId, null, ctx).state;
  const moved = changeStatus(current, created.result.id, 'In Progress', {}, ctx);
  return { state: moved.state, id: created.result.id };
}

describe('recordRecovery field validation', () => {
  it.each([
    ['failure', { failure: '' }, 'required'],
    ['failure', { failure: '   ' }, 'required'],
    ['failure', { failure: 'x'.repeat(501) }, 'too_long'],
    ['attempted', { attempted: '  ' }, 'required'],
    ['attempted', { attempted: 'x'.repeat(501) }, 'too_long'],
    ['nextAction', { nextAction: 'pause' }, 'invalid'],
    ['nextAction', { nextAction: undefined }, 'invalid'],
    ['safeNextAction', { safeNextAction: '' }, 'required'],
    ['safeNextAction', { safeNextAction: 'x'.repeat(281) }, 'too_long'],
  ])('rejects a bad %s and names it in the error (%j)', (field, override, reason) => {
    const ctx = makeCtx();
    const started = inProgressTask(createSeedState(), ctx);
    const snapshot = structuredClone(started.state);

    const err = thrownBy(() =>
      recordRecovery(started.state, started.id, { ...VALID_INPUT, ...override }, ctx),
    );

    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe('validation');
    expect(err.field).toBe(field);
    expect(err.reason).toBe(reason);
    expect(started.state).toEqual(snapshot);
  });

  it('accepts text at the limits and stores the trimmed values', () => {
    const ctx = makeCtx();
    const started = inProgressTask(createSeedState(), ctx);

    const { result } = recordRecovery(
      started.state,
      started.id,
      {
        ...VALID_INPUT,
        failure: `  ${'f'.repeat(500)}  `,
        attempted: 'a'.repeat(500),
        safeNextAction: 's'.repeat(280),
      },
      ctx,
    );

    expect(result.failure).toBe('f'.repeat(500));
    expect(result.attempted).toHaveLength(500);
    expect(result.safeNextAction).toHaveLength(280);
  });
});

describe('recordRecovery status rules', () => {
  it('rejects a Queued task with not_recoverable and changes nothing', () => {
    const ctx = makeCtx();
    const created = createTask(createSeedState(), { title: 'Waiting', priority: 'Low' }, ctx);
    const snapshot = structuredClone(created.state);

    const err = thrownBy(() => recordRecovery(created.state, created.result.id, VALID_INPUT, ctx));

    expect(err.code).toBe('conflict');
    expect(err.reason).toBe('not_recoverable');
    expect(created.state).toEqual(snapshot);
  });

  it('rejects an In Review task with not_recoverable', () => {
    const ctx = makeCtx();
    const started = inProgressTask(createSeedState(), ctx);
    const review = changeStatus(started.state, started.id, 'In Review', { reviewerId: 'rumi' }, ctx);

    const err = thrownBy(() => recordRecovery(review.state, started.id, VALID_INPUT, ctx));

    expect(err.code).toBe('conflict');
    expect(err.reason).toBe('not_recoverable');
  });

  it('rejects a Done task with not_recoverable', () => {
    const ctx = makeCtx();
    const started = inProgressTask(createSeedState(), ctx);
    const review = changeStatus(started.state, started.id, 'In Review', { reviewerId: 'rumi' }, ctx);
    const done = submitVerdict(
      review.state,
      started.id,
      { verdict: 'Approved', reviewerId: 'rumi' },
      ctx,
    );
    expect(done.state.tasks.find((t) => t.id === started.id).status).toBe('Done');

    const err = thrownBy(() => recordRecovery(done.state, started.id, VALID_INPUT, ctx));

    expect(err.reason).toBe('not_recoverable');
  });

  it('checks the status before the input, so an invalid request on a Queued task is not_recoverable', () => {
    const ctx = makeCtx();
    const created = createTask(createSeedState(), { title: 'Waiting', priority: 'Low' }, ctx);

    const err = thrownBy(() =>
      recordRecovery(created.state, created.result.id, { failure: '' }, ctx),
    );

    expect(err.reason).toBe('not_recoverable');
  });

  it('reports not_found for a missing task', () => {
    const err = thrownBy(() => recordRecovery(createSeedState(), 'missing', VALID_INPUT, makeCtx()));
    expect(err.code).toBe('not_found');
  });
});

describe('recordRecovery on an In Progress task', () => {
  it('sets the phase to Recovering, records one recovery_recorded event, and keeps status, assignee and verdicts', () => {
    const ctx = makeCtx();
    const started = inProgressTask(createSeedState(), ctx, { assigneeId: 'hermes' });
    const before = started.state;
    const verdictsBefore = structuredClone(before.verdicts);
    const eventsBefore = before.events.length;

    const { state, events, result } = recordRecovery(before, started.id, VALID_INPUT, ctx);

    const task = state.tasks.find((t) => t.id === started.id);
    expect(task.phase).toBe('Recovering');
    expect(task.status).toBe('In Progress');
    expect(task.assigneeId).toBe('hermes');
    expect(state.verdicts).toEqual(verdictsBefore);

    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('recovery_recorded');
    expect(events[0].meta).toEqual({ from: 'Executing', to: 'Recovering' });
    expect(state.events).toHaveLength(eventsBefore + 1);

    expect(result.phaseBefore).toBe('Executing');
    expect(result.nextAction).toBe('reassign');
    expect(state.recoveries).toEqual([result]);
  });

  it('does not change the input state', () => {
    const ctx = makeCtx();
    const started = inProgressTask(createSeedState(), ctx);
    const snapshot = structuredClone(started.state);

    recordRecovery(started.state, started.id, VALID_INPUT, ctx);

    expect(started.state).toEqual(snapshot);
  });
});

describe('recordRecovery on a Blocked task', () => {
  it('keeps the Recovering phase and records one recovery_recorded event', () => {
    const ctx = makeCtx();
    const started = inProgressTask(createSeedState(), ctx);
    const blocked = changeStatus(started.state, started.id, 'Blocked', {}, ctx);

    const { state, events } = recordRecovery(blocked.state, started.id, VALID_INPUT, ctx);

    const task = state.tasks.find((t) => t.id === started.id);
    expect(task.status).toBe('Blocked');
    expect(task.phase).toBe('Recovering');
    expect(events).toHaveLength(1);
    expect(events[0].meta).toEqual({ from: 'Recovering', to: 'Recovering' });
  });
});
