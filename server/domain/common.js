// Uses the global Web Crypto API (Node 19+ and browsers). A `node:` import here would break the
// browser bundle, because the UI imports pure domain helpers that reach this module.
export const SUMMARY_MAX = 200;

/** Deep clone of plain JSON state. */
export function cloneState(state) {
  return structuredClone(state);
}

/** Default context; tests inject deterministic `now` / `newId`. */
export function defaultCtx() {
  return { now: () => Date.now(), newId: () => globalThis.crypto.randomUUID() };
}

export function truncateSummary(text, max = SUMMARY_MAX) {
  const s = String(text ?? '');
  return s.length > max ? s.slice(0, max) : s;
}

/**
 * Build an ActivityEvent, incrementing `state.seq` and appending to `state.events`.
 * MUTATES the given state, so call it only on a cloned working copy.
 * Returns the event.
 */
export function recordEvent(state, ctx, { type, taskId = null, taskTitle = '', agentId = null, summary, meta }) {
  state.seq = (state.seq ?? 0) + 1;
  const event = {
    id: ctx.newId(),
    seq: state.seq,
    at: ctx.now(),
    type,
    taskId,
    taskTitle,
    agentId,
    summary: truncateSummary(summary),
  };
  if (meta !== undefined) event.meta = meta;
  state.events.push(event);
  return event;
}

/** Allocate the next monotonic seq for records (handoffs, verdicts, notes) without an event. */
export function nextSeq(state) {
  state.seq = (state.seq ?? 0) + 1;
  return state.seq;
}
