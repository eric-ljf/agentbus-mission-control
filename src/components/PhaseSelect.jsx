import { useId, useState } from 'react';
import { phaseOptions } from '../lib/selectors.js';
import '../styles/coordination.css';

/**
 * Current Task_Phase as text, plus a select of the phases the Task_Status permits.
 * When the status permits only one phase the select is disabled and the reason is shown.
 * A failed change shows the error and keeps the previous phase selected.
 */
export default function PhaseSelect({ task, onChange }) {
  const uid = useId();
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const headingId = `${uid}-title`;
  const selectId = `${uid}-phase`;
  const noteId = `${uid}-note`;

  const options = phaseOptions(task?.status);
  const current = task?.phase ?? null;
  const shown = pending ?? current ?? options[0] ?? '';

  let explanation = null;
  if (options.length === 0) {
    explanation = `No phase is permitted while the Task is ${task?.status ?? 'unknown'}.`;
  } else if (options.length === 1) {
    explanation = `Only ${options[0]} is permitted while the Task is ${task.status}.`;
  }

  const change = async (e) => {
    const next = e.target.value;
    if (next === current || busy) return;
    setError(null);
    setPending(next);
    setBusy(true);
    try {
      await onChange(next);
    } catch (err) {
      setError(err?.message || 'Could not change the phase');
    } finally {
      setPending(null);
      setBusy(false);
    }
  };

  return (
    <section className="coord-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Phase</h3>
      <p>
        Current phase: <span className="coord-value">{current ?? 'Not set'}</span>
      </p>
      {options.length > 0 && (
        <div className="coord-field">
          <label className="coord-label" htmlFor={selectId}>
            Change phase
          </label>
          <select
            id={selectId}
            className="coord-input"
            value={shown}
            disabled={options.length === 1 || busy}
            onChange={change}
            aria-describedby={explanation ? noteId : undefined}
          >
            {options.map((phase) => (
              <option key={phase} value={phase}>
                {phase}
              </option>
            ))}
          </select>
        </div>
      )}
      {explanation && (
        <p className="coord-muted" id={noteId}>
          {explanation}
        </p>
      )}
      {error && (
        <p className="coord-field-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
