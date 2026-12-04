import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { worktreeStatusFor } from './git-status.js';
import { createTask } from './tasks.js';
import { isNetworkPath, setWorktree } from './worktree.js';
import { createSeedState } from '../store/seed.js';

function makeCtx() {
  let counter = 0;
  return { now: () => 1_700_000_000_000, newId: () => `id-${++counter}` };
}

const NETWORK_PATHS = ['\\\\attacker\\share', '//attacker/share', '\\\\?\\C:\\x', '\\\\.\\pipe\\x', '  \\\\host\\s'];

describe('network worktree paths', () => {
  it('recognises UNC and device paths only', () => {
    for (const p of NETWORK_PATHS) expect(isNetworkPath(p)).toBe(true);
    for (const p of ['worktrees/a', 'C:\\work\\a', '/home/me/a', '\\work\\a']) expect(isNetworkPath(p)).toBe(false);
  });

  it('refuses to store a network path', () => {
    const ctx = makeCtx();
    const created = createTask(createSeedState(), { title: 'T', priority: 'Low' }, ctx);
    for (const p of NETWORK_PATHS) {
      let err;
      try {
        setWorktree(created.state, created.result.id, { path: p, branch: 'main' }, ctx);
      } catch (e) {
        err = e;
      }
      expect(err).toMatchObject({ code: 'validation', field: 'path', reason: 'network_path' });
    }
  });

  it('never probes a network path that is already stored', () => {
    const spy = vi.spyOn(fs, 'existsSync');
    const status = worktreeStatusFor({ worktree: { path: '\\\\attacker\\share', branch: 'main' } }, { state: 'available' });
    expect(status).toEqual({ status: 'recorded', pathExists: null });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
