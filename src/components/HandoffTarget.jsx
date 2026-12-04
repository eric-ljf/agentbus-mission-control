import { useId, useState } from 'react';
import { Modal } from './Dialogs.jsx';
import '../styles/dialogs.css';

/** Pick the receiving agent (or none) for a handoff. Escape / Cancel call onCancel. */
export default function HandoffTarget({ task, agents = [], onConfirm, onCancel }) {
  const uid = useId();
  const options = agents.filter((a) => a.id !== task?.assigneeId);
  const [target, setTarget] = useState(options[0]?.id ?? '');

  return (
    <Modal title="Hand off to…" onCancel={onCancel}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(target || null);
        }}
      >
        <div className="dlg-field">
          <label htmlFor={`${uid}-s`}>Receiving agent</label>
          <select id={`${uid}-s`} data-autofocus value={target} onChange={(e) => setTarget(e.target.value)}>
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
    </Modal>
  );
}
