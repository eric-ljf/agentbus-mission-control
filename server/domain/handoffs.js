import { cloneState, nextSeq, recordEvent } from './common.js';
import { notFound, validationError } from './errors.js';
import { validateHandoffNote } from './validate.js';

/** Order by createdAt, then id. Same rule the dependency code uses for traversal order. */
function compareCreatedThenId(a, b) {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * Handoff_Context for a Task: its direct prerequisites that are not Done, and the most recent
 * Recovery_Record. Defined here (not in recovery.js) because it only reads state, so no import
 * cycle is possible. Missing `dependencies` or `recoveries` arrays read as empty.
 *
 * Returns { unmetPrerequisites: [{taskId, title, status}], latestRecovery: record | null }.
 * The latest record is the one with the greatest (at, seq). It is returned as a shallow copy.
 */
export function handoffContext(state, taskId) {
  if (!state.tasks.some((t) => t.id === taskId)) throw notFound('Task not found', 'id');

  const tasksById = new Map(state.tasks.map((t) => [t.id, t]));
  const unmetPrerequisites = (state.dependencies ?? [])
    .filter((e) => e.taskId === taskId)
    .map((e) => tasksById.get(e.dependsOnTaskId))
    .filter((p) => p !== undefined && p.status !== 'Done')
    .sort(compareCreatedThenId)
    .map((p) => ({ taskId: p.id, title: p.title, status: p.status }));

  let latest = null;
  for (const r of state.recoveries ?? []) {
    if (r.taskId !== taskId) continue;
    if (
      latest === null ||
      r.at > latest.at ||
      (r.at === latest.at && r.seq > latest.seq)
    ) {
      latest = r;
    }
  }

  return { unmetPrerequisites, latestRecovery: latest === null ? null : { ...latest } };
}

/**
 * Assign, re-assign (handoff) or unassign a task.
 *
 * - First assignment (no current assignee, agentId set): emits `assigned`, note ignored.
 * - Re-assignment or unassign: requires a trimmed note of 1..280 chars; stores a Handoff
 *   and a `handoff` event together.
 * - Rejects not-found task/agent and same-agent requests without changing state.
 *
 * Pure: works on a clone and returns { state, events, result }.
 */
export function setAssignee(state, id, agentId, note, ctx) {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) throw notFound('Task not found', 'id');

  const target = agentId ?? null;
  const previous = task.assigneeId ?? null;

  let targetAgent = null;
  if (target !== null) {
    targetAgent = state.agents.find((a) => a.id === target);
    if (!targetAgent) throw notFound('Agent not found', 'agentId');
  }

  if (target === previous) {
    throw validationError(
      'agentId',
      target === null ? 'Task is already unassigned' : 'Agent is already assigned to this task',
      'already_assigned',
    );
  }

  const isFirstAssignment = previous === null && target !== null;
  const cleanNote = isFirstAssignment ? null : validateHandoffNote(note);

  const next = cloneState(state);
  const draft = next.tasks.find((t) => t.id === id);
  const nameOf = (aid) => next.agents.find((a) => a.id === aid)?.name ?? aid;
  draft.assigneeId = target;

  const events = [];
  if (isFirstAssignment) {
    events.push(
      recordEvent(next, ctx, {
        type: 'assigned',
        taskId: draft.id,
        taskTitle: draft.title,
        agentId: target,
        summary: `Assigned "${draft.title}" to ${nameOf(target)}`,
      }),
    );
  } else {
    const at = ctx.now();
    const handoff = {
      id: ctx.newId(),
      taskId: draft.id,
      fromAgentId: previous,
      toAgentId: target,
      note: cleanNote,
      context: handoffContext(state, id),
      at,
      seq: nextSeq(next),
    };
    next.handoffs.push(handoff);
    const toText = target === null ? 'no one (unassigned)' : nameOf(target);
    events.push(
      recordEvent(next, ctx, {
        type: 'handoff',
        taskId: draft.id,
        taskTitle: draft.title,
        agentId: target,
        summary: `Handoff of "${draft.title}" from ${nameOf(previous)} to ${toText}: ${cleanNote}`,
        meta: { from: previous, to: target },
      }),
    );
  }

  return { state: next, events, result: draft };
}
