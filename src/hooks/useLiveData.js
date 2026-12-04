import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';

export const RETRY_MS = 5000;

const EMPTY = { agents: [], tasks: [], simulator: { enabled: false } };

/**
 * Loads agents, tasks and simulator state; subscribes to SSE signals and refetches
 * the matching resource. On failure sets `connectionLost` and retries every 5 s,
 * keeping previously loaded data. `activityVersion` bumps on `activity` signals.
 */
export function useLiveData({ eventSourceImpl, retryMs = RETRY_MS } = {}) {
  const [data, setData] = useState(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [connectionLost, setConnectionLost] = useState(false);
  const [activityVersion, setActivityVersion] = useState(0);
  const alive = useRef(true);

  const fetchers = {
    agents: async () => ({ agents: await api.listAgents() }),
    tasks: async () => ({ tasks: await api.listTasks() }),
    simulator: async () => ({ simulator: await api.getSimulator() }),
  };

  const refetch = useCallback(async (kinds = ['agents', 'tasks', 'simulator']) => {
    try {
      const parts = await Promise.all(kinds.map((k) => fetchers[k]()));
      if (!alive.current) return true;
      setData((prev) => Object.assign({}, prev, ...parts));
      setLoaded(true);
      setLoadError(null);
      setConnectionLost(false);
      return true;
    } catch (err) {
      if (!alive.current) return false;
      setLoadError(err);
      setConnectionLost(true);
      return false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    alive.current = true;
    let source = null;
    let timer = null;

    const scheduleRetry = () => {
      if (timer || !alive.current) return;
      timer = setTimeout(async () => {
        timer = null;
        const ok = await refetch();
        if (ok) {
          setActivityVersion((v) => v + 1);
          connect();
        } else {
          scheduleRetry();
        }
      }, retryMs);
    };

    const connect = () => {
      if (source) source.close();
      const ES = eventSourceImpl ?? globalThis.EventSource;
      if (!ES) return;
      source = new ES('/api/events/stream');
      source.onmessage = (ev) => {
        let kind;
        try {
          kind = JSON.parse(ev.data).kind;
        } catch {
          return;
        }
        if (kind === 'activity') setActivityVersion((v) => v + 1);
        else if (fetchers[kind]) refetch([kind]).then((ok) => !ok && scheduleRetry());
      };
      source.onerror = () => {
        setConnectionLost(true);
        source.close();
        source = null;
        scheduleRetry();
      };
    };

    refetch().then((ok) => {
      if (ok) connect();
      else scheduleRetry();
    });

    return () => {
      alive.current = false;
      if (timer) clearTimeout(timer);
      if (source) source.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventSourceImpl, retryMs, refetch]);

  return { ...data, loaded, loadError, connectionLost, activityVersion, refetch };
}
