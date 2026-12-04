// AgentBus Mission Control - Simulator (timer + side effects).
// Posts progress notes / In Review moves for busy agents while enabled.
import { defaultCtx } from './domain/common.js';
import { applySimulatedAction, pickSimulatedAction } from './domain/simulator-rules.js';

export const MIN_INTERVAL_MS = 3000;
export const MAX_INTERVAL_MS = 8000;

/** Random integer interval in [3000, 8000] inclusive. */
export function nextInterval(rng) {
  const r = Math.min(0.999999999, Math.max(0, rng()));
  return MIN_INTERVAL_MS + Math.floor(r * (MAX_INTERVAL_MS - MIN_INTERVAL_MS + 1));
}

/**
 * createSimulator({ store, rng?, setTimeoutImpl?, clearTimeoutImpl?, ctx?, logger? })
 * Returns { isEnabled(), setEnabled(bool), start(), stop(), tick() }.
 *   start(): begin from the persisted settings.simulatorEnabled (timer only if on)
 *   stop():  halt the timer without changing the persisted setting (shutdown)
 *   setEnabled(bool): update flag, timer and persisted setting
 */
export function createSimulator({
  store,
  rng = Math.random,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  ctx = defaultCtx(),
  logger = console,
} = {}) {
  let enabled = false;
  let timer = null;
  let generation = 0;

  function clearTimer() {
    generation += 1; // invalidates any in-flight tick scheduling
    if (timer !== null) {
      clearTimeoutImpl(timer);
      timer = null;
    }
  }

  function schedule() {
    if (!enabled || timer !== null) return; // never create duplicate timers
    const gen = generation;
    const handle = setTimeoutImpl(() => {
      if (gen !== generation) return;
      timer = null;
      tick().finally(() => {
        if (gen === generation) schedule();
      });
    }, nextInterval(rng));
    if (handle && typeof handle.unref === 'function') handle.unref();
    timer = handle;
  }

  /** One simulated activity. Never throws. */
  async function tick() {
    if (!enabled) return;
    try {
      const snapshot = store.getState();
      if (!snapshot || !pickSimulatedAction(snapshot, rng)) return; // nothing to do this interval
      await store.run((state) => {
        // Re-check enabled and re-pick against the live state inside the Mutator.
        if (!enabled) return { state, events: [], result: undefined };
        const action = pickSimulatedAction(state, rng);
        if (!action) return { state, events: [], result: undefined };
        // applySimulatedAction skips if the task is no longer In Progress / assigned.
        const out = applySimulatedAction(state, action, ctx);
        return { state: out.state, events: out.events ?? [], result: out.result };
      });
    } catch (err) {
      try {
        logger?.error?.('[simulator] tick failed:', err);
      } catch {
        /* logging must not break the loop */
      }
    }
  }

  function start() {
    let persisted = false;
    try {
      persisted = Boolean(store.getState()?.settings?.simulatorEnabled);
    } catch {
      persisted = false;
    }
    enabled = persisted;
    clearTimer();
    if (enabled) schedule();
  }

  function stop() {
    enabled = false;
    clearTimer();
  }

  async function setEnabled(value) {
    const next = Boolean(value);
    const previous = enabled;
    // Apply in memory first so generation stops immediately when turned off.
    enabled = next;
    if (next) schedule();
    else clearTimer();
    try {
      await store.run((state) => {
        state.settings.simulatorEnabled = next;
        return { state, events: [], result: undefined };
      });
    } catch (err) {
      // Persistence failed: restore the previous runtime state.
      enabled = previous;
      if (previous) schedule();
      else clearTimer();
      throw err;
    }
  }

  return {
    isEnabled: () => enabled,
    setEnabled,
    start,
    stop,
    tick,
  };
}
