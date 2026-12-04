// Pure view selectors. Reuse the pure domain helpers (bundled by Vite via relative import).
import {
  authorName,
  buildCard,
  columnsFor,
  verdictsNewestFirst,
} from '../../server/domain/activity.js';
import { permittedPhasesFor } from '../../server/domain/phase.js';

export { authorName, buildCard, columnsFor, verdictsNewestFirst };

/** Approve/Reject controls are visible if and only if the task is In Review. */
export function reviewControlsVisible(task) {
  return task?.status === 'In Review';
}

/** Needs_Attention badge and Clear control are visible only while the flag is set. */
export function attentionControlsVisible(task) {
  return Boolean(task?.needsAttention);
}

/** Author display for a history entry: agent name, or "User" when none. */
export function displayAuthor(agents, agentId) {
  return authorName(agents, agentId);
}

/** Card view model with the review/attention visibility flags added. */
export function cardViewModel(task, agents, verdicts = []) {
  return {
    ...buildCard(task, agents, verdicts),
    showReviewControls: reviewControlsVisible(task),
    showAttention: attentionControlsVisible(task),
  };
}

/**
 * Permitted Task_Phase values for a Task_Status, in the order defined by the phase table.
 * Returns an empty list for an unknown status instead of throwing, so views can render safely.
 */
export function phaseOptions(status) {
  try {
    return permittedPhasesFor(status);
  } catch {
    return [];
  }
}

/** Display text for a worktree state. Accepts the design values and the brief's wording as aliases. */
export function worktreeLabel(worktreeStatus) {
  switch (worktreeStatus) {
    case 'not_configured':
    case 'not configured':
      return 'not configured';
    case 'unavailable':
      return 'Git unavailable';
    case 'recorded':
    case 'configured':
      return 'worktree recorded';
    default:
      return worktreeStatus == null ? 'not configured' : 'Unknown worktree state';
  }
}

/** Short text for why a plan Task is waiting, active or blocked. */
function reasonText(task) {
  switch (task.readiness) {
    case 'ready':
      return 'Ready';
    case 'waiting': {
      if (task.reason === 'needs_attention') return 'Waiting: needs attention';
      const open = (task.prerequisites ?? []).filter((p) => p.status !== 'Done');
      return open.length > 0
        ? `Waiting on ${open.map((p) => p.title ?? p.taskId).join(', ')}`
        : 'Waiting';
    }
    case 'active':
      return task.phase ? `Active (${task.phase})` : 'Active';
    case 'blocked':
      return 'Blocked';
    default:
      return '';
  }
}

function planRow(task) {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    phase: task.phase ?? null,
    assigneeName: task.assigneeName ?? 'Unassigned',
    readiness: task.readiness,
    reasonText: reasonText(task),
  };
}

function waveViewModel(wave) {
  const rows = (wave.tasks ?? []).map(planRow);
  const byReadiness = (value) => rows.filter((r) => r.readiness === value);
  const checkpoint = wave.checkpoint ?? { id: `wave-${wave.index}`, status: 'pending', requires: [] };
  return {
    index: wave.index,
    title: `Wave ${wave.index}`,
    // Wave 0 ready Tasks are shown as one parallel group (Requirement 20.2).
    readyGroup: byReadiness('ready'),
    waiting: byReadiness('waiting'),
    active: byReadiness('active'),
    blocked: byReadiness('blocked'),
    handoff: (wave.contextHandoff ?? []).map((entry) => ({
      taskId: entry.taskId ?? entry.id ?? null,
      title: entry.title ?? entry.taskId ?? '',
      note: entry.latestHandoffNote ?? null,
      noteText: entry.latestHandoffNote ?? 'no handoff note',
    })),
    checkpoint: {
      id: checkpoint.id,
      status: checkpoint.status,
      label: checkpoint.status === 'blocked' ? 'Checkpoint blocked' : 'Checkpoint pending',
      requires: checkpoint.requires ?? [],
    },
  };
}

/**
 * Plan_View model from the GET /api/plan response. Waves are in ascending index order.
 * A missing or empty plan yields the "No open waves" message and no waves.
 */
export function planViewModel(plan) {
  const waves = Array.isArray(plan?.waves)
    ? [...plan.waves].sort((a, b) => a.index - b.index)
    : [];
  return {
    hasWaves: waves.length > 0,
    emptyMessage: waves.length > 0 ? null : 'No open waves',
    waves: waves.map(waveViewModel),
  };
}

/**
 * Execution_HUD model from the plan's hud summary. `plan` null means the plan is not loaded
 * (for example after a cycle error), so no "No open work" message is shown.
 */
export function hudViewModel(plan) {
  const hud = plan?.hud ?? {};
  const c = hud.counts ?? {};
  const counts = {
    ready: c.ready ?? 0,
    waiting: c.waiting ?? 0,
    blocked: c.blocked ?? 0,
    active: c.active ?? 0,
  };
  const openCount = counts.ready + counts.waiting + counts.blocked + counts.active;
  return {
    loaded: plan != null,
    emptyMessage: plan != null && openCount === 0 ? 'No open work' : null,
    currentWaveLabel: hud.currentWave == null ? 'None' : `Wave ${hud.currentWave}`,
    counts,
    active: (hud.active ?? []).map((a) => ({
      taskId: a.taskId,
      title: a.title,
      assigneeName: a.assigneeName ?? 'Unassigned',
      phase: a.phase ?? null,
      startedEarly: a.startedBeforeDependencies === true,
      startedEarlyLabel: a.startedBeforeDependencies === true
        ? 'Started before dependencies completed'
        : null,
    })),
  };
}

/**
 * Team_View model from the state's agents and tasks. Only unfinished Tasks (not Done) are listed.
 * An Agent with no open Tasks gets the "No open tasks" message.
 */
export function teamViewModel(state) {
  const agents = state?.agents ?? [];
  const open = (state?.tasks ?? []).filter((t) => t.status !== 'Done');
  const row = (t) => ({ id: t.id, title: t.title, status: t.status, phase: t.phase ?? null });
  const groups = agents.map((agent) => {
    const tasks = open.filter((t) => t.assigneeId === agent.id).map(row);
    return {
      agentId: agent.id,
      name: agent.name,
      tasks,
      emptyMessage: tasks.length > 0 ? null : 'No open tasks',
    };
  });
  return { groups, unassigned: open.filter((t) => !t.assigneeId).map(row) };
}
/**
 * Dependency state for one Task card. Returns { prerequisites, dependents }, where each entry is
 * { taskId, title, status }. Edges use the stored shape { taskId, dependsOnTaskId }: `taskId`
 * waits on `dependsOnTaskId`. `tasksById` is a Map or a plain object keyed by Task id. A Task id
 * missing from it keeps the id as its title and has status null.
 */
export function dependencyCardInfo(taskId, dependencyEdges, tasksById) {
  const edges = Array.isArray(dependencyEdges) ? dependencyEdges : [];
  const lookup = (id) => {
    let t;
    if (tasksById instanceof Map) t = tasksById.get(id);
    else if (tasksById && Object.prototype.hasOwnProperty.call(tasksById, id)) t = tasksById[id];
    return t ? { title: t.title ?? id, status: t.status ?? null } : { title: id, status: null };
  };
  const ref = (id) => ({ taskId: id, ...lookup(id) });
  return {
    prerequisites: edges
      .filter((e) => e.taskId === taskId)
      .map((e) => ref(e.dependsOnTaskId)),
    dependents: edges
      .filter((e) => e.dependsOnTaskId === taskId)
      .map((e) => ref(e.taskId)),
  };
}
