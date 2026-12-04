import { cloneState, recordEvent } from './common.js';
import { conflict, notFound, validationError } from './errors.js';
import { defaultPhaseFor } from './phase.js';
import { canTransition } from './transitions.js';
import {
  TASK_STATUSES,
  validateDescription,
  validatePriority,
  validateStatus,
  validateTitle,
} from './validate.js';

function findTask(state, id) {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) throw notFound('Task not found', 'id');
  return task;
}

function requireAgent(state, agentId, field) {
  if (typeof agentId !== 'string' || !state.agents.some((a) => a.id === agentId)) {
    throw notFound('Agent not found', field);
  }
  return agentId;
}

/** Create a Queued task. input: {title, description?, priority, assigneeId?} */
export function createTask(state, input, ctx) {
  const i = input ?? {};
  const title = validateTitle(i.title);
  const description = validateDescription(i.description);
  const priority = validatePriority(i.priority);
  const assigneeId = i.assigneeId == null ? null : requireAgent(state, i.assigneeId, 'assigneeId');

  const next = cloneState(state);
  const task = {
    id: ctx.newId(),
    title,
    description,
    assigneeId,
    priority,
    status: 'Queued',
    phase: defaultPhaseFor('Queued'),
    worktree: null,
    reviewerId: null,
    createdAt: ctx.now(),
    consecutiveRejections: 0,
    needsAttention: false,
  };
  next.tasks.push(task);
  const event = recordEvent(next, ctx, {
    type: 'task_created',
    taskId: task.id,
    taskTitle: task.title,
    agentId: assigneeId,
    summary: `Task created: ${task.title}`,
  });
  return { state: next, events: [event], result: task };
}

/** Edit title, description and/or priority. Only provided fields change. */
export function updateTask(state, id, patch, ctx) {
  findTask(state, id);
  const p = patch ?? {};
  const changes = {};
  if (p.title !== undefined) changes.title = validateTitle(p.title);
  if (p.description !== undefined) changes.description = validateDescription(p.description);
  if (p.priority !== undefined) changes.priority = validatePriority(p.priority);

  const next = cloneState(state);
  const task = findTask(next, id);
  Object.assign(task, changes);
  const event = recordEvent(next, ctx, {
    type: 'task_updated',
    taskId: task.id,
    taskTitle: task.title,
    agentId: task.assigneeId,
    summary: `Task updated: ${task.title}`,
  });
  return { state: next, events: [event], result: task };
}

/**
 * Remove a task; all earlier events are retained, plus a task_deleted event.
 * Every Dependency that names the task (as dependent or prerequisite) is removed in the same
 * transition. No event is recorded for the removed edges (D6). Handoffs, verdicts, notes and
 * recoveries of the task are kept.
 */
export function deleteTask(state, id, ctx) {
  findTask(state, id);
  const next = cloneState(state);
  const task = findTask(next, id);
  next.tasks = next.tasks.filter((t) => t.id !== id);
  next.dependencies = (next.dependencies ?? []).filter(
    (e) => e.taskId !== id && e.dependsOnTaskId !== id,
  );
  const event = recordEvent(next, ctx, {
    type: 'task_deleted',
    taskId: task.id,
    taskTitle: task.title,
    agentId: task.assigneeId,
    summary: `Task deleted: ${task.title}`,
  });
  return { state: next, events: [event], result: undefined };
}

/**
 * Status-endpoint move. opts: {reviewerId?, agentId?}. agentId is the acting agent
 * (e.g. simulator), recorded on the event; null means the user.
 */
export function changeStatus(state, id, to, opts, ctx) {
  const task = findTask(state, id);
  const o = opts ?? {};
  if (!TASK_STATUSES.includes(to)) {
    throw validationError('status', `Status must be one of: ${TASK_STATUSES.join(', ')}`, 'invalid');
  }
  const from = task.status;
  if (from === to) return { state, events: [], result: task };

  if (from === 'In Review' && to === 'Done') {
    throw conflict(
      'review_gate_required',
      'Moving from In Review to Done requires a Review Gate verdict',
      'status',
    );
  }
  if (!canTransition(from, to)) {
    throw conflict('illegal_transition', `Transition from ${from} to ${to} is not allowed`, 'status');
  }
  let reviewerId = null;
  if (to === 'In Review') {
    if (o.reviewerId == null || o.reviewerId === '') {
      throw validationError('reviewerId', 'A reviewer is required to move to In Review', 'required');
    }
    reviewerId = requireAgent(state, o.reviewerId, 'reviewerId');
    // Same rule as the Review Gate: naming the assignee would leave a Verdict nobody may give.
    if (reviewerId === task.assigneeId) {
      throw validationError('reviewerId', 'Reviewer must not be the task assignee', 'reviewer_is_assignee');
    }
  }

  const next = cloneState(state);
  const t = findTask(next, id);
  t.status = to;
  t.phase = defaultPhaseFor(to);
  if (to === 'In Review') t.reviewerId = reviewerId;
  const event = recordEvent(next, ctx, {
    type: 'status_changed',
    taskId: t.id,
    taskTitle: t.title,
    agentId: o.agentId ?? null,
    summary: `${t.title}: ${from} → ${to}`,
    meta: { from, to },
  });
  return { state: next, events: [event], result: t };
}

/** Set an agent's status. Records no activity event. */
export function setAgentStatus(state, id, status) {
  if (!state.agents.some((a) => a.id === id)) throw notFound('Agent not found', 'id');
  const value = validateStatus(status);
  const next = cloneState(state);
  const agent = next.agents.find((a) => a.id === id);
  agent.status = value;
  return { state: next, events: [], result: agent };
}
