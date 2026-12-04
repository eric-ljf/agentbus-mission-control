// AgentBus Mission Control - root component and three-pane layout.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api/client.js';
import { useLiveData } from './hooks/useLiveData.js';
import { useCoordination } from './hooks/useCoordination.js';
import { useAiRuns } from './hooks/useAiRuns.js';
import AgentRegistry from './components/AgentRegistry.jsx';
import TaskBoard from './components/TaskBoard.jsx';
import ActivityTimeline from './components/ActivityTimeline.jsx';
import TaskDetail from './components/TaskDetail.jsx';
import SimulateToggle from './components/SimulateToggle.jsx';
import ResetControl from './components/ResetControl.jsx';
import Banner from './components/Banner.jsx';
import HandoffTarget from './components/HandoffTarget.jsx';
import ExecutionHud from './components/ExecutionHud.jsx';
import PlanView, { cycleNames } from './components/PlanView.jsx';
import TeamView from './components/TeamView.jsx';
import SkillInventory from './components/SkillInventory.jsx';
import { ConfirmDelete, HandoffDialog, ReviewerPrompt, TaskForm, VerdictDialog } from './components/Dialogs.jsx';
import './styles/app.css';

// Side-pane views opened from the header. The board is the default and is shown when no view is open.
const VIEW_LABELS = { plan: 'Plan', team: 'Team', skills: 'Skills' };
const VIEW_KEYS = Object.keys(VIEW_LABELS);

/**
 * Per-task prerequisite lists for TaskBoard cards, taken from the Execution_Plan. The plan lists
 * only unfinished Tasks, so a Done Task has no entry and its card shows no dependency line.
 * An unloaded plan gives an empty index.
 */
function dependencyIndexFrom(plan) {
  const index = new Map();
  for (const wave of plan?.waves ?? []) {
    for (const row of wave.tasks ?? []) {
      index.set(row.id, { prerequisites: row.prerequisites ?? [] });
    }
  }
  return index;
}

export default function App() {
  const live = useLiveData();
  const { agents, tasks, simulator, loaded, loadError, connectionLost, activityVersion, refetch } = live;
  // The tasks array identity changes on each `tasks` refresh, which refetches the plan.
  const coord = useCoordination({ signal: tasks });

  const [dialog, setDialog] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [view, setView] = useState('board');
  const [refreshKey, setRefreshKey] = useState(0);
  const [toast, setToast] = useState(null);
  const reviewerResolver = useRef(null);
  const sidePaneRef = useRef(null);

  const closeDialog = useCallback(() => setDialog(null), []);
  const afterMutation = useCallback(
    async (kinds = ['tasks']) => {
      setRefreshKey((k) => k + 1);
      await refetch(kinds);
    },
    [refetch],
  );

  // Resolve a pending reviewer prompt with null if the app unmounts.
  useEffect(() => () => reviewerResolver.current?.(null), []);

  // Below 1280 px the panes stack, so a newly opened detail or view can be far below the board.
  // Bring it into view and move focus to its first heading so the click visibly does something.
  const focusSidePane = useCallback(() => {
    requestAnimationFrame(() => {
      const pane = sidePaneRef.current;
      const target = pane?.querySelector('h2, h3');
      if (!target) return;
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
      // Side by side (>= 1280 px) the pane scrolls on its own: show its top, keep the page still.
      const sideBySide = window.matchMedia?.('(min-width: 1280px)').matches;
      if (sideBySide) pane.scrollTop = 0;
      else target.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    });
  }, []);

  /* ------------------------------------------------------------- view switching */

  // Opens a task's detail in the side pane, which also closes an open Plan, Team or Skills view.
  const openTask = useCallback(
    (id) => {
      setSelectedId(id);
      setView('board');
      focusSidePane();
    },
    [focusSidePane],
  );

  const toggleView = useCallback(
    (key) => {
      setView((v) => (v === key ? 'board' : key));
      focusSidePane();
    },
    [focusSidePane],
  );
  const closeView = useCallback(() => setView('board'), []);

  /* --------------------------------------------------------- coordination data */

  const dependencyIndex = useMemo(() => dependencyIndexFrom(coord.plan), [coord.plan]);
  const teamState = useMemo(() => ({ agents, tasks }), [agents, tasks]);
  const titleById = useMemo(() => new Map(tasks.map((t) => [t.id, t.title])), [tasks]);
  // The cycle comes as task ids. Map them to titles so the message reads as names.
  const cycleTasks = coord.cycle ? coord.cycle.map((id) => ({ id, title: titleById.get(id) ?? id })) : null;

  // Runs a Task change, then refreshes the Task list. The plan follows from the tasks signal.
  // Failures propagate so the panel can show the ApiError.
  const changeTask = useCallback(
    async (fn) => {
      await fn();
      await afterMutation();
    },
    [afterMutation],
  );

  /* ----------------------------------------------------------- board callbacks */

  const onMove = useCallback(
    async (id, status, reviewerId) => {
      await api.changeStatus(id, status, reviewerId);
      await afterMutation();
    },
    [afterMutation],
  );

  const requestReviewer = useCallback(
    (task) =>
      new Promise((resolve) => {
        reviewerResolver.current = resolve;
        setDialog({ kind: 'reviewer', task });
      }),
    [],
  );

  const settleReviewer = (value) => {
    const resolve = reviewerResolver.current;
    reviewerResolver.current = null;
    setDialog(null);
    resolve?.(value);
  };

  const requestVerdict = useCallback((task, initialVerdict) => setDialog({ kind: 'verdict', task, initialVerdict }), []);
  const onApprove = useCallback((task) => requestVerdict(task, 'Approved'), [requestVerdict]);
  const onReject = useCallback((task) => requestVerdict(task, 'Rejected'), [requestVerdict]);

  const onClearAttention = useCallback(
    async (id) => {
      await api.clearAttention(id);
      await afterMutation();
    },
    [afterMutation],
  );

  const onEdit = useCallback((task) => setDialog({ kind: 'form', mode: 'edit', task }), []);
  const onDelete = useCallback((task) => setDialog({ kind: 'delete', task }), []);
  const onHandoff = useCallback((task) => setDialog({ kind: 'target', task }), []);

  const chooseTarget = async (task, targetId) => {
    if (!task.assigneeId && targetId) {
      // First assignment needs no note.
      setDialog(null);
      try {
        await api.setAssignee(task.id, targetId);
        await afterMutation();
      } catch (err) {
        setToast(`Assignment failed: ${err?.message || 'Unknown error'}`);
      }
      return;
    }
    setDialog({ kind: 'handoff', task, targetId });
  };

  const onSetStatus = useCallback(
    async (id, status) => {
      await api.setAgentStatus(id, status);
      await refetch(['agents']);
    },
    [refetch],
  );

  const onToggleSim = useCallback(
    async (enabled) => {
      await api.setSimulator(enabled);
      await refetch(['simulator']);
    },
    [refetch],
  );

  const ai = useAiRuns({ onDone: () => afterMutation() });

  const [demoState, setDemoState] = useState({ busy: false, error: null });
  const onLoadDemo = useCallback(async () => {
    setDemoState({ busy: true, error: null });
    try {
      await api.loadDemo();
      setSelectedId(null);
      setRefreshKey((k) => k + 1);
      await refetch();
      setDemoState({ busy: false, error: null });
    } catch (err) {
      setDemoState({ busy: false, error: err?.message || 'Could not load the demo' });
    }
  }, [refetch]);

  const onReset = useCallback(async () => {
    await api.reset();
    setSelectedId(null);
    setDialog(null);
    setRefreshKey((k) => k + 1);
    await refetch();
  }, [refetch]);

  /* ------------------------------------------------------------------- dialogs */

  const renderDialog = () => {
    if (!dialog) return null;
    const { task } = dialog;
    switch (dialog.kind) {
      case 'reviewer':
        return (
          <ReviewerPrompt
            agents={agents}
            assigneeId={task.assigneeId}
            onConfirm={(id) => settleReviewer(id)}
            onCancel={() => settleReviewer(null)}
          />
        );
      case 'verdict':
        return (
          <VerdictDialog
            task={task}
            agents={agents}
            initialVerdict={dialog.initialVerdict}
            onCancel={closeDialog}
            onSubmit={async (input) => {
              await api.submitVerdict(task.id, input);
              closeDialog();
              await afterMutation();
            }}
          />
        );
      case 'form':
        return (
          <TaskForm
            mode={dialog.mode}
            initial={task ?? {}}
            agents={agents}
            onCancel={closeDialog}
            onSubmit={async (input) => {
              if (dialog.mode === 'edit') await api.updateTask(task.id, input);
              else await api.createTask(input);
              closeDialog();
              await afterMutation();
            }}
          />
        );
      case 'delete':
        return (
          <ConfirmDelete
            task={task}
            onCancel={closeDialog}
            onConfirm={async () => {
              await api.deleteTask(task.id);
              if (selectedId === task.id) setSelectedId(null);
              closeDialog();
              await afterMutation();
              // The card and the button that opened the dialog are gone: focus its column heading.
              setTimeout(() => {
                const heading = document.getElementById(`col-${task.status.replace(/\s/g, '-')}`);
                if (!heading) return;
                heading.setAttribute('tabindex', '-1');
                heading.focus();
              }, 0);
            }}
          />
        );
      case 'target':
        return (
          <HandoffTarget
            task={task}
            agents={agents}
            onCancel={closeDialog}
            onConfirm={(targetId) => chooseTarget(task, targetId)}
          />
        );
      case 'handoff':
        return (
          <HandoffDialog
            task={task}
            agents={agents}
            targetAgentId={dialog.targetId}
            onCancel={closeDialog}
            onSubmit={async (note) => {
              await api.setAssignee(task.id, dialog.targetId, note);
              closeDialog();
              await afterMutation();
            }}
          />
        );
      default:
        return null;
    }
  };

  const selectedExists = selectedId && tasks.some((t) => t.id === selectedId);

  // Side pane content: the open view, or the task detail when the board is shown.
  const renderSidePanel = () => {
    if (view === 'board') {
      if (!selectedExists) return null;
      return (
        <TaskDetail
          taskId={selectedId}
          agents={agents}
          activityVersion={activityVersion}
          refreshKey={refreshKey}
          onClose={() => setSelectedId(null)}
          onApprove={onApprove}
          onReject={onReject}
          onClearAttention={onClearAttention}
          tasks={tasks}
          gitStatus={coord.gitStatus}
          onAddDependency={(dependsOnTaskId) =>
            changeTask(() => api.addDependency(selectedId, dependsOnTaskId))
          }
          onRemoveDependency={(dependsOnTaskId) =>
            changeTask(() => api.removeDependency(selectedId, dependsOnTaskId))
          }
          onRecordRecovery={(input) => changeTask(() => api.recordRecovery(selectedId, input))}
          onSetPhase={(phase) => changeTask(() => api.setPhase(selectedId, phase))}
          onSaveWorktree={(input) => changeTask(() => api.setWorktree(selectedId, input))}
          onClearWorktree={() => changeTask(() => api.clearWorktree(selectedId))}
          loadTimeline={(id) => api.getTaskTimeline(id)}
        />
      );
    }

    let body;
    if (view === 'plan') {
      body = (
        <PlanView
          plan={coord.plan}
          planError={coord.planError}
          planLoaded={coord.planLoaded}
          cycle={cycleTasks}
          connectionLost={coord.connectionLost}
          onOpenTask={openTask}
          onRetry={() => coord.refetch('plan')}
        />
      );
    } else if (view === 'team') {
      body = <TeamView state={teamState} />;
    } else {
      body = (
        <SkillInventory
          inventory={coord.skills}
          loading={!coord.skillsLoaded && !coord.skillsError}
          error={coord.skillsLoaded ? null : coord.skillsError}
        />
      );
    }
    return (
      <section className="side-panel" aria-label={VIEW_LABELS[view]}>
        <div className="side-panel-bar">
          <button type="button" className="btn" onClick={closeView}>
            {`Close ${VIEW_LABELS[view]}`}
          </button>
        </div>
        {body}
      </section>
    );
  };

  return (
    <div className="app">
      <Banner connectionLost={connectionLost} />
      <header className="app-header">
        <h1>AgentBus Mission Control</h1>
        <div className="app-header-controls">
          <div className="app-views" role="group" aria-label="Views">
            {VIEW_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                className="btn view-toggle"
                aria-pressed={view === key}
                onClick={() => toggleView(key)}
              >
                {VIEW_LABELS[key]}
              </button>
            ))}
          </div>
          <SimulateToggle enabled={Boolean(simulator?.enabled)} onToggle={onToggleSim} />
          <button type="button" className="btn" onClick={() => setDialog({ kind: 'form', mode: 'create' })}>
            New task
          </button>
          <ResetControl onReset={onReset} />
        </div>
      </header>

      {toast && (
        <div className="app-toast error-text" role="alert">
          {toast}
          <button type="button" className="btn" onClick={() => setToast(null)}>
            Dismiss
          </button>
        </div>
      )}

      {loaded && tasks.length === 0 && (
        <div className="app-empty" role="region" aria-label="Getting started">
          <p>
            No tasks yet. Create one with <strong>New task</strong>, or load a demo release with
            dependencies across three waves, a task in review and a blocked task.
          </p>
          <button type="button" className="btn" disabled={demoState.busy} onClick={onLoadDemo}>
            {demoState.busy ? 'Loading…' : 'Load demo scenario'}
          </button>
          {demoState.error && (
            <span className="error-text" role="alert">
              {demoState.error}
            </span>
          )}
        </div>
      )}

      <div className="app-hud-strip">
        <ExecutionHud plan={coord.plan} connectionLost={coord.connectionLost} />
        {cycleTasks && cycleTasks.length > 0 && (
          <p role="alert" className="app-hud-cycle">
            {`Dependency cycle: ${cycleNames(cycleTasks).join(' -> ')}`}
          </p>
        )}
      </div>

      <main className="app-panes">
        <div className="pane pane-agents">
          <AgentRegistry agents={agents} loading={!loaded} onSetStatus={onSetStatus} />
        </div>
        <div className="pane pane-board">
          <TaskBoard
            tasks={tasks}
            agents={agents}
            dependencyIndex={dependencyIndex}
            loadError={loaded ? null : loadError}
            onRetry={() => refetch()}
            onMove={onMove}
            onOpen={openTask}
            onEdit={onEdit}
            onDelete={onDelete}
            onHandoff={onHandoff}
            onApprove={onApprove}
            onReject={onReject}
            onClearAttention={onClearAttention}
            onRunAi={ai.start}
            aiRuns={ai.runs}
            onCancelAi={ai.cancel}
            onDismissAi={ai.dismiss}
            requestReviewer={requestReviewer}
            requestVerdict={(task) => requestVerdict(task, undefined)}
          />
        </div>
        <div className="pane pane-side" ref={sidePaneRef}>
          {renderSidePanel()}
          <ActivityTimeline agents={agents} activityVersion={activityVersion} onOpenTask={openTask} />
        </div>
      </main>

      {renderDialog()}
    </div>
  );
}
