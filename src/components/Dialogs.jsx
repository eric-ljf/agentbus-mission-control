import { useCallback, useEffect, useId, useRef, useState } from 'react';
import '../styles/dialogs.css';

const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];
const LIMITS = { title: 120, description: 2000, note: 280, comment: 1000 };

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Modal shell: role=dialog, aria-modal, labelled, focus trap, Escape cancels, focus restored. */
/** Shared modal: labelled dialog, focus on open, Tab trap, Escape to cancel, focus returned on close. */
export function Modal({ title, onCancel, children, describedBy }) {
  const titleId = useId();
  const ref = useRef(null);
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;

  useEffect(() => {
    const previous = document.activeElement;
    const node = ref.current;
    const first = node?.querySelector('[data-autofocus]') ?? node?.querySelector(FOCUSABLE);
    (first ?? node)?.focus();
    return () => {
      if (previous && typeof previous.focus === 'function') previous.focus();
    };
  }, []);

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      cancelRef.current?.();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = Array.from(ref.current.querySelectorAll(FOCUSABLE));
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const firstEl = items[0];
    const lastEl = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === firstEl || document.activeElement === ref.current)) {
      e.preventDefault();
      lastEl.focus();
    } else if (!e.shiftKey && document.activeElement === lastEl) {
      e.preventDefault();
      firstEl.focus();
    }
  };

  return (
    <div className="dlg-backdrop">
      <div
        ref={ref}
        className="dlg"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/**
 * Submission state + error mapping. Errors whose `field` matches one of `fields`
 * are shown beside that input; everything else is shown at the top of the form.
 * Entered values live in the caller's state, so they are preserved on failure.
 */
function useSubmit(fields) {
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const clearField = useCallback((name) => {
    setFieldErrors((prev) => {
      if (!(name in prev)) return prev;
      const { [name]: _removed, ...rest } = prev;
      return rest;
    });
  }, []);

  const fail = useCallback(
    (err) => {
      const message = err?.message || 'Something went wrong';
      if (err?.field && fields.includes(err.field)) {
        setFieldErrors({ [err.field]: message });
        setFormError(null);
      } else {
        setFieldErrors({});
        setFormError(message);
      }
    },
    [fields],
  );

  const run = useCallback(
    async (fn) => {
      setFieldErrors({});
      setFormError(null);
      setBusy(true);
      try {
        await fn();
      } catch (err) {
        fail(err);
      } finally {
        setBusy(false);
      }
    },
    [fail],
  );

  const setLocalErrors = useCallback((errs) => {
    setFormError(null);
    setFieldErrors(errs);
  }, []);

  return { busy, fieldErrors, formError, clearField, run, setLocalErrors };
}

function FormError({ message }) {
  if (!message) return null;
  return (
    <p className="dlg-error dlg-form-error" role="alert">
      {message}
    </p>
  );
}

function Field({ id, label, error, children, counter }) {
  return (
    <div className="dlg-field">
      <label htmlFor={id}>{label}</label>
      {children}
      {counter}
      {error && (
        <p className="dlg-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function Counter({ id, value, max }) {
  const over = value.length > max;
  return (
    <span id={id} className={`dlg-counter${over ? ' over' : ''}`} aria-live="off">
      {value.length}/{max}
    </span>
  );
}

function Actions({ busy, submitLabel, onCancel, danger, submitDisabled }) {
  return (
    <div className="dlg-actions">
      <button type="button" className="dlg-btn" onClick={onCancel}>
        Cancel
      </button>
      <button
        type="submit"
        className={`dlg-btn ${danger ? 'danger' : 'primary'}`}
        disabled={busy || submitDisabled}
      >
        {busy ? 'Saving…' : submitLabel}
      </button>
    </div>
  );
}

function agentOptions(agents) {
  return (agents ?? []).map((a) => (
    <option key={a.id} value={a.id}>
      {a.name}
    </option>
  ));
}

/** Agents allowed to review a task: everyone except its assignee (an agent cannot review itself). */
export function reviewerChoices(agents, assigneeId) {
  return (agents ?? []).filter((a) => a.id !== assigneeId);
}

/** First preferred id that is a valid reviewer, otherwise the first valid reviewer, otherwise ''. */
export function defaultReviewer(agents, assigneeId, preferred = []) {
  const choices = reviewerChoices(agents, assigneeId);
  for (const id of preferred) if (id && choices.some((a) => a.id === id)) return id;
  return choices[0]?.id ?? '';
}

const errProps = (id, error, extra) => ({
  id,
  'aria-invalid': error ? 'true' : undefined,
  'aria-describedby': [error ? `${id}-error` : null, extra].filter(Boolean).join(' ') || undefined,
});

/* ------------------------------------------------------------------ TaskForm */

const TASK_FIELDS = ['title', 'description', 'priority', 'assigneeId'];

export function TaskForm({ mode = 'create', initial = {}, agents = [], onSubmit, onCancel }) {
  const uid = useId();
  const [title, setTitle] = useState(initial.title ?? '');
  const [description, setDescription] = useState(initial.description ?? '');
  const [priority, setPriority] = useState(initial.priority ?? 'Medium');
  const [assigneeId, setAssigneeId] = useState(initial.assigneeId ?? '');
  const { busy, fieldErrors, formError, clearField, run, setLocalErrors } = useSubmit(TASK_FIELDS);

  const submit = (e) => {
    e.preventDefault();
    const trimmed = title.trim();
    const errs = {};
    if (trimmed.length === 0) errs.title = 'Title is required';
    else if (trimmed.length > LIMITS.title) errs.title = `Title must be at most ${LIMITS.title} characters`;
    if (description.length > LIMITS.description) {
      errs.description = `Description must be at most ${LIMITS.description} characters`;
    }
    if (Object.keys(errs).length > 0) {
      setLocalErrors(errs);
      return;
    }
    const input = { title: trimmed, description, priority };
    if (mode === 'create') input.assigneeId = assigneeId || null;
    run(() => onSubmit(input));
  };

  return (
    <Modal title={mode === 'edit' ? 'Edit task' : 'New task'} onCancel={onCancel}>
      <form onSubmit={submit} noValidate>
        <FormError message={formError} />
        <Field id={`${uid}-title`} label="Title" error={fieldErrors.title}>
          <input
            type="text"
            data-autofocus
            value={title}
            maxLength={undefined}
            onChange={(e) => {
              setTitle(e.target.value);
              clearField('title');
            }}
            {...errProps(`${uid}-title`, fieldErrors.title)}
          />
        </Field>
        <Field
          id={`${uid}-description`}
          label="Description"
          error={fieldErrors.description}
          counter={<Counter id={`${uid}-dcount`} value={description} max={LIMITS.description} />}
        >
          <textarea
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              clearField('description');
            }}
            {...errProps(`${uid}-description`, fieldErrors.description, `${uid}-dcount`)}
          />
        </Field>
        <Field id={`${uid}-priority`} label="Priority" error={fieldErrors.priority}>
          <select
            value={priority}
            onChange={(e) => {
              setPriority(e.target.value);
              clearField('priority');
            }}
            {...errProps(`${uid}-priority`, fieldErrors.priority)}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </Field>
        {mode === 'create' && (
          <Field id={`${uid}-assignee`} label="Assignee (optional)" error={fieldErrors.assigneeId}>
            <select
              value={assigneeId}
              onChange={(e) => {
                setAssigneeId(e.target.value);
                clearField('assigneeId');
              }}
              {...errProps(`${uid}-assignee`, fieldErrors.assigneeId)}
            >
              <option value="">Unassigned</option>
              {agentOptions(agents)}
            </select>
          </Field>
        )}
        <Actions busy={busy} submitLabel={mode === 'edit' ? 'Save' : 'Create'} onCancel={onCancel} />
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------- ConfirmDelete */

export function ConfirmDelete({ task, onConfirm, onCancel }) {
  const uid = useId();
  const { busy, formError, run } = useSubmit([]);
  return (
    <Modal title="Delete task?" onCancel={onCancel} describedBy={`${uid}-desc`}>
      <FormError message={formError} />
      <p id={`${uid}-desc`}>
        Delete “{task?.title}”? Its activity history is kept, but the task is removed from the board.
      </p>
      <div className="dlg-actions">
        <button type="button" className="dlg-btn" data-autofocus onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="dlg-btn danger"
          disabled={busy}
          onClick={() => run(() => onConfirm())}
        >
          {busy ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------ ReviewerPrompt */

export function ReviewerPrompt({ agents = [], assigneeId, defaultReviewerId = 'rumi', onConfirm, onCancel }) {
  const uid = useId();
  const [reviewerId, setReviewerId] = useState(() => defaultReviewer(agents, assigneeId, [defaultReviewerId]));
  const [error, setError] = useState(null);

  const submit = (e) => {
    e.preventDefault();
    if (!reviewerId) {
      setError('Choose a reviewer');
      return;
    }
    onConfirm(reviewerId);
  };

  return (
    <Modal title="Choose a reviewer" onCancel={onCancel}>
      <form onSubmit={submit} noValidate>
        <Field id={`${uid}-reviewer`} label="Reviewer" error={error}>
          <select
            data-autofocus
            value={reviewerId}
            onChange={(e) => {
              setReviewerId(e.target.value);
              setError(null);
            }}
            {...errProps(`${uid}-reviewer`, error)}
          >
            {agentOptions(reviewerChoices(agents, assigneeId))}
          </select>
        </Field>
        <Actions busy={false} submitLabel="Move to In Review" onCancel={onCancel} />
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------ HandoffDialog */

export function HandoffDialog({ task, agents = [], targetAgentId = null, onSubmit, onCancel }) {
  const uid = useId();
  const [note, setNote] = useState('');
  const { busy, fieldErrors, formError, clearField, run, setLocalErrors } = useSubmit(['note']);
  const nameOf = (id) => agents.find((a) => a.id === id)?.name ?? id;
  const from = task?.assigneeId ? nameOf(task.assigneeId) : 'Unassigned';
  const to = targetAgentId ? nameOf(targetAgentId) : 'Unassigned';

  const submit = (e) => {
    e.preventDefault();
    const trimmed = note.trim();
    if (trimmed.length === 0) {
      setLocalErrors({ note: 'Handoff note is required' });
      return;
    }
    if (trimmed.length > LIMITS.note) {
      setLocalErrors({ note: `Handoff note must be at most ${LIMITS.note} characters` });
      return;
    }
    run(() => onSubmit(trimmed));
  };

  return (
    <Modal title="Hand off task" onCancel={onCancel}>
      <form onSubmit={submit} noValidate>
        <FormError message={formError} />
        <p>
          {from} → {to}
        </p>
        <Field
          id={`${uid}-note`}
          label="Handoff note"
          error={fieldErrors.note}
          counter={<Counter id={`${uid}-count`} value={note.trim()} max={LIMITS.note} />}
        >
          <textarea
            data-autofocus
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              clearField('note');
            }}
            {...errProps(`${uid}-note`, fieldErrors.note, `${uid}-count`)}
          />
        </Field>
        <Actions busy={busy} submitLabel="Hand off" onCancel={onCancel} />
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------ VerdictDialog */

const VERDICT_FIELDS = ['verdict', 'comment', 'reviewerId'];

export function VerdictDialog({ task, agents = [], initialVerdict, onSubmit, onCancel }) {
  const uid = useId();
  const [verdict, setVerdict] = useState(initialVerdict ?? 'Approved');
  const [comment, setComment] = useState('');
  const [reviewerId, setReviewerId] = useState(() =>
    defaultReviewer(agents, task?.assigneeId, [task?.reviewerId, 'rumi']),
  );
  const { busy, fieldErrors, formError, clearField, run, setLocalErrors } = useSubmit(VERDICT_FIELDS);

  const submit = (e) => {
    e.preventDefault();
    if (verdict === 'Rejected' && comment.trim().length === 0) {
      setLocalErrors({ comment: 'Comment is required when rejecting' });
      return;
    }
    if (comment.length > LIMITS.comment) {
      setLocalErrors({ comment: `Comment must be at most ${LIMITS.comment} characters` });
      return;
    }
    run(() => onSubmit({ verdict, comment, reviewerId }));
  };

  return (
    <Modal title={`Review: ${task?.title ?? 'task'}`} onCancel={onCancel}>
      <form onSubmit={submit} noValidate>
        <FormError message={formError} />
        <div className="dlg-field">
          <span className="dlg-label" id={`${uid}-verdict-label`}>
            Verdict
          </span>
          <fieldset className="dlg-radio-group" aria-labelledby={`${uid}-verdict-label`}>
            {['Approved', 'Rejected'].map((v, i) => (
              <label key={v}>
                <input
                  type="radio"
                  name={`${uid}-verdict`}
                  value={v}
                  data-autofocus={i === 0 ? true : undefined}
                  checked={verdict === v}
                  onChange={() => {
                    setVerdict(v);
                    clearField('comment');
                    clearField('verdict');
                  }}
                />{' '}
                {v === 'Approved' ? 'Approve' : 'Reject'}
              </label>
            ))}
          </fieldset>
          {fieldErrors.verdict && (
            <p className="dlg-error" role="alert">
              {fieldErrors.verdict}
            </p>
          )}
        </div>
        <Field id={`${uid}-reviewer`} label="Reviewer" error={fieldErrors.reviewerId}>
          <select
            value={reviewerId}
            onChange={(e) => {
              setReviewerId(e.target.value);
              clearField('reviewerId');
            }}
            {...errProps(`${uid}-reviewer`, fieldErrors.reviewerId)}
          >
            {agentOptions(reviewerChoices(agents, task?.assigneeId))}
          </select>
        </Field>
        <Field
          id={`${uid}-comment`}
          label={verdict === 'Rejected' ? 'Comment (required)' : 'Comment (optional)'}
          error={fieldErrors.comment}
          counter={<Counter id={`${uid}-count`} value={comment} max={LIMITS.comment} />}
        >
          <textarea
            value={comment}
            onChange={(e) => {
              setComment(e.target.value);
              clearField('comment');
            }}
            {...errProps(`${uid}-comment`, fieldErrors.comment, `${uid}-count`)}
          />
        </Field>
        <Actions busy={busy} submitLabel="Submit verdict" onCancel={onCancel} />
      </form>
    </Modal>
  );
}
