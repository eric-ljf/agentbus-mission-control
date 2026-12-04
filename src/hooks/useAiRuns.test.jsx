import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useAiRuns } from './useAiRuns.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useAiRuns', () => {
  it('tracks a run from start to success and then refreshes', async () => {
    const gate = deferred();
    const runImpl = vi.fn(() => gate.promise);
    const onDone = vi.fn();
    const { result } = renderHook(() => useAiRuns({ runImpl, onDone, now: () => 1000 }));

    let run;
    act(() => {
      run = result.current.start('t1');
    });
    expect(result.current.runs.t1).toEqual({ status: 'running', startedAt: 1000 });

    await act(async () => {
      gate.resolve({});
      await run;
    });
    expect(result.current.runs.t1).toBeUndefined();
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('ignores a second start for the same task while it runs', () => {
    const runImpl = vi.fn(() => new Promise(() => {}));
    const { result } = renderHook(() => useAiRuns({ runImpl }));
    act(() => {
      result.current.start('t1');
    });
    act(() => {
      result.current.start('t1');
    });
    expect(runImpl).toHaveBeenCalledOnce();
  });

  it('keeps a failure until it is dismissed', async () => {
    const runImpl = vi.fn(async () => {
      throw new Error('Real AI execution failed');
    });
    const { result } = renderHook(() => useAiRuns({ runImpl }));
    await act(async () => {
      await result.current.start('t1');
    });
    expect(result.current.runs.t1).toEqual({ status: 'failed', error: 'Real AI execution failed' });
    act(() => result.current.dismiss('t1'));
    expect(result.current.runs.t1).toBeUndefined();
  });

  it('aborts the request on cancel and shows no error', async () => {
    const runImpl = vi.fn(
      (id, { signal }) =>
        new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Request was cancelled')));
        }),
    );
    const { result } = renderHook(() => useAiRuns({ runImpl }));
    let run;
    act(() => {
      run = result.current.start('t1');
    });
    await act(async () => {
      result.current.cancel('t1');
      await run;
    });
    expect(runImpl.mock.calls[0][1].signal.aborted).toBe(true);
    expect(result.current.runs.t1).toBeUndefined();
  });
});
