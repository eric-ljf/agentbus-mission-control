import { useId, useMemo } from 'react';
import { planViewModel } from '../lib/selectors.js';
import '../styles/board.css';
import '../styles/plan.css';

/** Cycle entries as readable names, in path order. Accepts Task ids or objects with a title. */
export function cycleNames(cycle) {
  return (cycle ?? []).map((entry) => {
    if (typeof entry === 'string') return entry;
    return entry?.title ?? entry?.id ?? String(entry);
  });
}

function TaskRow({ row, onOpenTask }) {
  return (
    <li className="plan-task">
      <button type="button" className="plan-task-title" onClick={() => onOpenTask?.(row.id)}>
        {row.title}
      </button>
      <div className="plan-task-meta">
        <span>{`Status: ${row.status}`}</span>
        <span>{`Assignee: ${row.assigneeName}`}</span>
        {row.phase && <span>{`Phase: ${row.phase}`}</span>}
      </div>
      <p className="plan-task-reason">{row.reasonText}</p>
    </li>
  );
}

/** A labelled list of Tasks. Renders nothing when there are no Tasks. */
function TaskGroup({ label, rows, onOpenTask, ready = false }) {
  const headingId = useId();
  if (rows.length === 0) return null;
  return (
    <section
      className={`plan-group${ready ? ' plan-group-ready' : ''}`}
      aria-labelledby={headingId}
    >
      <h4 id={headingId}>{`${label} (${rows.length})`}</h4>
      <ul className="plan-list">
        {rows.map((row) => (
          <TaskRow key={row.id} row={row} onOpenTask={onOpenTask} />
        ))}
      </ul>
    </section>
  );
}

function WaveSection({ wave, onOpenTask }) {
  const titleId = useId();
  const handoffId = useId();
  const checkpointId = useId();
  const { checkpoint } = wave;

  return (
    <section className="plan-wave" aria-labelledby={titleId}>
      <h3 id={titleId} className="plan-wave-title">
        {wave.title}
      </h3>
      <div className="plan-wave-body">
        <div className="plan-wave-tasks">
          <TaskGroup
            label="Ready to run in parallel"
            rows={wave.readyGroup}
            onOpenTask={onOpenTask}
            ready
          />
          <TaskGroup label="Waiting" rows={wave.waiting} onOpenTask={onOpenTask} />
          <TaskGroup label="Active" rows={wave.active} onOpenTask={onOpenTask} />
          <TaskGroup label="Blocked" rows={wave.blocked} onOpenTask={onOpenTask} />
        </div>

        <div className="plan-wave-gates">
          <section className="plan-gate" aria-labelledby={handoffId}>
            <h4 id={handoffId}>Wave handoff</h4>
            {wave.handoff.length === 0 ? (
              <p className="plan-muted">No prerequisites in this wave.</p>
            ) : (
              <ul className="plan-list">
                {wave.handoff.map((entry) => (
                  <li key={entry.taskId} className="plan-task">
                    <span className="plan-handoff-title">{entry.title}</span>
                    <span className="plan-handoff-note">{entry.noteText}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="plan-gate" aria-labelledby={checkpointId}>
            <h4 id={checkpointId}>Wave checkpoint</h4>
            <p className={`badge plan-checkpoint plan-checkpoint-${checkpoint.status}`}>
              {checkpoint.label}
            </p>
            <p className="plan-muted">Requires:</p>
            <ul className="plan-requires">
              {checkpoint.requires.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </section>
  );
}

/**
 * Plan_View: waves of the Execution_Plan in index order. Each wave lists its ready group, waiting,
 * active and blocked Tasks, its Wave_Handoff and its Wave_Checkpoint. A dependency cycle replaces the
 * waves with an alert that names the cycle.
 */
export default function PlanView({
  plan,
  planError,
  planLoaded,
  cycle,
  connectionLost,
  onOpenTask,
  onRetry,
}) {
  const headingId = useId();
  const vm = useMemo(() => planViewModel(plan), [plan]);
  const hasCycle = Array.isArray(cycle);
  const showWaves = plan != null && !hasCycle;

  return (
    <section className="plan-view" aria-labelledby={headingId}>
      <h2 id={headingId} className="plan-title">
        Plan
      </h2>

      {connectionLost && (
        <p role="status" className="plan-notice">
          Connection lost. The plan may be out of date until the connection returns.
        </p>
      )}

      {hasCycle && (
        <div role="alert" className="plan-alert error-text">
          <p>{`Dependency cycle: ${cycleNames(cycle).join(' -> ')}`}</p>
          <p className="plan-muted">No plan is shown until the cycle is removed.</p>
        </div>
      )}

      {!hasCycle && planError && (
        <div role="alert" className="plan-alert error-text">
          <p>{`Could not load the plan. ${planError.message ?? ''}`.trim()}</p>
          {onRetry && (
            <button type="button" className="btn" onClick={onRetry}>
              Retry
            </button>
          )}
        </div>
      )}

      {!planLoaded && !planError && (
        <p role="status" className="plan-muted">
          Loading plan...
        </p>
      )}

      {showWaves && !vm.hasWaves && <p className="plan-empty">{vm.emptyMessage}</p>}

      {showWaves && vm.waves.map((wave) => <WaveSection key={wave.index} wave={wave} onOpenTask={onOpenTask} />)}
    </section>
  );
}
