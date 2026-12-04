import { useEffect, useRef, useState } from 'react';
import '../styles/app.css';

/** Reset button with inline confirmation. Cancel sends nothing. */
export default function ResetControl({ onReset }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const openRef = useRef(null);
  const cancelRef = useRef(null);

  // Focus the safe choice, so pressing Enter twice on Reset cannot erase everything.
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
  }, [confirming]);

  const cancel = () => {
    setConfirming(false);
    setTimeout(() => openRef.current?.focus(), 0);
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onReset();
      setConfirming(false);
    } catch (err) {
      setError(err?.message || 'Reset failed');
    } finally {
      setBusy(false);
    }
  };

  if (!confirming) {
    return (
      <div className="reset">
        <button
          type="button"
          className="btn"
          ref={openRef}
          onClick={() => {
            setError(null);
            setConfirming(true);
          }}
        >
          Reset
        </button>
        {error && (
          <span className="error-text" role="alert">
            {error}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className="reset reset-confirm"
      role="alertdialog"
      aria-label="Confirm reset"
      onKeyDown={(e) => e.key === 'Escape' && cancel()}
    >
      <span>Erase all tasks and history and restore the demo agents?</span>
      <button type="button" className="btn" ref={cancelRef} onClick={cancel}>
        Cancel
      </button>
      <button type="button" className="btn danger-btn" disabled={busy} onClick={confirm}>
        {busy ? 'Resetting…' : 'Confirm reset'}
      </button>
      {error && (
        <span className="error-text" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
