// Simulator unit tests with an injected timer (tasks.md 5.5).
import { describe, expect, it, vi } from 'vitest';
import { changeStatus, createTask } from './domain/tasks.js';
import { applySimulatedAction, pickSimulatedAction, PROGRESS_PHRASES } from './domain/simulator-rules.js';
import { createSimulator, MAX_INTERVAL_MS, MIN_INTERVAL_MS, nextInterval } from './simulator.js';
import { createSeedState } from './store/seed.js';

function makeCtx() {
  let counter = 0;
  return { now: () => 1_700_000_000_000, newId: () => `id-${++counter}` };
}

/** Seed state with one In Progress task assigned to the busy agent Antigravity. */
function busyState() {
  const ctx = makeCtx();
  const created = createTask(createSeedState(), { title: 'Index docs', priority: 'Low', assigneeId: 'antigravity' }, ctx);
  const started = changeStatus(created.state, created.result.id, 'In Progress', {}, ctx);
  return { state: started.state, taskId: created.result.id };
}

function memoryStore(initial, { failWrites = false } = {}) {
  let state = structuredClone(initial);
  return {
    getState: () => structuredClone(state),
    run: vi.fn(async (op) => {
      const out = await op(structuredClone(state));
      if (failWrites) throw Object.assign(new Error('disk full'), { code: 'store_write_failed' });
      state = out.state;
      return out.result;
    }),
  };
}

/** Manual timer: records scheduled callbacks so a test can fire them one by one. */
function manualTimers() {
  const pending = new Map();
  let next = 1;
  return {
    setTimeoutImpl: (fn, ms) => {
      const id = next++;
      pending.set(id, { fn, ms });
      return id;
    },
    clearTimeoutImpl: (id) => pending.delete(id),
    pending,
    async fire() {
      const [id, entry] = [...pending.entries()][0];
      pending.delete(id);
      entry.fn();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

const quietLogger = { error: () => {} };
// rng 0.5: picks the middle phrase and stays above REVIEW_PROBABILITY, so ticks post notes.
const rng = () => 0.5;

describe('nextInterval', () => {
  it('stays within 3 to 8 seconds for any rng value', () => {
    for (const r of [0, 0.25, 0.5, 0.999999, 1, -1, 2]) {
      const ms = nextInterval(() => r);
      expect(ms).toBeGreaterThanOrEqual(MIN_INTERVAL_MS);
      expect(ms).toBeLessThanOrEqual(MAX_INTERVAL_MS);
    }
  });
});

describe('createSimulator', () => {
  it('does not schedule anything when the persisted setting is off', () => {
    const timers = manualTimers();
    const sim = createSimulator({ store: memoryStore(busyState().state), rng, ...timers, logger: quietLogger });
    sim.start();
    expect(sim.isEnabled()).toBe(false);
    expect(timers.pending.size).toBe(0);
  });

  it('resumes from a persisted on setting', () => {
    const { state } = busyState();
    state.settings.simulatorEnabled = true;
    const timers = manualTimers();
    const sim = createSimulator({ store: memoryStore(state), rng, ...timers, logger: quietLogger });
    sim.start();
    expect(sim.isEnabled()).toBe(true);
    expect(timers.pending.size).toBe(1);
  });

  it('posts a progress note by the busy agent on each tick and keeps exactly one timer', async () => {
    const { state, taskId } = busyState();
    const store = memoryStore(state);
    const timers = manualTimers();
    const sim = createSimulator({ store, rng, ...timers, ctx: makeCtx(), logger: quietLogger });
    await sim.setEnabled(true);
    expect(timers.pending.size).toBe(1);

    await timers.fire();
    const notes = store.getState().notes.filter((n) => n.taskId === taskId);
    expect(notes).toHaveLength(1);
    expect(notes[0].authorAgentId).toBe('antigravity');
    expect(PROGRESS_PHRASES).toContain(notes[0].text);
    expect(timers.pending.size).toBe(1);
  });

  it('stops scheduling and ignores a stale timer after being turned off', async () => {
    const { state } = busyState();
    const store = memoryStore(state);
    const timers = manualTimers();
    const sim = createSimulator({ store, rng, ...timers, logger: quietLogger });
    await sim.setEnabled(true);
    const [stale] = [...timers.pending.values()];
    await sim.setEnabled(false);
    expect(timers.pending.size).toBe(0);
    expect(store.getState().settings.simulatorEnabled).toBe(false);

    stale.fn();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().notes).toHaveLength(0);
  });

  it('restores the previous state when saving the setting fails', async () => {
    const timers = manualTimers();
    const sim = createSimulator({ store: memoryStore(busyState().state, { failWrites: true }), rng, ...timers, logger: quietLogger });
    await expect(sim.setEnabled(true)).rejects.toThrow('disk full');
    expect(sim.isEnabled()).toBe(false);
    expect(timers.pending.size).toBe(0);
  });

  it('does nothing when no busy agent has In Progress work', async () => {
    const store = memoryStore(createSeedState());
    const sim = createSimulator({ store, rng, ...manualTimers(), logger: quietLogger });
    await sim.setEnabled(true);
    store.run.mockClear();
    await sim.tick();
    expect(store.run).not.toHaveBeenCalled();
  });

  it('skips a task with a real AI run in flight', async () => {
    const { state, taskId } = busyState();
    const store = memoryStore(state);
    const sim = createSimulator({ store, rng, ...manualTimers(), logger: quietLogger, isTaskBusy: (id) => id === taskId });
    await sim.setEnabled(true);
    await sim.tick();
    expect(store.getState().notes).toHaveLength(0);
    expect(pickSimulatedAction(store.getState(), rng, (id) => id === taskId)).toBeNull();
  });

  it('skips an action whose task was moved or reassigned after it was picked', () => {
    const { state, taskId } = busyState();
    const action = pickSimulatedAction(state, rng);
    const moved = changeStatus(state, taskId, 'Blocked', {}, makeCtx()).state;
    const out = applySimulatedAction(moved, action, makeCtx());
    expect(out.skipped).toBe(true);
    expect(out.events).toEqual([]);
    expect(out.state).toBe(moved);
  });

  it('never picks the assignee as reviewer when it moves a task to In Review', () => {
    const { state } = busyState();
    // rng 0 is below REVIEW_PROBABILITY, so the action is a move to In Review.
    const action = pickSimulatedAction(state, () => 0);
    expect(action.kind).toBe('status');
    expect(action.reviewerId).not.toBe('antigravity');
  });
});
