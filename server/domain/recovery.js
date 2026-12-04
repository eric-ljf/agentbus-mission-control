import { cloneState, nextSeq, recordEvent } from './common.js';
import { conflict, notFound, validationError } from './errors.js';

/** The five nextAction values a Recovery_Record may carry (Requirement 17.1). */
export const NEXT_ACTIONS = Object.freeze(['retry', 'reassign', 'requeue', 'await_dependency', 'escalate']);

const RECOVERABLE_STATUSES = Object.freeze(['In Progress', 'Blocked']);
const RECOVERING = 'Recovering';

/** Trimmed text of 1..max characters, or a validation error naming `field`. */
function requireText(value, field, label, max) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw validationError(field, `${label} is required`, 'required');
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw validationError(field, `${label} must be at most ${max} characters`, 'too_long');
  }
  return trimmed;
}

/**
 * Record what failed, what was attempted and the safe next action for a Task that is
 * In Progress or Blocked. Status, assignee and Verdicts are not changed (D10).
 * An In Progress Task gets Task_Phase `Recovering`. A Blocked Task already has that phase.
 * Exactly one `recovery_recorded` event is recorded, with meta { from: previousPhase, to: 'Recovering' }.
 *
 * Checks run in this order, before any state change: not_found, not_recoverable, then input.
 * Pure: works on a clone and returns { state, events, result: record }.
 */
export function recordRecovery(state, taskId, input, ctx) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) throw notFound('Task not found', 'id');
  if (!RECOVERABLE_STATUSES.includes(task.status)) {
    throw conflict(
      'not_recoverable',
      `Recovery cannot be recorded while the Task is ${task.status}`,
      'status',
    );
  }

  const { failure, attempted, nextAction, safeNextAction } = input ?? {};
  const cleanFailure = requireText(failure, 'failure', 'Failure', 500);
  const cleanAttempted = requireText(attempted, 'attempted', 'Attempted action', 500);
  if (!NEXT_ACTIONS.includes(nextAction)) {
    throw validationError(
      'nextAction',
      `Next action must be one of: ${NEXT_ACTIONS.join(', ')}`,
      'invalid',
    );
  }
  const cleanSafeNextAction = requireText(safeNextAction, 'safeNextAction', 'Safe next action', 280);

  const next = cloneState(state);
  if (!Array.isArray(next.recoveries)) next.recoveries = [];
  const t = next.tasks.find((x) => x.id === taskId);

  const phaseBefore = t.phase ?? null;
  t.phase = RECOVERING;

  const record = {
    id: ctx.newId(),
    taskId,
    failure: cleanFailure,
    attempted: cleanAttempted,
    nextAction,
    safeNextAction: cleanSafeNextAction,
    phaseBefore,
    at: ctx.now(),
    seq: nextSeq(next),
  };
  next.recoveries.push(record);

  const event = recordEvent(next, ctx, {
    type: 'recovery_recorded',
    taskId: t.id,
    taskTitle: t.title,
    agentId: t.assigneeId ?? null,
    summary: `Recovery recorded for "${t.title}": ${nextAction}`,
    meta: { from: phaseBefore, to: RECOVERING },
  });

  return { state: next, events: [event], result: record };
}
