import fs from 'node:fs';
import path from 'node:path';
import { isNetworkPath } from './worktree.js';

/*
 * Read-only Git detection. Only file checks and file reads are used.
 * No Git executable is started and nothing is written.
 */

const GIT_ENTRY = '.git';
const REF_HEAD = /^ref:\s*refs\/heads\/(.+)$/;
const COMMIT_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const GITDIR_POINTER = /^gitdir:(.*)$/m;

function statOrNull(p) {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

function readTextOrNull(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

function unavailable(reason) {
  return { state: 'unavailable', reason };
}

/**
 * Resolve the Git directory for a `.git` entry and read its HEAD.
 * `root` is the directory that contains the `.git` entry.
 */
function readRepository(root, gitEntry, entry) {
  let gitDir = gitEntry;

  if (!entry.isDirectory()) {
    // A `.git` file is a pointer: `gitdir: <path>`, relative to the file's directory.
    const pointer = readTextOrNull(gitEntry);
    if (pointer === null) return unavailable('unreadable');
    const target = GITDIR_POINTER.exec(pointer)?.[1].trim();
    if (!target) return unavailable('invalid_gitdir');
    gitDir = path.resolve(path.dirname(gitEntry), target);
    if (!statOrNull(gitDir)?.isDirectory()) return unavailable('invalid_gitdir');
  }

  const head = readTextOrNull(path.join(gitDir, 'HEAD'));
  if (head === null) return unavailable('unreadable');
  const text = head.trim();

  const ref = REF_HEAD.exec(text);
  if (ref) return { state: 'available', root, branch: ref[1].trim(), detached: false };
  if (COMMIT_HASH.test(text)) return { state: 'available', root, branch: null, detached: true };
  return unavailable('unreadable');
}

/**
 * Walk from `startDir` upward looking for a `.git` entry.
 * Returns { state: 'available', root, branch, detached } or { state: 'unavailable', reason }.
 * Reasons: 'no_git_directory', 'invalid_gitdir', 'unreadable'.
 */
export function detectGitStatus(startDir) {
  let dir = path.resolve(startDir);
  for (;;) {
    const gitEntry = path.join(dir, GIT_ENTRY);
    const entry = statOrNull(gitEntry);
    if (entry) return readRepository(dir, gitEntry, entry);

    const parent = path.dirname(dir);
    if (parent === dir) return unavailable('no_git_directory');
    dir = parent;
  }
}

/**
 * Worktree status shown for a Task.
 * - 'not_configured' when the Task has no Worktree_Metadata.
 * - 'unavailable' when metadata exists but Git status is not available.
 * - 'recorded' otherwise, with `pathExists` from a read-only existence check.
 * `pathExists` is null unless the status is 'recorded'.
 */
export function worktreeStatusFor(task, gitStatus) {
  if (!task.worktree) return { status: 'not_configured', pathExists: null };
  if (gitStatus?.state !== 'available') return { status: 'unavailable', pathExists: null };
  // Never probe a network path (older data may hold one): see isNetworkPath in worktree.js.
  if (isNetworkPath(task.worktree.path)) return { status: 'recorded', pathExists: null };
  return { status: 'recorded', pathExists: fs.existsSync(task.worktree.path) };
}
