import { conflict, notFound, validationError } from './errors.js';
import { cloneState, nextSeq, recordEvent } from './common.js';
import { defaultPhaseFor } from './phase.js';
import { validateProgressNote, validateVerdictComment } from './validate.js';

const REJECTION_CAP = 3;

function findTask(state, id) {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) throw notFound(`Task not found: ${id}`, 'id');
  return task;
}

/**
 * Review gate. Checks in order: In Review, needs-attention, reviewer independence,
 * then input validation. Throws before any state change (works on a clone).
 */
export function submitVerdict(state, id, input, ctx) {
  const task = findTask(state, id);
  if (task.status !== 'In Review') {
    throw conflict('not_in_review', 'Task is not In Review', 'status');
  }
  if (task.needsAttention) {
    throw conflict('needs_attention', 'Task needs attention before another verdict');
  }
  const { verdict, comment, reviewerId } = input ?? {};
  if (reviewerId !== undefined && reviewerId !== null && reviewerId === task.assigneeId) {
    throw validationError(
      'reviewerId',
      'Reviewer must not be the task assignee',
      'reviewer_is_assignee',
    );
  }
  if (verdict !== 'Approved' && verdict !== 'Rejected') {
    throw validationError('verdict', 'Verdict must be Approved or Rejected', 'invalid');
  }
  if (typeof reviewerId !== 'string' || !state.agents.some((a) => a.id === reviewerId)) {
    throw notFound('Reviewer not found', 'reviewerId');
  }
  const text = validateVerdictComment(comment, { required: verdict === 'Rejected' });

  const next = cloneState(state);
  const t = next.tasks.find((x) => x.id === id);
  const stored = {
    id: ctx.newId(),
    taskId: id,
    verdict,
    comment: text,
    reviewerId,
    at: ctx.now(),
    seq: nextSeq(next),
  };
  next.verdicts.push(stored);

  if (verdict === 'Approved') {
    t.status = 'Done';
    t.consecutiveRejections = 0;
  } else {
    t.status = 'In Progress';
    t.consecutiveRejections = (t.consecutiveRejections ?? 0) + 1;
    if (t.consecutiveRejections >= REJECTION_CAP) t.needsAttention = true;
  }
  t.phase = defaultPhaseFor(t.status);

  const events = [
    recordEvent(next, ctx, {
      type: 'verdict',
      taskId: id,
      taskTitle: t.title,
      agentId: reviewerId,
      summary: `${verdict}: ${t.title}${text ? ` - ${text}` : ''}`,
      meta: { from: 'In Review', to: t.status },
    }),
  ];
  return { state: next, events, result: stored };
}

/** Clears Needs_Attention and resets the rejection counter. */
export function clearAttention(state, id, ctx) {
  findTask(state, id);
  const next = cloneState(state);
  const t = next.tasks.find((x) => x.id === id);
  t.needsAttention = false;
  t.consecutiveRejections = 0;
  return { state: next, events: [], result: t };
}

/** Adds a trimmed progress note; authorAgentId null means the user. */
export function addProgressNote(state, id, text, author, ctx) {
  const task = findTask(state, id);
  const trimmed = validateProgressNote(text);
  const authorAgentId = author ?? null;
  if (authorAgentId !== null && !state.agents.some((a) => a.id === authorAgentId)) {
    throw notFound('Author agent not found', 'author');
  }
  const next = cloneState(state);
  const note = {
    id: ctx.newId(),
    taskId: id,
    text: trimmed,
    authorAgentId,
    at: ctx.now(),
    seq: nextSeq(next),
  };
  next.notes.push(note);
  const events = [
    recordEvent(next, ctx, {
      type: 'progress_note',
      taskId: id,
      taskTitle: task.title,
      agentId: authorAgentId,
      summary: `Note on ${task.title}: ${trimmed}`,
    }),
  ];
  return { state: next, events, result: note };
}
