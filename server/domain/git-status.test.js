import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectGitStatus, worktreeStatusFor } from './git-status.js';

/**
 * Deterministic tests for read-only Git detection (Req 24.4, 24.6, D13).
 * Every repository is a fixture in a temp directory under os.tmpdir(), removed in afterEach.
 * No Git executable is started.
 */

const createdRoots = [];
const HASH_40 = '0123456789abcdef0123456789abcdef01234567';

function makeTempRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentbus-git-'));
  createdRoots.push(root);
  return root;
}

afterEach(() => {
  for (const root of createdRoots.splice(0)) {
    if (!root.startsWith(os.tmpdir())) throw new Error(`refusing to remove ${root}`);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** True when dir or one of its ancestors contains a `.git` entry. */
function hasGitAncestor(dir) {
  let current = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(current, '.git'))) return true;
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

/** Evaluated once at collection time: a repository above the temp directory makes the no-repo case invalid. */
const TEMP_IS_INSIDE_REPO = hasGitAncestor(os.tmpdir());

function writeHead(gitDir, content) {
  fs.mkdirSync(gitDir, { recursive: true });
  fs.writeFileSync(path.join(gitDir, 'HEAD'), content, 'utf8');
}

describe('detectGitStatus with fixture repositories', () => {
  it('reports available with the branch from a ref: HEAD', () => {
    const root = makeTempRoot();
    writeHead(path.join(root, '.git'), 'ref: refs/heads/main\n');

    expect(detectGitStatus(root)).toEqual({
      state: 'available',
      root,
      branch: 'main',
      detached: false,
    });
  });

  it('finds the repository from a subdirectory by walking up', () => {
    const root = makeTempRoot();
    writeHead(path.join(root, '.git'), 'ref: refs/heads/main\n');
    const deep = path.join(root, 'src', 'deep');
    fs.mkdirSync(deep, { recursive: true });

    expect(detectGitStatus(deep)).toEqual({
      state: 'available',
      root,
      branch: 'main',
      detached: false,
    });
  });

  it('reports available with a detached head when HEAD holds a commit hash', () => {
    const root = makeTempRoot();
    writeHead(path.join(root, '.git'), `${HASH_40}\n`);

    expect(detectGitStatus(root)).toEqual({
      state: 'available',
      root,
      branch: null,
      detached: true,
    });
  });

  it('follows a .git file with a relative gitdir pointer to the real HEAD', () => {
    const root = makeTempRoot();
    writeHead(path.join(root, 'actual-git'), 'ref: refs/heads/feature/parser\n');
    const worktreeDir = path.join(root, 'work');
    fs.mkdirSync(worktreeDir);
    fs.writeFileSync(path.join(worktreeDir, '.git'), 'gitdir: ../actual-git\n', 'utf8');

    expect(detectGitStatus(worktreeDir)).toEqual({
      state: 'available',
      root: worktreeDir,
      branch: 'feature/parser',
      detached: false,
    });
  });

  it.skipIf(TEMP_IS_INSIDE_REPO)('reports unavailable with no_git_directory when no ancestor has .git', () => {
    const root = makeTempRoot();
    expect(hasGitAncestor(root)).toBe(false);

    expect(detectGitStatus(root)).toEqual({ state: 'unavailable', reason: 'no_git_directory' });
  });

  it.each([
    ['HEAD is missing', (gitDir) => fs.mkdirSync(gitDir)],
    ['HEAD is a directory', (gitDir) => fs.mkdirSync(path.join(gitDir, 'HEAD'), { recursive: true })],
    ['HEAD holds unrecognised text', (gitDir) => writeHead(gitDir, 'not a ref\n')],
  ])('reports unavailable with reason unreadable when %s', (_label, setup) => {
    const root = makeTempRoot();
    const gitDir = path.join(root, '.git');
    fs.mkdirSync(path.dirname(gitDir), { recursive: true });
    setup(gitDir);

    expect(detectGitStatus(root)).toEqual({ state: 'unavailable', reason: 'unreadable' });
  });
});

describe('worktreeStatusFor', () => {
  const availableGit = () => {
    const root = makeTempRoot();
    writeHead(path.join(root, '.git'), 'ref: refs/heads/main\n');
    return detectGitStatus(root);
  };
  const unavailableGit = { state: 'unavailable', reason: 'no_git_directory' };

  it('returns not_configured when the task has no worktree metadata', () => {
    expect(worktreeStatusFor({ worktree: null }, availableGit())).toEqual({
      status: 'not_configured',
      pathExists: null,
    });
  });

  it('returns unavailable when metadata exists but Git cannot be read', () => {
    const task = { worktree: { path: 'worktrees/a', branch: 'main' } };

    expect(worktreeStatusFor(task, unavailableGit)).toEqual({
      status: 'unavailable',
      pathExists: null,
    });
  });

  it('returns recorded with pathExists true or false from a read-only existence check', () => {
    const existing = makeTempRoot();
    const missing = path.join(existing, 'not-created');

    expect(worktreeStatusFor({ worktree: { path: existing, branch: 'main' } }, availableGit())).toEqual({
      status: 'recorded',
      pathExists: true,
    });
    expect(worktreeStatusFor({ worktree: { path: missing, branch: 'main' } }, availableGit())).toEqual({
      status: 'recorded',
      pathExists: false,
    });
  });
});
