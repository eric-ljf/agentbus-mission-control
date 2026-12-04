import { useState } from 'react';
import '../styles/app.css';

/** Simulator on/off switch. `onToggle(next)` returns a Promise; failures show an error. */
export default function SimulateToggle({ enabled = false, onToggle }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await onToggle(!enabled);
    } catch (err) {
      setError(err?.message || 'Could not change simulation');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="simulate">
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        className="btn simulate-switch"
        disabled={busy}
        onClick={toggle}
      >
        Simulate: {enabled ? 'On' : 'Off'}
      </button>
      {enabled && (
        <span className="badge simulating-indicator" role="status">
          SIMULATING
        </span>
      )}
      {error && (
        <span className="error-text" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
