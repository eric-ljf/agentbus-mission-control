import { useId, useState } from 'react';
import '../styles/coordination.css';

const isDone = (status) => status === 'Done';

/**
 * Prerequisites ("Waits on") and dependents of one Task. The add form lists Tasks from `tasks`,
 * excluding this Task and its existing prerequisites. A Done Task gets no add form, because the
 * API rejects a new prerequisite for a Done dependent. Controls appear only when their callback is
 * passed. `onAddDependency(dependsOnTaskId)` and `onRemoveDependency(dependsOnTaskId)` return
 * Promises that reject with an ApiError. The error is shown inline and carries `reason` (for
 * example `dependency_cycle` or `dependency_exists`).
 */
export default function DependencyPanel({
  task,
  prerequisites = [],
  dependents = [],
  tasks,
  onAddDependency,
  onRemoveDependency,
}) {
  const uid = useId();
  const headingId = `${uid}-title`;
  const selectId = `${uid}-select`;
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const prerequisiteIds = new Set(prerequisites.map((p) => p.taskId));
  const candidates = (Array.isArray(tasks) ? tasks : []).filter(
    (t) => t.id !== task.id && !prerequisiteIds.has(t.id),
  );
  const canAdd = typeof onAddDependency === 'function' && Array.isArray(tasks) && !isDone(task.status);
  const doneNotice = typeof onAddDependency === 'function' && isDone(task.status);

  const run = async (fn, fallback) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (err) {
      setError({
        message: err?.message || fallback,
        reason: err?.reason ?? err?.code ?? null,
      });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (e) => {
    e.preventDefault();
    if (!selected) return;
    const id = selected;
    const ok = await run(() => onAddDependency(id), 'Could not add the dependency');
    if (ok) setSelected('');
  };

  const remove = (id) => run(() => onRemoveDependency(id), 'Could not remove the dependency');

  return (
    <section className="coord-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Dependencies</h3>

      {error && (
        <p className="coord-error" role="alert" data-reason={error.reason ?? undefined}>
          {error.message}
        </p>
      )}

      <h4>Waits on</h4>
      {prerequisites.length === 0 ? (
        <p className="coord-muted">No prerequisites</p>
      ) : (
        <ul className="coord-list">
          {prerequisites.map((p) => (
            <li key={p.taskId}>
              <div className="coord-record-head">
                <span>{p.title ?? p.taskId}</span>
                <span className={`badge ${isDone(p.status) ? 'dep-done' : 'dep-unfinished'}`}>
                  {isDone(p.status) ? 'Done' : 'Unfinished'}
                </span>
              </div>
              <div className="coord-muted">Status: {p.status ?? 'unknown'}</div>
              {typeof onRemoveDependency === 'function' && (
                <div className="coord-actions">
                  <button
                    type="button"
                    className="coord-btn danger"
                    aria-label={`Remove prerequisite ${p.title ?? p.taskId}`}
                    disabled={busy}
                    onClick={() => remove(p.taskId)}
                  >
                    Remove
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <h4>Waiting on this task</h4>
      {dependents.length === 0 ? (
        <p className="coord-muted">No dependents</p>
      ) : (
        <ul className="coord-list">
          {dependents.map((d) => (
            <li key={d.taskId}>
              <div className="coord-record-head">
                <span>{d.title ?? d.taskId}</span>
                <span className="coord-muted">{d.status ?? 'unknown'}</span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {doneNotice && (
        <p className="coord-muted">A Done task cannot gain new prerequisites.</p>
      )}

      {canAdd && (
        <form className="coord-form" onSubmit={add} noValidate>
          <div className="coord-field">
            <label className="coord-label" htmlFor={selectId}>
              Add prerequisite
            </label>
            <select
              id={selectId}
              className="coord-input"
              value={selected}
              disabled={busy}
              onChange={(e) => setSelected(e.target.value)}
            >
              <option value="">Choose a task</option>
              {candidates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} ({t.status})
                </option>
              ))}
            </select>
            {candidates.length === 0 && <p className="coord-muted">No other tasks to choose from</p>}
          </div>
          <div className="coord-actions">
            <button type="submit" className="coord-btn primary" disabled={!selected || busy}>
              {busy ? 'Saving…' : 'Add dependency'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
