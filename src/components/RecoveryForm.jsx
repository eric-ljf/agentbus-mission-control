import { useId, useState } from 'react';
import '../styles/coordination.css';

export const NEXT_ACTIONS = [
  { value: 'retry', label: 'Retry' },
  { value: 'reassign', label: 'Reassign' },
  { value: 'requeue', label: 'Requeue' },
  { value: 'await_dependency', label: 'Await dependency' },
  { value: 'escalate', label: 'Escalate' },
];

const RECOVERABLE_STATUSES = ['In Progress', 'Blocked'];
const TEXT_LIMITS = { failure: 500, attempted: 500, safeNextAction: 280 };
const TEXT_LABELS = {
  failure: 'Failure',
  attempted: 'Attempted action',
  safeNextAction: 'Safe next action',
};
const FIELDS = ['failure', 'attempted', 'nextAction', 'safeNextAction'];
const EMPTY = { failure: '', attempted: '', nextAction: 'retry', safeNextAction: '' };

/** Client-side checks that mirror the API rules. Returns { field: message } for each invalid field. */
export function validateRecovery(values) {
  const errors = {};
  for (const field of Object.keys(TEXT_LIMITS)) {
    const trimmed = values[field].trim();
    const label = TEXT_LABELS[field];
    if (trimmed.length === 0) errors[field] = `${label} is required`;
    else if (trimmed.length > TEXT_LIMITS[field]) {
      errors[field] = `${label} must be at most ${TEXT_LIMITS[field]} characters`;
    }
  }
  if (!NEXT_ACTIONS.some((a) => a.value === values.nextAction)) {
    errors.nextAction = 'Choose one of the five next actions';
  }
  return errors;
}

const newestFirst = (records) =>
  [...records].sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || (b.seq ?? 0) - (a.seq ?? 0));

const actionLabel = (value) => NEXT_ACTIONS.find((a) => a.value === value)?.label ?? value;

function RecordList({ records }) {
  const headingId = useId();
  if (records.length === 0) return null;
  return (
    <section aria-labelledby={headingId}>
      <h4 id={headingId}>Prior recovery records</h4>
      <ol className="coord-list">
        {newestFirst(records).map((r) => (
          <li key={r.id ?? r.seq}>
            <div className="coord-record-head">
              <span>{actionLabel(r.nextAction)}</span>
              <time>{new Date(r.at).toLocaleString()}</time>
            </div>
            <dl className="coord-record-body">
              <dt>Failure</dt>
              <dd>{r.failure}</dd>
              <dt>Attempted</dt>
              <dd>{r.attempted}</dd>
              <dt>Safe next action</dt>
              <dd>{r.safeNextAction}</dd>
            </dl>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * Recovery form for an In Progress or Blocked Task. Field errors from the API appear beside their
 * input when `error.field` names one; other errors appear at the top of the form. Entered values
 * stay in place when a submission fails. `onSubmit` receives trimmed values and returns a Promise.
 */
export default function RecoveryForm({ task, records = [], onSubmit, onCancel }) {
  const uid = useId();
  const [values, setValues] = useState(EMPTY);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const headingId = `${uid}-title`;

  if (!RECOVERABLE_STATUSES.includes(task?.status)) {
    return (
      <section className="coord-section" aria-labelledby={headingId}>
        <h3 id={headingId}>Recovery</h3>
        <p className="coord-muted">Recovery is available only for In Progress or Blocked tasks.</p>
      </section>
    );
  }

  const setValue = (name, value) => {
    setValues((prev) => ({ ...prev, [name]: value }));
    setFieldErrors((prev) => {
      if (!(name in prev)) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setFormError(null);
    const errors = validateRecovery(values);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});
    setBusy(true);
    try {
      await onSubmit({
        failure: values.failure.trim(),
        attempted: values.attempted.trim(),
        nextAction: values.nextAction,
        safeNextAction: values.safeNextAction.trim(),
      });
      setValues(EMPTY);
    } catch (err) {
      const message = err?.message || 'Could not record the recovery';
      if (err?.field && FIELDS.includes(err.field)) setFieldErrors({ [err.field]: message });
      else setFormError(message);
    } finally {
      setBusy(false);
    }
  };

  const textField = (name, id) => {
    const error = fieldErrors[name];
    const errorId = `${id}-error`;
    const countId = `${id}-count`;
    const max = TEXT_LIMITS[name];
    const length = values[name].trim().length;
    return (
      <div className="coord-field">
        <label className="coord-label" htmlFor={id}>
          {TEXT_LABELS[name]}
        </label>
        <textarea
          id={id}
          className="coord-input coord-textarea"
          value={values[name]}
          onChange={(e) => setValue(name, e.target.value)}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={[error ? errorId : null, countId].filter(Boolean).join(' ')}
        />
        <span id={countId} className={`coord-counter${length > max ? ' over' : ''}`}>
          {length}/{max}
        </span>
        {error && (
          <p className="coord-field-error" id={errorId} role="alert">
            {error}
          </p>
        )}
      </div>
    );
  };

  const actionId = `${uid}-nextAction`;
  const actionError = fieldErrors.nextAction;

  return (
    <section className="coord-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Recovery</h3>
      <form className="coord-form" onSubmit={submit} noValidate>
        {formError && (
          <p className="coord-error" role="alert">
            {formError}
          </p>
        )}
        {textField('failure', `${uid}-failure`)}
        {textField('attempted', `${uid}-attempted`)}
        <div className="coord-field">
          <label className="coord-label" htmlFor={actionId}>
            Next action
          </label>
          <select
            id={actionId}
            className="coord-input"
            value={values.nextAction}
            onChange={(e) => setValue('nextAction', e.target.value)}
            aria-invalid={actionError ? 'true' : undefined}
            aria-describedby={actionError ? `${actionId}-error` : undefined}
          >
            {NEXT_ACTIONS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
          {actionError && (
            <p className="coord-field-error" id={`${actionId}-error`} role="alert">
              {actionError}
            </p>
          )}
        </div>
        {textField('safeNextAction', `${uid}-safeNextAction`)}
        <div className="coord-actions">
          {onCancel && (
            <button type="button" className="coord-btn" onClick={onCancel}>
              Cancel
            </button>
          )}
          <button type="submit" className="coord-btn primary" disabled={busy}>
            {busy ? 'Recording…' : 'Record recovery'}
          </button>
        </div>
      </form>
      <RecordList records={records} />
    </section>
  );
}
