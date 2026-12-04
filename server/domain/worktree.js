import { cloneState, recordEvent } from './common.js';
import { notFound, validationError } from './errors.js';

const PATH_MAX = 260;
const BRANCH_MAX = 120;
const BRANCH_PATTERN = /^[A-Za-z0-9._/-]+$/;

function findTask(state, id) {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) throw notFound('Task not found', 'id');
  return task;
}

/**
 * True for a network or device path: `\\server\share`, `//server/share`, `\\?\` and `\\.\`.
 * Checking such a path makes Windows open an SMB connection (which can send the user's NTLM
 * credentials to that server) and can block the API until the network times out.
 */
export function isNetworkPath(text) {
  return typeof text === 'string' && /^[\\/]{2}/.test(text.trim());
}

function hasControlCharacter(text) {
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** Returns the trimmed path (1..260 characters, no control characters). Text only; never touches the file system. */
function validatePath(value) {
  if (typeof value !== 'string') {
    throw validationError('path', 'Worktree path must be text', 'invalid');
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw validationError('path', 'Worktree path is required', 'required');
  }
  if (trimmed.length > PATH_MAX) {
    throw validationError('path', `Worktree path must be at most ${PATH_MAX} characters`, 'too_long');
  }
  if (hasControlCharacter(trimmed)) {
    throw validationError('path', 'Worktree path must not contain control characters', 'invalid');
  }
  if (isNetworkPath(trimmed)) {
    throw validationError('path', 'Worktree path must be a local folder, not a network or device path', 'network_path');
  }
  return trimmed;
}

/**
 * Returns the trimmed branch (1..120 characters from letters, digits, `.`, `_`, `/` and `-`,
 * no `..`, no leading `-`). Text only; Git is never queried.
 */
function validateBranch(value) {
  if (typeof value !== 'string') {
    throw validationError('branch', 'Branch must be text', 'invalid');
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw validationError('branch', 'Branch is required', 'required');
  }
  if (trimmed.length > BRANCH_MAX) {
    throw validationError('branch', `Branch must be at most ${BRANCH_MAX} characters`, 'too_long');
  }
  if (!BRANCH_PATTERN.test(trimmed) || trimmed.includes('..') || trimmed.startsWith('-')) {
    throw validationError(
      'branch',
      'Branch may contain only letters, digits, ".", "_", "/" and "-", must not contain "..", and must not start with "-"',
      'invalid',
    );
  }
  return trimmed;
}

/**
 * Store Worktree_Metadata `{path, branch}` on a Task and record one `worktree_updated` event.
 * Pure: works on a clone. Never creates a worktree or changes Git.
 */
export function setWorktree(state, taskId, input, ctx) {
  findTask(state, taskId);
  const src = input ?? {};
  const path = validatePath(src.path);
  const branch = validateBranch(src.branch);

  const next = cloneState(state);
  const draft = findTask(next, taskId);
  draft.worktree = { path, branch };
  const event = recordEvent(next, ctx, {
    type: 'worktree_updated',
    taskId: draft.id,
    taskTitle: draft.title,
    agentId: null,
    summary: `Worktree set for "${draft.title}": ${branch}`,
    meta: { path, branch },
  });
  return { state: next, events: [event], result: draft };
}

/**
 * Clear a Task's Worktree_Metadata to "not configured" and record one `worktree_updated` event.
 * Deletes nothing: no directory, file or Git reference is touched.
 */
export function clearWorktree(state, taskId, ctx) {
  findTask(state, taskId);

  const next = cloneState(state);
  const draft = findTask(next, taskId);
  draft.worktree = null;
  const event = recordEvent(next, ctx, {
    type: 'worktree_updated',
    taskId: draft.id,
    taskTitle: draft.title,
    agentId: null,
    summary: `Worktree cleared for "${draft.title}"`,
    meta: { path: null, branch: null },
  });
  return { state: next, events: [event], result: draft };
}
