import { useEffect, useId, useRef, useState } from 'react';
import '../styles/dialogs.css';

/** Pick the receiving agent (or none) for a handoff. Escape / Cancel call onCancel. */
export default function HandoffTarget({ task, agents = [], onConfirm, onCancel }) {
  const uid = useId();
  const selectRef = useRef(null);
  const options = agents.filter((a) => a.id !== task?.assigneeId);
  const [target, setTarget] = useState(options[0]?.id ?? '');

  useEffect(() => {
    const prev = document.activeElement;
    selectRef.current?.focus();
    return () => prev?.focus?.();
  }, []);

  return (
    <div className="dlg-backdrop">
      <div
        className="dlg"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-t`}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onCancel();
          }
        }}
      >
        <h2 id={`${uid}-t`}>Hand off to…</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onConfirm(target || null);
          }}
        >
          <div className="dlg-field">
            <label htmlFor={`${uid}-s`}>Receiving agent</label>
            <select id={`${uid}-s`} ref={selectRef} value={target} onChange={(e) => setTarget(e.target.value)}>
              {options.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
              {task?.assigneeId && <option value="">Unassigned (remove assignee)</option>}
            </select>
          </div>
          <div className="dlg-actions">
            <button type="button" className="dlg-btn" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="dlg-btn primary">
              Continue
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
