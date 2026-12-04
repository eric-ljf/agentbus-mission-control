import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSeedState } from '../store/seed.js';
import { DomainError } from './errors.js';
import { clearWorktree, setWorktree } from './worktree.js';
import { createTask } from './tasks.js';

/**
 * Deterministic unit tests for Worktree_Metadata (Req 24.1, 24.2, 24.3, 24.7).
 * Values are text only. The file system is checked to be untouched, and only temp directories
 * under os.tmpdir() are created. Every temp directory is removed in afterEach.
 */

const createdRoots = [];

function makeTempRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentbus-worktree-'));
  createdRoots.push(root);
  return root;
}

afterEach(() => {
  for (const root of createdRoots.splice(0)) {
    if (!root.startsWith(os.tmpdir())) throw new Error(`refusing to remove ${root}`);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makeCtx() {
  const clock = { time: 1_000 };
  let counter = 0;
  return {
    clock,
    now: () => clock.time,
    newId: () => {
      counter += 1;
      return `id-${String(counter).padStart(4, '0')}`;
    },
  };
}

function stateWithTask() {
  const ctx = makeCtx();
  const created = createTask(createSeedState(), { title: 'Parser work', priority: 'High' }, ctx);
  return { ctx, state: created.state, id: created.result.id };
}

function thrownBy(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('expected the call to throw');
}

/** Sorted listing of every entry under dir: relative path, kind, size and modification time. */
function listTree(dir) {
  const rows = [];
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      const stat = fs.statSync(full);
      rows.push({
        rel: path.relative(dir, full).split(path.sep).join('/'),
        dir: entry.isDirectory(),
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      });
      if (entry.isDirectory()) visit(full);
    }
  };
  visit(dir);
  return rows.sort((a, b) => a.rel.localeCompare(b.rel));
}

describe('setWorktree valid values', () => {
  it('stores the trimmed path and branch and records one worktree_updated event', () => {
    const { ctx, state, id } = stateWithTask();

    const result = setWorktree(
      state,
      id,
      { path: '  worktrees/parser-a  ', branch: '  feature/parser-v2  ' },
      ctx,
    );

    expect(result.state.tasks[0].worktree).toEqual({
      path: 'worktrees/parser-a',
      branch: 'feature/parser-v2',
    });
    expect(result.events).toHaveLength(1);
    expect(result.events[0].type).toBe('worktree_updated');
    expect(result.events[0].meta).toEqual({ path: 'worktrees/parser-a', branch: 'feature/parser-v2' });
  });

  it('accepts a path of 260 characters and a branch of 120 characters', () => {
    const { ctx, state, id } = stateWithTask();

    const result = setWorktree(state, id, { path: 'p'.repeat(260), branch: 'b'.repeat(120) }, ctx);

    expect(result.state.tasks[0].worktree.path).toHaveLength(260);
    expect(result.state.tasks[0].worktree.branch).toHaveLength(120);
  });

  it('does not change the input state', () => {
    const { ctx, state, id } = stateWithTask();
    const snapshot = structuredClone(state);

    setWorktree(state, id, { path: 'worktrees/x', branch: 'main' }, ctx);

    expect(state).toEqual(snapshot);
  });
});

describe('setWorktree invalid values', () => {
  const validBranch = 'feature/ok';

  it.each([
    ['empty', '', 'required'],
    ['whitespace only', '   ', 'required'],
    ['too long', 'p'.repeat(261), 'too_long'],
    ['contains a control character', 'worktrees/bad\u0007name', 'invalid'],
    ['contains a tab', 'worktrees/tab\there', 'invalid'],
    ['not text', 42, 'invalid'],
  ])('rejects a path that is %s, naming the path field', (_label, value, reason) => {
    const { ctx, state, id } = stateWithTask();
    const snapshot = structuredClone(state);

    const err = thrownBy(() => setWorktree(state, id, { path: value, branch: validBranch }, ctx));

    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe('validation');
    expect(err.field).toBe('path');
    expect(err.reason).toBe(reason);
    expect(state).toEqual(snapshot);
  });

  it.each([
    ['empty', '', 'required'],
    ['whitespace only', '  ', 'required'],
    ['too long', 'b'.repeat(121), 'too_long'],
    ['contains ".."', 'feature..x', 'invalid'],
    ['starts with "-"', '-main', 'invalid'],
    ['contains a space', 'bad branch', 'invalid'],
    ['contains "@"', 'feat@x', 'invalid'],
  ])('rejects a branch that is %s, naming the branch field', (_label, value, reason) => {
    const { ctx, state, id } = stateWithTask();

    const err = thrownBy(() => setWorktree(state, id, { path: 'worktrees/ok', branch: value }, ctx));

    expect(err.code).toBe('validation');
    expect(err.field).toBe('branch');
    expect(err.reason).toBe(reason);
    expect(state.tasks[0].worktree).toBeNull();
  });

  it('reports not_found for a missing task', () => {
    const { ctx, state } = stateWithTask();
    const err = thrownBy(() => setWorktree(state, 'missing', { path: 'a', branch: 'b' }, ctx));
    expect(err.code).toBe('not_found');
  });
});

describe('clearWorktree', () => {
  it('sets the worktree to null and records one worktree_updated event with null meta', () => {
    const { ctx, state, id } = stateWithTask();
    const configured = setWorktree(state, id, { path: 'worktrees/x', branch: 'main' }, ctx);

    const cleared = clearWorktree(configured.state, id, ctx);

    expect(cleared.state.tasks[0].worktree).toBeNull();
    expect(cleared.events).toHaveLength(1);
    expect(cleared.events[0].type).toBe('worktree_updated');
    expect(cleared.events[0].meta).toEqual({ path: null, branch: null });
  });
});

describe('worktree functions never touch the file system', () => {
  it('leaves a temp directory listing unchanged and creates nothing at the recorded path', () => {
    const root = makeTempRoot();
    fs.mkdirSync(path.join(root, 'existing'));
    fs.writeFileSync(path.join(root, 'existing', 'notes.txt'), 'keep me', 'utf8');
    const before = listTree(root);

    const wouldBe = path.join(root, 'worktrees', 'not-created');
    const { ctx, state, id } = stateWithTask();

    const set = setWorktree(state, id, { path: wouldBe, branch: 'feature/no-create' }, ctx);
    const cleared = clearWorktree(set.state, id, ctx);

    expect(cleared.state.tasks[0].worktree).toBeNull();
    expect(fs.existsSync(wouldBe)).toBe(false);
    expect(listTree(root)).toEqual(before);
  });
});
