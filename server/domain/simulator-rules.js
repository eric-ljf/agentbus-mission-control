import { addProgressNote } from './review.js';
import { changeStatus } from './tasks.js';

export const REVIEW_PROBABILITY = 0.15;

/** Fixed progress-note phrases; each is 1 to 280 characters. */
export const PROGRESS_PHRASES = Object.freeze([
  'Started working through the implementation plan.',
  'Finished the first pass, running local checks now.',
  'Found an edge case and adjusting the approach.',
  'Refactoring a helper to keep the change small.',
  'Tests are green on the main path, covering error cases next.',
  'Waiting on a dependency check, continuing in the meantime.',
  'Cleaning up naming and comments before review.',
  'Halfway through, no blockers so far.',
]);

function pick(list, rng) {
  const i = Math.min(list.length - 1, Math.floor(rng() * list.length));
  return list[i];
}

/**
 * Pure. Chooses one busy agent that has an In Progress task assigned to it and
 * returns an action description, or null when none exists.
 * rng: () => number in [0, 1).
 * isTaskBusy: optional (taskId) => boolean; busy tasks (a real AI run in flight) are skipped
 * so the simulator cannot move a task out from under that run.
 * Action: {kind: 'status', agentId, taskId, to: 'In Review', reviewerId}
 *       | {kind: 'note', agentId, taskId, text}
 */
export function pickSimulatedAction(state, rng, isTaskBusy = () => false) {
  const eligible = (t) => t.status === 'In Progress' && !isTaskBusy(t.id);
  const candidates = state.agents.filter(
    (a) => a.status === 'busy' && state.tasks.some((t) => eligible(t) && t.assigneeId === a.id),
  );
  if (candidates.length === 0) return null;

  const agent = pick(candidates, rng);
  const tasks = state.tasks.filter((t) => eligible(t) && t.assigneeId === agent.id);
  const task = pick(tasks, rng);

  if (rng() < REVIEW_PROBABILITY) {
    // Reviewer must differ from the assignee (reviewer independence).
    const reviewers = state.agents.filter((a) => a.id !== task.assigneeId);
    if (reviewers.length > 0) {
      const reviewer = pick(reviewers, rng);
      return { kind: 'status', agentId: agent.id, taskId: task.id, to: 'In Review', reviewerId: reviewer.id };
    }
  }
  return { kind: 'note', agentId: agent.id, taskId: task.id, text: pick(PROGRESS_PHRASES, rng) };
}

/**
 * Applies an action from pickSimulatedAction using the same domain functions as user
 * actions. Skips (returns the unchanged state, no events) when the task is gone, no
 * longer In Progress, or no longer assigned to the acting agent. Never emits verdicts
 * or handoffs; the author is always the acting agent.
 */
export function applySimulatedAction(state, action, ctx) {
  const task = action && state.tasks.find((t) => t.id === action.taskId);
  if (!task || task.status !== 'In Progress' || task.assigneeId !== action.agentId) {
    return { state, events: [], result: undefined, skipped: true };
  }
  if (action.kind === 'status') {
    return changeStatus(
      state,
      action.taskId,
      'In Review',
      { reviewerId: action.reviewerId, agentId: action.agentId },
      ctx,
    );
  }
  if (action.kind === 'note') {
    return addProgressNote(state, action.taskId, action.text, action.agentId, ctx);
  }
  return { state, events: [], result: undefined, skipped: true };
}
