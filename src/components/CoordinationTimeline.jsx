import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { authorName } from '../lib/selectors.js';
import '../styles/coordination.css';

const byAtThenSeq = (a, b) => (a.at ?? 0) - (b.at ?? 0) || (a.seq ?? 0) - (b.seq ?? 0);

const formatTime = (at) => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? String(at) : d.toLocaleString();
};

/**
 * Coordination_Timeline of one Task, oldest first. `loadTimeline(taskId)` resolves to
 * { taskExists, items } and rejects with an ApiError (code `not_found` when the Task and its
 * events are gone). Entries already shown stay visible when a reload fails.
 */
export default function CoordinationTimeline({ taskId, agents = [], loadTimeline, refreshKey }) {
  const uid = useId();
  const headingId = `${uid}-title`;
  const [items, setItems] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [taskExists, setTaskExists] = useState(true);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState(null);
  const requestId = useRef(0);
  // Read through a ref so an inline loader from the parent does not trigger reloads on every render.
  const loaderRef = useRef(loadTimeline);
  loaderRef.current = loadTimeline;

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const res = await loaderRef.current(taskId);
      if (id !== requestId.current) return;
      setItems([...(res?.items ?? [])].sort(byAtThenSeq));
      setTaskExists(res?.taskExists !== false);
      setMissing(false);
      setLoaded(true);
    } catch (err) {
      if (id !== requestId.current) return;
      if (err?.code === 'not_found') {
        setItems([]);
        setTaskExists(false);
        setMissing(true);
        setLoaded(true);
      } else {
        setError(err?.message || 'Could not load the timeline');
      }
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [taskId]);

  // A different Task starts from an empty timeline.
  useEffect(() => {
    setItems([]);
    setLoaded(false);
    setTaskExists(true);
    setMissing(false);
    setError(null);
  }, [taskId]);

  // Load on mount, on Task change and on refreshKey change. Cancel any request still in flight.
  useEffect(() => {
    load();
    return () => {
      requestId.current += 1;
    };
  }, [load, refreshKey]);

  const unavailable = missing || (loaded && !taskExists);

  return (
    <section className="coord-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Coordination timeline</h3>
      {unavailable && (
        <p className="coord-notice" role="alert">
          Task unavailable
        </p>
      )}
      {error && (
        <div className="coord-error" role="alert">
          <p>Could not load the timeline: {error}</p>
          <button type="button" className="coord-btn" onClick={load} disabled={loading}>
            Retry
          </button>
        </div>
      )}
      {!loaded && loading && (
        <p className="coord-muted" role="status">
          Loading timeline…
        </p>
      )}
      {loaded && !unavailable && items.length === 0 && !error && (
        <p className="coord-muted">No coordination events yet</p>
      )}
      {items.length > 0 && (
        <ol className="coord-timeline">
          {items.map((item) => (
            <li key={item.id ?? item.seq}>
              <div className="coord-entry">
                <div className="coord-entry-head">
                  <span className="badge coord-type">{item.type}</span>
                  <time>{formatTime(item.at)}</time>
                </div>
                <p className="coord-summary">{item.summary}</p>
                <p className="coord-meta">Agent: {authorName(agents, item.agentId ?? null)}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
