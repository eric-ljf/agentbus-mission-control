import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { authorName } from '../lib/selectors.js';
import { TIMELINE_TYPES } from '../../server/domain/activity.js';
import '../styles/timeline.css';

// Every Activity_Event type the API records, including the coordination types.
export const EVENT_TYPES = TIMELINE_TYPES;

/**
 * New first page merged over the list already shown: items newer than the oldest item of the
 * new page replace the top, and the older pages the user loaded with "Load more" stay.
 */
export function mergeTopPage(prev, page) {
  if (page.length === 0) return prev;
  const oldestSeq = Math.min(...page.map((i) => i.seq));
  const ids = new Set(page.map((i) => i.id ?? i.seq));
  return [...page, ...prev.filter((i) => i.seq < oldestSeq && !ids.has(i.id ?? i.seq))];
}

const formatTime = (at) => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? String(at) : d.toLocaleString();
};

export default function ActivityTimeline({ agents = [], activityVersion, onOpenTask }) {
  const [type, setType] = useState('');
  const [agentId, setAgentId] = useState('');
  const [items, setItems] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  // The request that last failed, so Retry repeats it (first page or a "Load more" page).
  const failedBefore = useRef(null);
  const requestId = useRef(0);
  // True once "Load more" added an older page; live refreshes then merge instead of replacing.
  const extraPages = useRef(false);
  const lastLoad = useRef(null);

  const load = useCallback(
    async (before, { merge = false } = {}) => {
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const page = await api.listActivity({
          type: type || undefined,
          agentId: agentId || undefined,
          before: before ?? undefined,
        });
        if (id !== requestId.current) return;
        if (before != null) {
          extraPages.current = true;
          setItems((prev) => [...prev, ...page.items]);
          setHasMore(Boolean(page.hasMore));
          setNextBefore(page.nextBefore ?? null);
        } else if (merge) {
          // Keep the older pages' paging cursor; only the top of the list changes.
          setItems((prev) => mergeTopPage(prev, page.items));
        } else {
          extraPages.current = false;
          setItems(page.items);
          setHasMore(Boolean(page.hasMore));
          setNextBefore(page.nextBefore ?? null);
        }
        setLoaded(true);
        failedBefore.current = null;
      } catch (e) {
        if (id !== requestId.current) return;
        failedBefore.current = before ?? null;
        setError(e?.message || 'Failed to load activity');
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [type, agentId],
  );

  // Refetch from the top on mount, filter change, or activityVersion change. A live change with
  // older pages loaded merges new events at the top, so the pages the user loaded are kept.
  useEffect(() => {
    const filterChanged = lastLoad.current !== load;
    lastLoad.current = load;
    if (filterChanged) setUnavailable(false);
    load(null, { merge: !filterChanged && extraPages.current });
    return () => {
      requestId.current++;
    };
  }, [load, activityVersion]);

  const open = (item) => {
    if (item.taskExists) {
      setUnavailable(false);
      onOpenTask?.(item.taskId);
    } else {
      setUnavailable(true);
    }
  };

  return (
    <section className="timeline" aria-label="Activity timeline">
      <h2>Activity</h2>
      <div className="timeline-filters">
        <label>
          Type
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All types</option>
            {EVENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label>
          Agent
          <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">All agents</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {unavailable && (
        <div className="timeline-unavailable" role="alert">
          Task unavailable: this task no longer exists.
        </div>
      )}

      {error && (
        <div className="timeline-error" role="alert">
          <span>Failed to load activity: {error}</span>
          <button
            type="button"
            className="timeline-action"
            onClick={() => load(failedBefore.current)}
          >
            Retry
          </button>
        </div>
      )}

      {loaded && items.length === 0 && !error && (
        <p className="timeline-empty">No events found.</p>
      )}

      {items.length > 0 && (
        <ul className="timeline-list">
          {items.map((item) => (
            <li key={item.id ?? item.seq}>
              <button type="button" className="timeline-entry" onClick={() => open(item)}>
                <span className="timeline-entry-head">
                  <span className="badge timeline-type">{item.type}</span>
                  <time>{formatTime(item.at)}</time>
                </span>
                <span className="timeline-summary">{item.summary}</span>
                <span className="timeline-meta">
                  <span>Task: {item.taskTitle || '(no task)'}</span>
                  <span>Agent: {authorName(agents, item.agentId ?? null)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {hasMore && (
        <button
          type="button"
          className="timeline-action"
          disabled={loading}
          onClick={() => load(nextBefore)}
        >
          {loading ? 'Loading…' : 'Load more'}
        </button>
      )}
      {loading && items.length === 0 && <p className="muted">Loading…</p>}
    </section>
  );
}
