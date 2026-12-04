import { describe, expect, it, vi } from 'vitest';
import { isValidState, renameWithRetry } from './fileStore.js';
import { createSeedState } from './seed.js';

const busy = (code) => Object.assign(new Error(code), { code });

describe('renameWithRetry', () => {
  it('retries a rename that fails while the file is briefly locked', () => {
    const rename = vi.fn().mockImplementationOnce(() => {
      throw busy('EPERM');
    }).mockImplementationOnce(() => {
      throw busy('EBUSY');
    }).mockImplementation(() => {});
    renameWithRetry('a', 'b', { rename, delayMs: 1 });
    expect(rename).toHaveBeenCalledTimes(3);
  });

  it('gives up after the last attempt', () => {
    const rename = vi.fn(() => {
      throw busy('EPERM');
    });
    expect(() => renameWithRetry('a', 'b', { rename, attempts: 3, delayMs: 1 })).toThrow('EPERM');
    expect(rename).toHaveBeenCalledTimes(3);
  });

  it('does not retry other errors', () => {
    const rename = vi.fn(() => {
      throw busy('ENOENT');
    });
    expect(() => renameWithRetry('a', 'b', { rename, delayMs: 1 })).toThrow('ENOENT');
    expect(rename).toHaveBeenCalledOnce();
  });
});

describe('isValidState', () => {
  it('rejects a task with an unknown status', () => {
    const state = createSeedState();
    state.tasks.push({
      id: 't1',
      title: 'x',
      status: 'Finished',
      phase: 'Planned',
      consecutiveRejections: 0,
      needsAttention: false,
      worktree: null,
    });
    expect(isValidState(state)).toBe(false);
    state.tasks[0].status = 'Queued';
    expect(isValidState(state)).toBe(true);
  });
});
