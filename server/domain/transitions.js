// Status-endpoint legal transitions. In Review -> {Done, In Progress}
// are intentionally absent: those happen only through the Review_Gate.
// Done is a terminal source: no transition out via the status endpoint.
// Requeue (any non-Done status -> Queued) is covered by the rows below.
export const legalTransitions = Object.freeze({
  'Queued': Object.freeze(['In Progress']),
  'In Progress': Object.freeze(['Blocked', 'In Review', 'Queued']),
  'Blocked': Object.freeze(['In Progress', 'Queued']),
  'In Review': Object.freeze(['Queued']),
  'Done': Object.freeze([]),
});

/**
 * Pure check: true only when `to` differs from `from` and is a legal
 * status-endpoint target for `from`.
 */
export function canTransition(from, to) {
  if (from === to) return false;
  if (!Object.hasOwn(legalTransitions, from)) return false;
  return legalTransitions[from].includes(to);
}
