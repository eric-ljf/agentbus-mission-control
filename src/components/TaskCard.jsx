import { memo, useEffect, useRef, useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { useElapsedSeconds } from '../hooks/useAiRuns.js';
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

function MoveMenu({ task, onSelect, disabled = false }) {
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
        disabled={disabled}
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
 * Small popup menu of card actions (Edit, Handoff, Delete). Same behaviour as the Move menu:
 * outside click and Escape close it; Escape returns focus to the trigger.
 * items: [{ label, onSelect }]
 */
export function ActionMenu({ label, menuLabel, items, disabled = false }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const triggerRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return (
    <div
      className="move-menu"
      ref={wrapRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus();
        }
      }}
    >
      <button
        type="button"
        className="btn"
        ref={triggerRef}
        aria-haspopup="true"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
      </button>
      {open && (
        <ul className="move-menu-list" aria-label={menuLabel}>
          {items.map((item) => (
            <li key={item.label}>
              <button
                type="button"
                className="btn menu-item"
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
              >
                {item.label}
              </button>
            </li>
          ))}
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

const SHORT_TIME = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' };

/** Card time label (short English form, matching the English UI; full time on hover). */
function CreatedAt({ value }) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return <span>{String(value ?? '')}</span>;
  return (
    <time dateTime={d.toISOString()} title={d.toLocaleString()}>
      {d.toLocaleString('en-US', SHORT_TIME)}
    </time>
  );
}

/** Run AI control. `aiRun` comes from useAiRuns: running (with startedAt), failed, or absent. */
function AiRunControl({ task, aiRun, onRunAi, onCancelAi, onDismissAi }) {
  const running = aiRun?.status === 'running';
  const seconds = useElapsedSeconds(running ? aiRun.startedAt : null);
  return (
    <div className="ai-run-control">
      {running ? (
        <>
          <span className="ai-running" role="status">{`AI running… ${seconds}s`}</span>
          {onCancelAi && (
            <button type="button" className="btn" onClick={() => onCancelAi(task.id)}>
              Cancel
            </button>
          )}
        </>
      ) : (
        <button
          type="button"
          className="btn"
          title="Runs the local OpenCode plan agent in read-only mode"
          onClick={() => onRunAi(task.id)}
        >
          Run AI
        </button>
      )}
      {aiRun?.status === 'failed' && (
        <span className="error-text" role="alert">
          {aiRun.error}
          {onDismissAi && (
            <button type="button" className="btn" onClick={() => onDismissAi(task.id)}>
              Dismiss
            </button>
          )}
        </span>
      )}
    </div>
  );
}

function TaskCard({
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
  aiRun,
  onCancelAi,
  onDismissAi,
}) {
  // While the model works on this task, actions that would change it are locked: the run would
  // otherwise end in an ai_task_changed conflict after a full model call.
  const aiRunning = aiRun?.status === 'running';
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: task.id,
    data: { status: task.status },
    disabled: aiRunning,
  });
  const verdicts = task.latestVerdict ? [{ ...task.latestVerdict, taskId: task.id }] : [];
  const vm = cardViewModel(task, agents, verdicts);
  const desc = truncateDescription(vm.description);
  const dep = dependencyLineModel(task, dependencyInfo);
  const style = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
    : undefined;
  const lv = vm.latestVerdict;
  const canRunAi =
    Boolean(onRunAi) && (aiRunning || (task.status === 'In Progress' && Boolean(task.assigneeId)));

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
        <CreatedAt value={vm.createdAt} />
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

      {(canRunAi || aiRun?.status === 'failed') && onRunAi && (
        <AiRunControl
          task={task}
          aiRun={aiRun}
          onRunAi={onRunAi}
          onCancelAi={onCancelAi}
          onDismissAi={onDismissAi}
        />
      )}

      <div className="task-actions">
        <MoveMenu task={task} onSelect={onMoveRequest} disabled={aiRunning} />
        <ActionMenu
          label="More"
          menuLabel={`More actions for ${task.title}`}
          disabled={aiRunning}
          items={[
            { label: 'Edit', onSelect: () => onEdit(task) },
            { label: 'Handoff', onSelect: () => onHandoff(task) },
            { label: 'Delete', onSelect: () => onDelete(task) },
          ]}
        />
      </div>
    </article>
  );
}

export default memo(TaskCard);
