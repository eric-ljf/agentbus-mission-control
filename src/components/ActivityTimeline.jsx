import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { authorName } from '../lib/selectors.js';
import '../styles/timeline.css';

export const EVENT_TYPES = [
  'task_created',
  'task_updated',
  'task_deleted',
  'status_changed',
  'assigned',
  'handoff',
  'verdict',
  'progress_note',
];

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

  const load = useCallback(
    async (before) => {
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
        setItems((prev) => (before == null ? page.items : [...prev, ...page.items]));
        setHasMore(Boolean(page.hasMore));
        setNextBefore(page.nextBefore ?? null);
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

  // Refetch from the top on mount, filter change, or activityVersion change.
  useEffect(() => {
    setUnavailable(false);
    load(null);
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
