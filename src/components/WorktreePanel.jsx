import { useEffect, useId, useState } from 'react';
import { worktreeLabel } from '../lib/selectors.js';
import '../styles/coordination.css';

const PATH_MAX = 260;
const BRANCH_MAX = 120;
const BRANCH_PATTERN = /^[A-Za-z0-9._/-]+$/;
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

const REASON_TEXT = {
  no_git_directory: 'no Git repository was found at or above the project folder',
  invalid_gitdir: 'the .git pointer file is invalid',
  unreadable: 'the Git HEAD could not be read',
};

/** Client-side checks that mirror the API rules. Returns { field: message } for each invalid field. */
export function validateWorktree({ path, branch }) {
  const errors = {};
  const p = path.trim();
  if (p.length === 0) errors.path = 'Worktree path is required';
  else if (p.length > PATH_MAX) errors.path = `Worktree path must be at most ${PATH_MAX} characters`;
  else if (CONTROL_CHARACTER.test(p)) {
    errors.path = 'Worktree path must not contain control characters';
  }

  const b = branch.trim();
  if (b.length === 0) errors.branch = 'Branch is required';
  else if (b.length > BRANCH_MAX) errors.branch = `Branch must be at most ${BRANCH_MAX} characters`;
  else if (!BRANCH_PATTERN.test(b) || b.includes('..') || b.startsWith('-')) {
    errors.branch =
      'Branch may contain only letters, digits, ".", "_", "/" and "-", must not contain "..", and must not start with "-"';
  }
  return errors;
}

/** Worktree state for display: the task's own worktreeStatus, or one derived from its metadata and Git status. */
export function worktreeStateFor(task, gitStatus) {
  // The API sends worktreeStatus as { status, pathExists }. Use its status string.
  const own = task?.worktreeStatus;
  if (own) return typeof own === 'string' ? own : own.status;
  if (!task?.worktree) return 'not_configured';
  if (gitStatus?.state === 'unavailable') return 'unavailable';
  return 'recorded';
}

/**
 * Worktree_Metadata of a Task: state label, the recorded path and branch, a form to record them,
 * and a clear control. Git being unavailable is shown with its reason, and the form stays usable.
 * `onSave` receives trimmed { path, branch }. Both callbacks return Promises.
 */
export default function WorktreePanel({ task, gitStatus, onSave, onClear }) {
  const uid = useId();
  const worktree = task?.worktree ?? null;
  const [path, setPath] = useState(worktree?.path ?? '');
  const [branch, setBranch] = useState(worktree?.branch ?? '');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);

  // Show the saved values when the Task's recorded worktree changes. Typed text is kept otherwise.
  useEffect(() => {
    setPath(worktree?.path ?? '');
    setBranch(worktree?.branch ?? '');
    setFieldErrors({});
    setFormError(null);
  }, [task?.id, worktree?.path, worktree?.branch]);

  const state = worktreeStateFor(task, gitStatus);
  const gitUnavailable = state === 'unavailable';
  const reason = gitStatus?.reason ? REASON_TEXT[gitStatus.reason] ?? 'Git status could not be read' : null;
  const headingId = `${uid}-title`;
  const pathId = `${uid}-path`;
  const branchId = `${uid}-branch`;

  const clearFieldError = (name) => {
    setFieldErrors((prev) => {
      if (!(name in prev)) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  };

  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    setFormError(null);
    const errors = validateWorktree({ path, branch });
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});
    setBusy(true);
    try {
      await onSave({ path: path.trim(), branch: branch.trim() });
    } catch (err) {
      const message = err?.message || 'Could not save the worktree';
      if (err?.field === 'path' || err?.field === 'branch') setFieldErrors({ [err.field]: message });
      else setFormError(message);
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    if (busy) return;
    setFormError(null);
    setBusy(true);
    try {
      await onClear();
    } catch (err) {
      setFormError(err?.message || 'Could not clear the worktree');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="coord-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Worktree</h3>
      <p>
        State:{' '}
        <span className={`badge coord-state coord-state-${state}`}>{worktreeLabel(state)}</span>
      </p>
      {gitUnavailable && (
        <p className="coord-notice" role="status">
          Git unavailable{reason ? `: ${reason}` : ''}. Worktree details can still be recorded here.
        </p>
      )}
      {worktree ? (
        <dl className="coord-fields">
          <dt>Path</dt>
          <dd>{worktree.path}</dd>
          <dt>Branch</dt>
          <dd>{worktree.branch}</dd>
        </dl>
      ) : (
        <p className="coord-muted">No worktree is recorded for this Task.</p>
      )}
      <form className="coord-form" onSubmit={save} noValidate>
        {formError && (
          <p className="coord-error" role="alert">
            {formError}
          </p>
        )}
        <div className="coord-field">
          <label className="coord-label" htmlFor={pathId}>
            Worktree path
          </label>
          <input
            id={pathId}
            type="text"
            className="coord-input"
            value={path}
            onChange={(e) => {
              setPath(e.target.value);
              clearFieldError('path');
            }}
            aria-invalid={fieldErrors.path ? 'true' : undefined}
            aria-describedby={fieldErrors.path ? `${pathId}-error` : undefined}
          />
          {fieldErrors.path && (
            <p className="coord-field-error" id={`${pathId}-error`} role="alert">
              {fieldErrors.path}
            </p>
          )}
        </div>
        <div className="coord-field">
          <label className="coord-label" htmlFor={branchId}>
            Branch
          </label>
          <input
            id={branchId}
            type="text"
            className="coord-input"
            value={branch}
            onChange={(e) => {
              setBranch(e.target.value);
              clearFieldError('branch');
            }}
            aria-invalid={fieldErrors.branch ? 'true' : undefined}
            aria-describedby={fieldErrors.branch ? `${branchId}-error` : undefined}
          />
          {fieldErrors.branch && (
            <p className="coord-field-error" id={`${branchId}-error`} role="alert">
              {fieldErrors.branch}
            </p>
          )}
        </div>
        <div className="coord-actions">
          {worktree && (
            <button type="button" className="coord-btn danger" onClick={clear} disabled={busy}>
              Clear worktree
            </button>
          )}
          <button type="submit" className="coord-btn primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save worktree'}
          </button>
        </div>
      </form>
    </section>
  );
}
