import { describe, expect, it } from 'vitest';
import { createSeedState } from '../store/seed.js';
import { changeStatus, createTask } from './tasks.js';
import { DomainError } from './errors.js';
import { defaultPhaseFor, permittedPhasesFor, setPhase } from './phase.js';

/**
 * Deterministic unit tests for the Task_Phase model (Req 23.1 to 23.6).
 * No randomness, no network, no file system. Time and ids come from the injected ctx.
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

/** Run fn and return the error it throws, or fail the test when nothing is thrown. */
function thrownBy(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('expected the call to throw');
}

/** Create a Task and move it to In Progress. Returns the state and the task id. */
function inProgressTask(state, ctx) {
  const created = createTask(state, { title: 'Build parser', priority: 'High' }, ctx);
  const moved = changeStatus(created.state, created.result.id, 'In Progress', {}, ctx);
  return { state: moved.state, id: created.result.id };
}

describe('defaultPhaseFor and permittedPhasesFor', () => {
  it.each([
    ['Queued', 'Planned', ['Planned']],
    ['In Progress', 'Executing', ['Executing', 'Verifying', 'Recovering']],
    ['Blocked', 'Recovering', ['Recovering']],
    ['In Review', 'Reviewing', ['Reviewing']],
    ['Done', 'Completed', ['Completed']],
  ])('maps %s to default %s and permitted %j', (status, defaultPhase, permitted) => {
    expect(defaultPhaseFor(status)).toBe(defaultPhase);
    expect(permittedPhasesFor(status)).toEqual(permitted);
  });

  it('always includes the default phase in the permitted set', () => {
    for (const status of ['Queued', 'In Progress', 'Blocked', 'In Review', 'Done']) {
      expect(permittedPhasesFor(status)).toContain(defaultPhaseFor(status));
    }
  });

  it('returns a fresh array so callers cannot change the table', () => {
    const list = permittedPhasesFor('In Progress');
    list.push('Completed');
    expect(permittedPhasesFor('In Progress')).toEqual(['Executing', 'Verifying', 'Recovering']);
  });

  it('rejects an unknown status with a validation error naming the field', () => {
    const err = thrownBy(() => permittedPhasesFor('Archived'));
    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe('validation');
    expect(err.field).toBe('status');
    expect(thrownBy(() => defaultPhaseFor('Archived')).code).toBe('validation');
  });
});

describe('status change sets the default phase', () => {
  it('sets the phase for the new status and records only the status_changed event', () => {
    const ctx = makeCtx();
    const created = createTask(createSeedState(), { title: 'Write docs', priority: 'Low' }, ctx);
    const started = changeStatus(created.state, created.result.id, 'In Progress', {}, ctx);
    const { state, events, result } = changeStatus(started.state, created.result.id, 'Blocked', {}, ctx);

    expect(result.phase).toBe('Recovering');
    expect(state.tasks[0].phase).toBe('Recovering');
    expect(events.map((e) => e.type)).toEqual(['status_changed']);
    expect(state.events.filter((e) => e.type === 'phase_changed')).toHaveLength(0);
  });
});

describe('setPhase', () => {
  it('moves an In Progress task to another permitted phase and records one phase_changed event', () => {
    const ctx = makeCtx();
    const started = inProgressTask(createSeedState(), ctx);
    const before = started.state.events.length;

    const { state, events, result } = setPhase(started.state, started.id, 'Verifying', ctx);

    expect(result.phase).toBe('Verifying');
    expect(state.tasks[0].phase).toBe('Verifying');
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('phase_changed');
    expect(events[0].meta).toEqual({ from: 'Executing', to: 'Verifying' });
    expect(state.events).toHaveLength(before + 1);
  });

  it('does not change the input state', () => {
    const ctx = makeCtx();
    const started = inProgressTask(createSeedState(), ctx);
    const snapshot = structuredClone(started.state);

    setPhase(started.state, started.id, 'Recovering', ctx);

    expect(started.state).toEqual(snapshot);
  });

  it('rejects a phase outside the permitted set with phase_status_mismatch and changes nothing', () => {
    const ctx = makeCtx();
    const started = inProgressTask(createSeedState(), ctx);
    const snapshot = structuredClone(started.state);

    const caught = thrownBy(() => setPhase(started.state, started.id, 'Completed', ctx));

    expect(caught).toBeInstanceOf(DomainError);
    expect(caught.code).toBe('conflict');
    expect(caught.reason).toBe('phase_status_mismatch');
    expect(caught.field).toBe('phase');
    expect(started.state).toEqual(snapshot);
  });

  it('rejects a phase on a Queued task that only Planned permits', () => {
    const ctx = makeCtx();
    const created = createTask(createSeedState(), { title: 'Queued work', priority: 'Medium' }, ctx);

    const err = thrownBy(() => setPhase(created.state, created.result.id, 'Executing', ctx));
    expect(err.reason).toBe('phase_status_mismatch');
  });

  it('is a no-op when the phase is unchanged: same state object, no event', () => {
    const ctx = makeCtx();
    const started = inProgressTask(createSeedState(), ctx);
    const seqBefore = started.state.seq;

    const { state, events, result } = setPhase(started.state, started.id, 'Executing', ctx);

    expect(state).toBe(started.state);
    expect(events).toEqual([]);
    expect(result.phase).toBe('Executing');
    expect(state.seq).toBe(seqBefore);
  });

  it('reports not_found for a missing task', () => {
    const ctx = makeCtx();
    const err = thrownBy(() => setPhase(createSeedState(), 'missing', 'Executing', ctx));
    expect(err.code).toBe('not_found');
    expect(err.field).toBe('id');
  });
});
