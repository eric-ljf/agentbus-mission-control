import { validationError } from './errors.js';

export const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];
export const TASK_STATUSES = ['Queued', 'In Progress', 'Blocked', 'In Review', 'Done'];
export const AGENT_STATUSES = ['online', 'busy', 'offline'];

export const LIMITS = {
  titleMax: 120,
  descriptionMax: 2000,
  handoffNoteMax: 280,
  verdictCommentMax: 1000,
  progressNoteMax: 1000,
};

/** Length of a string after trimming leading/trailing whitespace; 0 for non-strings. */
export function trimmedLength(value) {
  return typeof value === 'string' ? value.trim().length : 0;
}

function requireTrimmed(value, field, label, max) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw validationError(field, `${label} is required`, 'required');
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw validationError(field, `${label} must be at most ${max} characters`, 'too_long');
  }
  return trimmed;
}

/** Returns the trimmed title (1..120 chars after trimming). */
export function validateTitle(value) {
  return requireTrimmed(value, 'title', 'Title', LIMITS.titleMax);
}

/** Returns the description (0..2000 chars). Missing/undefined becomes ''. */
export function validateDescription(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw validationError('description', 'Description must be text', 'invalid');
  }
  if (value.length > LIMITS.descriptionMax) {
    throw validationError(
      'description',
      `Description must be at most ${LIMITS.descriptionMax} characters`,
      'too_long',
    );
  }
  return value;
}

export function validatePriority(value) {
  if (!PRIORITIES.includes(value)) {
    throw validationError('priority', `Priority must be one of: ${PRIORITIES.join(', ')}`, 'invalid');
  }
  return value;
}

export function validateStatus(value) {
  if (!AGENT_STATUSES.includes(value)) {
    throw validationError('status', `Status must be one of: ${AGENT_STATUSES.join(', ')}`, 'invalid');
  }
  return value;
}

/** Returns trimmed handoff note (1..280 chars after trimming). */
export function validateHandoffNote(value) {
  return requireTrimmed(value, 'note', 'Handoff note', LIMITS.handoffNoteMax);
}

/**
 * Returns the verdict comment. When `required` (Rejected) it must be non-blank;
 * otherwise it may be empty. Always max 1000 chars.
 */
export function validateVerdictComment(value, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw validationError('comment', 'Comment is required', 'required');
    return '';
  }
  if (typeof value !== 'string') {
    throw validationError('comment', 'Comment must be text', 'invalid');
  }
  if (required && value.trim().length === 0) {
    throw validationError('comment', 'Comment is required', 'required');
  }
  if (value.length > LIMITS.verdictCommentMax) {
    throw validationError(
      'comment',
      `Comment must be at most ${LIMITS.verdictCommentMax} characters`,
      'too_long',
    );
  }
  return value;
}

/** Returns trimmed progress note (1..1000 chars after trimming). */
export function validateProgressNote(value) {
  return requireTrimmed(value, 'text', 'Progress note', LIMITS.progressNoteMax);
}
