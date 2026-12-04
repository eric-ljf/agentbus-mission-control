import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import { useLiveData } from './useLiveData.js';

class IdleEventSource {
  close() {}
}

afterEach(() => vi.restoreAllMocks());

describe('useLiveData response order', () => {
  it('drops an older tasks response that arrives after a newer one', async () => {
    vi.spyOn(api, 'listAgents').mockResolvedValue([]);
    vi.spyOn(api, 'getSimulator').mockResolvedValue({ enabled: false });
    const calls = [];
    vi.spyOn(api, 'listTasks').mockImplementation(
      () =>
        new Promise((resolve) => {
          calls.push(resolve);
        }),
    );

    const { result } = renderHook(() => useLiveData({ eventSourceImpl: IdleEventSource }));
    await waitFor(() => expect(calls).toHaveLength(1));
    act(() => calls[0]([]));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    let older;
    let newer;
    act(() => {
      older = result.current.refetch(['tasks']);
      newer = result.current.refetch(['tasks']);
    });
    await act(async () => {
      calls[2]([{ id: 't1', status: 'In Review' }]);
      await newer;
      calls[1]([{ id: 't1', status: 'In Progress' }]);
      await older;
    });
    expect(result.current.tasks).toEqual([{ id: 't1', status: 'In Review' }]);
  });
});
