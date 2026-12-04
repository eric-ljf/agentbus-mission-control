import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';

/**
 * Real AI runs, kept at the App level so a run's progress and error survive the card being
 * re-mounted in another column (a move by the user or the simulator).
 *
 * runs: { [taskId]: { status: 'running', startedAt } | { status: 'failed', error } }
 * start(id): runs the model; resolves after the run ends. Calls onDone() after a success.
 * cancel(id): aborts the request; the API stops the model when the connection drops.
 * dismiss(id): clears a failure message.
 */
export function useAiRuns({ onDone, runImpl = api.runTaskAi, now = Date.now } = {}) {
  const [runs, setRuns] = useState({});
  const controllers = useRef(new Map());
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const setEntry = useCallback((id, entry) => {
    setRuns((prev) => {
      const next = { ...prev };
      if (entry) next[id] = entry;
      else delete next[id];
      return next;
    });
  }, []);

  const start = useCallback(
    async (id) => {
      if (controllers.current.has(id)) return;
      const controller = new AbortController();
      controllers.current.set(id, controller);
      setEntry(id, { status: 'running', startedAt: now() });
      try {
        await runImpl(id, { signal: controller.signal });
        setEntry(id, null);
        await onDoneRef.current?.();
      } catch (err) {
        if (controller.signal.aborted) setEntry(id, null);
        else setEntry(id, { status: 'failed', error: err?.message || 'Real AI execution failed' });
      } finally {
        controllers.current.delete(id);
      }
    },
    [now, runImpl, setEntry],
  );

  const cancel = useCallback((id) => controllers.current.get(id)?.abort(), []);
  const dismiss = useCallback((id) => setEntry(id, null), [setEntry]);

  // Leaving the page cancels every run in flight.
  useEffect(
    () => () => {
      for (const controller of controllers.current.values()) controller.abort();
    },
    [],
  );

  return { runs, start, cancel, dismiss };
}

/** Whole seconds since `startedAt`, re-rendered once per second while mounted. */
export function useElapsedSeconds(startedAt, { now = Date.now, intervalMs = 1000 } = {}) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (startedAt == null) return undefined;
    const timer = setInterval(() => setTick((t) => t + 1), intervalMs);
    return () => clearInterval(timer);
  }, [startedAt, intervalMs]);
  return startedAt == null ? 0 : Math.max(0, Math.floor((now() - startedAt) / 1000));
}
