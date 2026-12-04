import { useCallback, useEffect, useRef, useState } from 'react';
import { DndContext, useDroppable } from '@dnd-kit/core';
import { columnsFor } from '../lib/selectors.js';
import { TASK_STATUSES } from '../../server/domain/validate.js';
import TaskCard from './TaskCard.jsx';
import '../styles/board.css';

function Column({ status, count, children }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section
      ref={setNodeRef}
      className={`board-column${isOver ? ' over' : ''}`}
      aria-labelledby={`col-${status.replace(/\s/g, '-')}`}
    >
      <h3 id={`col-${status.replace(/\s/g, '-')}`} className="column-header">
        <span>{status}</span>
        <span className="column-count" aria-label={`${count} tasks`}>
          {count}
        </span>
      </h3>
      <div className="column-body">{children}</div>
    </section>
  );
}

/** Dependency info for one task id from a Map or a plain object keyed by id. */
function dependencyFor(index, id) {
  if (!index) return undefined;
  if (index instanceof Map) return index.get(id);
  return Object.prototype.hasOwnProperty.call(index, id) ? index[id] : undefined;
}

function moveErrorMessage(err) {
  const msg = err?.message || 'Unknown error';
  if (err?.reason === 'illegal_transition') return `Transition not allowed: ${msg}`;
  return `Move failed: ${msg}`;
}

export default function TaskBoard({
  tasks = [],
  agents = [],
  dependencyIndex,
  loadError = null,
  onMove,
  onOpen,
  onEdit,
  onDelete,
  onHandoff,
  onApprove,
  onReject,
  onClearAttention,
  onRunAi,
  aiRuns,
  onCancelAi,
  onDismissAi,
  onRetry,
  requestReviewer,
  requestVerdict,
}) {
  // taskId -> optimistic target status, rolled back on failure.
  const [optimistic, setOptimistic] = useState({});
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  // A moved card re-mounts in its new column and focus falls to <body>. Remember the card so
  // keyboard users land back on it instead of the top of the page.
  const focusAfterMove = useRef(null);

  const showError = useCallback((message) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  }, []);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // Drop optimistic entries once the server data agrees (or the task is gone).
  useEffect(() => {
    setOptimistic((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [id, status] of Object.entries(prev)) {
        const t = tasks.find((x) => x.id === id);
        if (!t || t.status === status) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [tasks]);

  useEffect(() => {
    const id = focusAfterMove.current;
    if (!id) return;
    const active = document.activeElement;
    if (active && active !== document.body) {
      focusAfterMove.current = null; // the user already moved focus elsewhere
      return;
    }
    const title = document.querySelector(`[data-testid="task-card-${id}"] .task-title`);
    if (title) {
      focusAfterMove.current = null;
      title.focus();
    }
  });

  const clearOptimistic = (id) =>
    setOptimistic((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });

  const requestMove = useCallback(
    async (task, to) => {
      const from = task.status;
      if (to === from) return; // 4.4: no change, no request
      if (from === 'In Review' && to === 'Done') {
        requestVerdict(task); // 4.7: card stays in In Review
        return;
      }
      let reviewerId;
      if (to === 'In Review') {
        reviewerId = await requestReviewer(task);
        if (reviewerId === null || reviewerId === undefined) return; // 4.6: cancel
      }
      setOptimistic((prev) => ({ ...prev, [task.id]: to }));
      focusAfterMove.current = task.id;
      try {
        await onMove(task.id, to, reviewerId);
        // Safety net in case no live update arrives.
        setTimeout(() => clearOptimistic(task.id), 2000);
      } catch (err) {
        focusAfterMove.current = null;
        clearOptimistic(task.id); // rollback immediately (< 500 ms)
        showError(moveErrorMessage(err));
      }
    },
    [onMove, requestReviewer, requestVerdict, showError],
  );

  const handleDragEnd = (event) => {
    const { active, over } = event;
    if (!over || !TASK_STATUSES.includes(over.id)) return;
    const task = tasks.find((t) => t.id === active.id);
    if (task) requestMove(task, over.id);
  };

  // Stable identity so memoised cards skip re-rendering when nothing about them changed.
  const handleClear = useCallback(
    async (task) => {
      try {
        await onClearAttention(task.id);
      } catch (err) {
        showError(`Clear failed: ${err?.message || 'Unknown error'}`);
      }
    },
    [onClearAttention, showError],
  );

  const displayed = tasks.map((t) =>
    optimistic[t.id] ? { ...t, status: optimistic[t.id] } : t,
  );
  const columns = columnsFor(loadError ? [] : displayed);

  return (
    <div className="task-board">
      {toast && (
        <div role="alert" className="toast error-text">
          {toast}
          <button type="button" className="btn" onClick={() => setToast(null)}>
            Dismiss
          </button>
        </div>
      )}
      {loadError && (
        <div role="alert" className="board-error error-text">
          <span>Loading tasks failed. {loadError.message ?? ''}</span>
          {onRetry && (
            <button type="button" className="btn" onClick={onRetry}>
              Retry
            </button>
          )}
        </div>
      )}
      <DndContext onDragEnd={handleDragEnd}>
        <div className="board-columns">
          {columns.map((col) => (
            <Column key={col.status} status={col.status} count={col.count}>
              {col.tasks.map((task) => (
                <TaskCard
                  key={task.id}
                  task={task}
                  agents={agents}
                  dependencyInfo={dependencyFor(dependencyIndex, task.id)}
                  onMoveRequest={requestMove}
                  onOpen={onOpen}
                  onEdit={onEdit}
                  onDelete={onDelete}
                  onHandoff={onHandoff}
                  onApprove={onApprove}
                  onReject={onReject}
                  onClearAttention={handleClear}
                  onRunAi={onRunAi}
                  aiRun={aiRuns?.[task.id]}
                  onCancelAi={onCancelAi}
                  onDismissAi={onDismissAi}
                />
              ))}
            </Column>
          ))}
        </div>
      </DndContext>
    </div>
  );
}
