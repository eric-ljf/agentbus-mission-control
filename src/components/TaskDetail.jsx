import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { api } from '../api/client.js';
import {
  attentionControlsVisible,
  displayAuthor,
  reviewControlsVisible,
  verdictsNewestFirst,
} from '../lib/selectors.js';
import CoordinationTimeline from './CoordinationTimeline.jsx';
import DependencyPanel from './DependencyPanel.jsx';
import PhaseSelect from './PhaseSelect.jsx';
import RecoveryForm, { NEXT_ACTIONS } from './RecoveryForm.jsx';
import WorktreePanel from './WorktreePanel.jsx';
import '../styles/board.css';
import '../styles/detail.css';

const NOTE_LIMIT = 1000;

const fmt = (ms) => new Date(ms).toLocaleString();

/**
 * Collapsible detail section. The summary carries the title (and a count); a panel's own first
 * heading is hidden by CSS so the title is not shown twice, and still names the panel for
 * assistive technology through aria-labelledby.
 */
function DetailSection({ title, count, defaultOpen = false, children }) {
  return (
    <details className="detail-section" open={defaultOpen}>
      <summary>
        <span className="detail-section-title">{title}</span>
        {count !== undefined && <span className="detail-section-count">{count}</span>}
      </summary>
      <div className="detail-section-body">{children}</div>
    </details>
  );
}

function Value({ value, empty }) {
  const has = value !== null && value !== undefined && String(value).trim() !== '';
  return has ? <>{value}</> : <span className="empty">{empty}</span>;
}

/**
 * Handoff_Context of one Handoff. `context` is null for a Handoff stored before this enhancement.
 * Shape from the API: { unmetPrerequisites: [{taskId, title, status}], latestRecovery | null }.
 */
function HandoffContext({ context }) {
  if (context === null || context === undefined) {
    return <div className="meta">Context not recorded</div>;
  }
  const unmet = context.unmetPrerequisites ?? [];
  const recovery = context.latestRecovery ?? null;
  if (unmet.length === 0 && !recovery) {
    return <div className="meta">No dependency or recovery context</div>;
  }
  const actionLabel = (value) => NEXT_ACTIONS.find((a) => a.value === value)?.label ?? value;
  return (
    <div className="handoff-context">
      {unmet.length > 0 && (
        <div>Unmet prerequisites: {unmet.map((p) => p.title ?? p.taskId).join(', ')}</div>
      )}
      {recovery && (
        <div>
          Recovery: {actionLabel(recovery.nextAction)}. Safe next action: {recovery.safeNextAction}
        </div>
      )}
    </div>
  );
}

/**
 * Task detail with the coordination panels. Every prop after `refreshKey` is optional. A panel
 * is hidden when its callback is absent, so the view works with the original props alone.
 *
 * Optional props:
 * - tasks: Task list for the add-dependency form (id, title, status).
 * - gitStatus: Git_Status from the API, or null.
 * - onAddDependency(dependsOnTaskId), onRemoveDependency(dependsOnTaskId): Promises.
 * - onRecordRecovery(input): Promise.
 * - onSetPhase(phase): Promise.
 * - onSaveWorktree({ path, branch }), onClearWorktree(): Promises.
 * - loadTimeline(taskId): Promise resolving to { taskExists, items }.
 *
 * Callbacks that change data reject with an ApiError. The panel shows its message inline.
 */
export default function TaskDetail({
  taskId,
  agents = [],
  activityVersion,
  onClose,
  onApprove,
  onReject,
  onClearAttention,
  refreshKey,
  tasks,
  gitStatus = null,
  onAddDependency,
  onRemoveDependency,
  onRecordRecovery,
  onSetPhase,
  onSaveWorktree,
  onClearWorktree,
  loadTimeline,
}) {
  const uid = useId();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState(null);
  const [posting, setPosting] = useState(false);
  const [attentionError, setAttentionError] = useState(null);
  // Bumped after each successful panel action so the timeline reloads without a live signal.
  const [panelVersion, setPanelVersion] = useState(0);
  const reqRef = useRef(0);

  const load = useCallback(async () => {
    const req = ++reqRef.current;
    try {
      const res = await api.getTask(taskId);
      if (req !== reqRef.current) return;
      setData(res);
      setLoadError(null);
    } catch (err) {
      if (req !== reqRef.current) return;
      setLoadError(err?.message || 'Could not load task');
    }
  }, [taskId]);

  // Reset when switching tasks so stale data is not shown under a new id.
  useEffect(() => {
    setData(null);
    setLoadError(null);
    setNote('');
    setNoteError(null);
    setAttentionError(null);
  }, [taskId]);

  useEffect(() => {
    load();
    return () => {
      reqRef.current += 1;
    };
  }, [load, activityVersion, refreshKey]);

  const submitNote = async (e) => {
    e.preventDefault();
    const trimmed = note.trim();
    if (trimmed.length === 0) {
      setNoteError('Note is required');
      return;
    }
    if (trimmed.length > NOTE_LIMIT) {
      setNoteError(`Note must be at most ${NOTE_LIMIT} characters`);
      return;
    }
    setPosting(true);
    setNoteError(null);
    try {
      await api.addNote(taskId, trimmed);
      setNote('');
      load();
    } catch (err) {
      // Text is retained so the user can retry.
      setNoteError(err?.message || 'Could not add note');
    } finally {
      setPosting(false);
    }
  };

  const clearAttention = async () => {
    setAttentionError(null);
    try {
      await onClearAttention(taskId);
      load();
    } catch (err) {
      setAttentionError(err?.message || 'Could not clear attention');
    }
  };

  // Wraps a panel callback: on success, reload the Task and the timeline. Failures propagate to the
  // panel, which shows the message and keeps its entered values.
  const panelChange = (fn) =>
    typeof fn === 'function'
      ? async (...args) => {
          const result = await fn(...args);
          setPanelVersion((v) => v + 1);
          load();
          return result;
        }
      : undefined;

  const task = data?.task;
  const titleId = `${uid}-title`;

  const header = (
    <div className="detail-head">
      <h2 id={titleId}>{task ? task.title : 'Task details'}</h2>
      <button type="button" className="btn" onClick={onClose}>
        Close
      </button>
    </div>
  );

  if (!data) {
    return (
      <aside className="detail" aria-labelledby={titleId} aria-busy={!loadError}>
        {header}
        {loadError ? (
          <div role="alert">
            <p className="detail-error">{loadError}</p>
            <button type="button" className="btn" onClick={load}>
              Retry
            </button>
          </div>
        ) : (
          <p role="status">Loading…</p>
        )}
      </aside>
    );
  }

  const noteForm = (
    <NoteForm
      uid={uid}
      note={note}
      setNote={setNote}
      noteError={noteError}
      setNoteError={setNoteError}
      posting={posting}
      submitNote={submitNote}
    />
  );
  const handoffs = [...(data.handoffs ?? [])].sort((a, b) => a.at - b.at || (a.seq ?? 0) - (b.seq ?? 0));
  const verdicts = verdictsNewestFirst(data.verdicts ?? []);
  const history = data.history ?? [];
  const nameOf = (id) => (id ? (agents.find((a) => a.id === id)?.name ?? id) : 'Unassigned');
  const assignee = task.assigneeId ? nameOf(task.assigneeId) : '';

  return (
    <aside className="detail" aria-labelledby={titleId}>
      {header}
      {loadError && (
        <p className="detail-error" role="alert">
          {loadError}
        </p>
      )}

      <dl className="detail-fields">
        <dt>Description</dt>
        <dd>
          <Value value={task.description} empty="No description" />
        </dd>
        <dt>Assignee</dt>
        <dd>
          <Value value={assignee} empty="Unassigned" />
        </dd>
        <dt>Status</dt>
        <dd>{task.status}</dd>
        <dt>Priority</dt>
        <dd>
          <Value value={task.priority} empty="No priority" />
        </dd>
        <dt>Created</dt>
        <dd>
          <Value value={task.createdAt ? fmt(task.createdAt) : ''} empty="Unknown" />
        </dd>
      </dl>

      {(attentionControlsVisible(task) || reviewControlsVisible(task)) && (
        <div className="detail-actions">
          {attentionControlsVisible(task) && (
            <span className="attention">
              <span className="badge attention-badge">Needs_Attention</span>
              <button type="button" className="btn" onClick={clearAttention}>
                Clear
              </button>
            </span>
          )}
          {reviewControlsVisible(task) && (
            <>
              <button type="button" className="btn" onClick={() => onApprove(task)}>
                Approve
              </button>
              <button type="button" className="btn" onClick={() => onReject(task)}>
                Reject
              </button>
            </>
          )}
        </div>
      )}
      {attentionError && (
        <p className="detail-error" role="alert">
          {attentionError}
        </p>
      )}

      {noteForm}

      {typeof onSetPhase === 'function' && (
        <DetailSection title="Phase" count={task.phase} defaultOpen>
          <PhaseSelect task={task} onChange={panelChange(onSetPhase)} />
        </DetailSection>
      )}

      <DetailSection title="Dependencies" count={(data.prerequisites ?? []).length + (data.dependents ?? []).length} defaultOpen>
        <DependencyPanel
          task={task}
          prerequisites={data.prerequisites ?? []}
          dependents={data.dependents ?? []}
          tasks={tasks}
          onAddDependency={panelChange(onAddDependency)}
          onRemoveDependency={panelChange(onRemoveDependency)}
        />
      </DetailSection>

      {typeof onRecordRecovery === 'function' && (
        <DetailSection
          title="Recovery"
          count={(data.recoveries ?? []).length}
          defaultOpen={task.status === 'Blocked' || task.phase === 'Recovering'}
        >
          <RecoveryForm
            task={task}
            records={data.recoveries ?? []}
            onSubmit={panelChange(onRecordRecovery)}
          />
        </DetailSection>
      )}

      <DetailSection title="Verdicts" count={verdicts.length} defaultOpen={verdicts.length > 0}>
        <section aria-label="Verdicts">
          {verdicts.length === 0 ? (
            <p className="empty">No verdicts yet</p>
          ) : (
            <ul className="detail-list">
              {verdicts.map((v) => (
                <li key={v.id}>
                  <div className={`verdict verdict-${v.verdict}`}>
                    {v.verdict} by {nameOf(v.reviewerId)}
                  </div>
                  {v.comment && <div>{v.comment}</div>}
                  <div className="meta">{fmt(v.at)}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </DetailSection>

      <DetailSection title="Handoffs" count={handoffs.length} defaultOpen={handoffs.length > 0}>
      <section aria-label="Handoffs">
        {handoffs.length === 0 ? (
          <p className="empty">No handoffs yet</p>
        ) : (
          <ul className="detail-list">
            {handoffs.map((h) => (
              <li key={h.id}>
                <div>
                  {nameOf(h.fromAgentId)} → {nameOf(h.toAgentId)}
                </div>
                <div>{h.note}</div>
                <HandoffContext context={h.context} />
                <div className="meta">{fmt(h.at)}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
      </DetailSection>

      {typeof onSaveWorktree === 'function' && typeof onClearWorktree === 'function' && (
        <DetailSection title="Worktree" count={task.worktree ? task.worktree.branch : 'none'}>
          <WorktreePanel
            task={task}
            gitStatus={gitStatus}
            onSave={panelChange(onSaveWorktree)}
            onClear={panelChange(onClearWorktree)}
          />
        </DetailSection>
      )}

      <DetailSection title="History" count={history.length}>
      <section aria-label="History">
        {history.length === 0 ? (
          <p className="empty">No history yet</p>
        ) : (
          <ul className="detail-list">
            {history.map((h) => (
              <li key={h.id}>
                <div>{h.summary}</div>
                <div className="meta">
                  {h.authorName ?? displayAuthor(agents, h.agentId)} · {fmt(h.at)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      </DetailSection>

      {typeof loadTimeline === 'function' && (
        <DetailSection title="Coordination timeline">
          <CoordinationTimeline
            taskId={taskId}
            agents={agents}
            loadTimeline={loadTimeline}
            refreshKey={`${refreshKey ?? ''}|${activityVersion ?? ''}|${panelVersion}`}
          />
        </DetailSection>
      )}
    </aside>
  );
}

function NoteForm({ uid, note, setNote, noteError, setNoteError, posting, submitNote }) {
  return (
      <form className="detail-note-form" onSubmit={submitNote} noValidate>
        <label htmlFor={`${uid}-note`}>Add progress note</label>
        <textarea
          id={`${uid}-note`}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            setNoteError(null);
          }}
          aria-invalid={noteError ? 'true' : undefined}
          aria-describedby={noteError ? `${uid}-note-error` : undefined}
        />
        {noteError && (
          <p className="detail-error" id={`${uid}-note-error`} role="alert">
            {noteError}
          </p>
        )}
        <div className="row">
          <span className="muted">
            {note.trim().length}/{NOTE_LIMIT}
          </span>
          <button type="submit" className="btn" disabled={posting}>
            {posting ? 'Adding…' : 'Add note'}
          </button>
        </div>
      </form>
  );
}
