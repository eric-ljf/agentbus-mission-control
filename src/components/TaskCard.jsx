import { useEffect, useRef, useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { cardViewModel } from '../lib/selectors.js';
import { TASK_STATUSES } from '../../server/domain/validate.js';
import '../styles/board.css';

export const DESCRIPTION_LIMIT = 140;

/** Truncate a description for display only; the stored value is untouched. */
export function truncateDescription(text, limit = DESCRIPTION_LIMIT) {
  const s = text ?? '';
  if (s.length <= limit) return { text: s, truncated: false };
  return { text: s.slice(0, limit).trimEnd(), truncated: true };
}

function MoveMenu({ task, onSelect }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  return (
    <div
      className="move-menu"
      ref={wrapRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false);
      }}
    >
      <button
        type="button"
        className="btn"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        Move to
      </button>
      {open && (
        <ul className="move-menu-list" aria-label={`Move ${task.title} to`}>
          {TASK_STATUSES.map((s) => {
            const current = s === task.status;
            return (
              <li key={s}>
                <button
                  type="button"
                  className="btn menu-item"
                  aria-current={current ? 'true' : undefined}
                  onClick={() => {
                    setOpen(false);
                    onSelect(task, s);
                  }}
                >
                  <span aria-hidden="true">{current ? '✓ ' : ''}</span>
                  {s}
                  {current && <span className="visually-hidden"> (current)</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * Dependency line data for a card. `dependencyInfo` is optional; without prerequisites
 * no line is shown. A prerequisite is unfinished unless its status is Done.
 */
export function dependencyLineModel(task, dependencyInfo) {
  const prerequisites = dependencyInfo?.prerequisites ?? [];
  if (prerequisites.length === 0) return null;
  const unfinished = prerequisites.filter((p) => p.status !== 'Done');
  return {
    total: prerequisites.length,
    unfinished,
    ready: task.status === 'Queued' && unfinished.length === 0,
  };
}

export default function TaskCard({
  task,
  agents,
  dependencyInfo,
  onMoveRequest,
  onOpen,
  onEdit,
  onDelete,
  onHandoff,
  onApprove,
  onReject,
  onClearAttention,
  onRunAi,
}) {
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState(null);
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: task.id,
    data: { status: task.status },
  });
  const verdicts = task.latestVerdict ? [{ ...task.latestVerdict, taskId: task.id }] : [];
  const vm = cardViewModel(task, agents, verdicts);
  const desc = truncateDescription(vm.description);
  const dep = dependencyLineModel(task, dependencyInfo);
  const style = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
    : undefined;
  const lv = vm.latestVerdict;
  const canRunAi = task.status === 'In Progress' && Boolean(task.assigneeId) && Boolean(onRunAi);

  const runAi = async () => {
    setAiBusy(true);
    setAiError(null);
    try {
      await onRunAi(task.id);
    } catch (err) {
      setAiError(err?.message || 'Real AI execution failed');
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <article
      ref={setNodeRef}
      style={style}
      className={`task-card${isDragging ? ' dragging' : ''}`}
      data-testid={`task-card-${task.id}`}
    >
      <div className="task-card-head">
        <button
          type="button"
          className="drag-handle"
          aria-label={`Drag ${vm.title}`}
          {...listeners}
          {...attributes}
        >
          ⠿
        </button>
        <button type="button" className="task-title" onClick={() => onOpen(task.id)}>
          {vm.title}
        </button>
      </div>

      {desc.text && (
        <p className="task-desc">
          {desc.text}
          {desc.truncated && (
            <span className="truncated" title="Description truncated">
              {'… '}
              <span className="muted">(truncated)</span>
            </span>
          )}
        </p>
      )}

      {dep && (
        <p className="dependency-line" data-testid={`dependency-line-${task.id}`}>
          {dep.unfinished.length > 0 ? (
            <>
              <span className="dep-label dep-waits">Waits on {dep.unfinished.length}</span>
              <span>{': '}</span>
              <span className="dep-titles">
                {dep.unfinished.map((p, i) => (
                  <span key={p.taskId}>
                    {i > 0 && ', '}
                    {p.title}
                    {p.status && <span className="muted"> ({p.status})</span>}
                  </span>
                ))}
              </span>
            </>
          ) : dep.ready ? (
            <>
              <span className="dep-label dep-ready">Ready</span>
              <span className="muted">{` (${dep.total} prerequisite${dep.total === 1 ? '' : 's'} done)`}</span>
            </>
          ) : (
            <span className="muted">{`${dep.total} prerequisite${dep.total === 1 ? '' : 's'} done`}</span>
          )}
        </p>
      )}

      <div className="task-meta">
        <span className="assignee">{vm.assigneeName}</span>
        <span className={`badge priority-${vm.priority}`}>{vm.priority}</span>
      </div>
      <div className="task-meta muted">
        <time dateTime={new Date(vm.createdAt).toISOString()}>
          {new Date(vm.createdAt).toLocaleString()}
        </time>
      </div>

      {lv && (
        <p className={`verdict verdict-${lv.verdict}`}>
          Latest verdict: {lv.verdict}
          {lv.comment ? ` - ${lv.comment}` : ''}
        </p>
      )}

      {vm.showAttention && (
        <div className="attention">
          <span className="badge attention-badge">Needs_Attention</span>
          <button type="button" className="btn" onClick={() => onClearAttention(task)}>
            Clear
          </button>
        </div>
      )}

      {vm.showReviewControls && (
        <div className="review-controls">
          <button type="button" className="btn" onClick={() => onApprove(task)}>
            Approve
          </button>
          <button type="button" className="btn" onClick={() => onReject(task)}>
            Reject
          </button>
        </div>
      )}

      {canRunAi && (
        <div className="ai-run-control">
          <button
            type="button"
            className="btn"
            disabled={aiBusy}
            title="Runs the local OpenCode plan agent in read-only mode"
            onClick={runAi}
          >
            {aiBusy ? 'AI running...' : 'Run AI'}
          </button>
          {aiError && (
            <span className="error-text" role="alert">
              {aiError}
            </span>
          )}
        </div>
      )}

      <div className="task-actions">
        <MoveMenu task={task} onSelect={onMoveRequest} />
        <button type="button" className="btn" onClick={() => onEdit(task)}>
          Edit
        </button>
        <button type="button" className="btn" onClick={() => onHandoff(task)}>
          Handoff
        </button>
        <button type="button" className="btn" onClick={() => onDelete(task)}>
          Delete
        </button>
      </div>
    </article>
  );
}
