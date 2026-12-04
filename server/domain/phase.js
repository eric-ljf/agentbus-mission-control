// Task_Phase model: a refinement of Task_Status (design "Execution phase model").
// Status stays authoritative. These tables only say which phases each status allows.
import { cloneState, recordEvent } from './common.js';
import { DomainError, conflict, notFound } from './errors.js';

export const TASK_PHASES = Object.freeze([
  'Planned',
  'Executing',
  'Verifying',
  'Recovering',
  'Reviewing',
  'Completed',
]);

const PHASE_TABLE = Object.freeze({
  'Queued': Object.freeze({ defaultPhase: 'Planned', permitted: Object.freeze(['Planned']) }),
  'In Progress': Object.freeze({
    defaultPhase: 'Executing',
    permitted: Object.freeze(['Executing', 'Verifying', 'Recovering']),
  }),
  'Blocked': Object.freeze({ defaultPhase: 'Recovering', permitted: Object.freeze(['Recovering']) }),
  'In Review': Object.freeze({ defaultPhase: 'Reviewing', permitted: Object.freeze(['Reviewing']) }),
  'Done': Object.freeze({ defaultPhase: 'Completed', permitted: Object.freeze(['Completed']) }),
});

function entryFor(status) {
  if (!Object.hasOwn(PHASE_TABLE, status)) {
    throw new DomainError('validation', `Unknown Task_Status: ${String(status)}`, { field: 'status' });
  }
  return PHASE_TABLE[status];
}

/** The Task_Phase a Task gets when it enters `status`. */
export function defaultPhaseFor(status) {
  return entryFor(status).defaultPhase;
}

/** A fresh array of the Task_Phase values `status` permits. */
export function permittedPhasesFor(status) {
  return [...entryFor(status).permitted];
}

/**
 * Manual Task_Phase change. The status decides which phases are permitted, so only
 * In Progress Tasks can change phase in practice. A no-op when `phase` is already set.
 * Returns { state, events, result: task }.
 */
export function setPhase(state, taskId, phase, ctx) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) throw notFound('Task not found', 'id');
  if (!permittedPhasesFor(task.status).includes(phase)) {
    throw conflict(
      'phase_status_mismatch',
      `Phase ${String(phase)} is not permitted while the Task is ${task.status}`,
      'phase',
    );
  }
  if (task.phase === phase) return { state, events: [], result: task };

  const next = cloneState(state);
  const t = next.tasks.find((x) => x.id === taskId);
  const from = t.phase;
  t.phase = phase;
  const event = recordEvent(next, ctx, {
    type: 'phase_changed',
    taskId: t.id,
    taskTitle: t.title,
    agentId: null,
    summary: `${t.title}: phase ${from} → ${phase}`,
    meta: { from, to: phase },
  });
  return { state: next, events: [event], result: t };
}
