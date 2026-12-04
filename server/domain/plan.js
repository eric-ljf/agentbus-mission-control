// Execution_Plan: a read-only, deterministic grouping of unfinished Tasks into Waves.
// Pure function of `state` (no I/O). Nothing is stored; the plan is computed per request (D2).
import { cycleError, findDependencyCycle } from './dependencies.js';

const UNASSIGNED = 'Unassigned';

/** Ascending (createdAt, id). Same ordering rule as the traversals in dependencies.js. */
function compareTasks(a, b) {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * Direct prerequisites of every Task, including Done ones. Edges that name a missing Task are
 * ignored. Duplicate edges collapse into one entry. Returns Map<taskId, Set<prerequisiteId>>.
 */
function directPrerequisites(state, tasksById) {
  const map = new Map();
  for (const edge of state.dependencies ?? []) {
    if (!tasksById.has(edge.taskId) || !tasksById.has(edge.dependsOnTaskId)) continue;
    if (!map.has(edge.taskId)) map.set(edge.taskId, new Set());
    map.get(edge.taskId).add(edge.dependsOnTaskId);
  }
  return map;
}

/**
 * The unfinished-Task graph (D3). `open` lists unfinished Tasks in (createdAt, id) order.
 * `openPrerequisites` keeps only edges whose prerequisite is also unfinished, so a Done
 * prerequisite is removed from the graph.
 */
function buildGraph(state) {
  const tasksById = new Map(state.tasks.map((t) => [t.id, t]));
  const open = state.tasks.filter((t) => t.status !== 'Done').sort(compareTasks);
  const openIds = new Set(open.map((t) => t.id));
  const prerequisites = directPrerequisites(state, tasksById);

  const openPrerequisites = new Map();
  for (const task of open) {
    const ids = [...(prerequisites.get(task.id) ?? [])].filter((id) => openIds.has(id));
    openPrerequisites.set(task.id, new Set(ids));
  }
  return { tasksById, open, prerequisites, openPrerequisites };
}

/**
 * Kahn layering. Wave 0 holds the open Tasks with no open prerequisite. Each later frontier holds
 * the Tasks whose last open prerequisite left the previous frontier, so a Task's index is one more
 * than the largest index among its open prerequisites. Each frontier is sorted by (createdAt, id).
 * Returns Map<taskId, waveIndex>. Every open Task gets an index because the cycle check passed.
 */
function layerWaves(graph) {
  const { tasksById, open, openPrerequisites } = graph;
  const dependents = new Map(open.map((t) => [t.id, []]));
  for (const task of open) {
    for (const prerequisiteId of openPrerequisites.get(task.id)) {
      dependents.get(prerequisiteId).push(task.id);
    }
  }

  const remaining = new Map(open.map((t) => [t.id, openPrerequisites.get(t.id).size]));
  const waveOf = new Map();
  let frontier = open.filter((t) => remaining.get(t.id) === 0);
  for (let index = 0; frontier.length > 0; index += 1) {
    const next = [];
    for (const task of frontier) {
      waveOf.set(task.id, index);
      for (const dependentId of dependents.get(task.id)) {
        const left = remaining.get(dependentId) - 1;
        remaining.set(dependentId, left);
        if (left === 0) next.push(tasksById.get(dependentId));
      }
    }
    frontier = next.sort(compareTasks);
  }
  return waveOf;
}

/**
 * Readiness and reason for one Task (design "Readiness classification" table).
 * `hasOpenPrerequisite` is true when at least one prerequisite is unfinished.
 */
function classify(task, hasOpenPrerequisite) {
  switch (task.status) {
    case 'Queued':
      if (hasOpenPrerequisite) return { readiness: 'waiting', reason: 'waiting_on' };
      if (task.needsAttention) return { readiness: 'waiting', reason: 'needs_attention' };
      return { readiness: 'ready', reason: null };
    case 'In Progress':
    case 'In Review':
      return { readiness: 'active', reason: task.phase ?? null };
    case 'Blocked':
      return { readiness: 'blocked', reason: task.phase ?? null };
    default:
      throw new Error(`Unexpected Task_Status in execution plan: ${String(task.status)}`);
  }
}

/** Builds the plan row for one open Task. Lists all direct prerequisites, Done ones included. */
function planRow(task, ctx) {
  const { readiness, reason } = classify(task, ctx.graph.openPrerequisites.get(task.id).size > 0);
  const assignee = task.assigneeId ? ctx.agentsById.get(task.assigneeId) : undefined;
  const prerequisites = [...(ctx.graph.prerequisites.get(task.id) ?? [])]
    .map((id) => ctx.graph.tasksById.get(id))
    .sort(compareTasks)
    .map((p) => ({ taskId: p.id, title: p.title, status: p.status }));

  return {
    id: task.id,
    title: task.title,
    status: task.status,
    phase: task.phase ?? null,
    assigneeName: assignee ? assignee.name : UNASSIGNED,
    readiness,
    reason,
    prerequisites,
  };
}

/**
 * Execution_Plan for `state`: `{ waves, hud, team }`. Each wave is
 * `{ index, tasks, contextHandoff, checkpoint }`, with waves in ascending index order and tasks in
 * (createdAt, id) order. `hud` and `team` are computed from the same state.
 * Throws a `conflict` DomainError with reason `dependency_cycle` when the stored edges contain a
 * cycle. No partial plan is returned in that case.
 */
export function buildExecutionPlan(state) {
  const cycle = findDependencyCycle(state);
  if (cycle) throw cycleError(state, cycle, 'conflict');

  const graph = buildGraph(state);
  const waveOf = layerWaves(graph);
  const ctx = {
    graph,
    agentsById: new Map((state.agents ?? []).map((a) => [a.id, a])),
    latestNotes: latestHandoffNotes(state),
  };

  const waves = new Map();
  for (const task of graph.open) {
    const index = waveOf.get(task.id);
    if (!waves.has(index)) waves.set(index, { index, tasks: [] });
    waves.get(index).tasks.push(planRow(task, ctx));
  }

  const ordered = [...waves.values()].sort((a, b) => a.index - b.index);
  const plan = {
    waves: ordered.map((wave) => ({
      index: wave.index,
      tasks: wave.tasks,
      contextHandoff: contextHandoffFor(wave.tasks, ctx),
      checkpoint: checkpointFor(wave.index, wave.tasks, ctx),
    })),
    hud: null,
    team: null,
  };
  plan.hud = hudFor(plan, state);
  plan.team = teamFor(state);
  return plan;
}

/** Gate conditions every Wave_Checkpoint lists, in this order (Req 20.4 and design "Planning algorithm"). */
const CHECKPOINT_REQUIRES = Object.freeze([
  'Every Task of the wave is Done through the Review_Gate',
  'No Task of the wave needs attention',
  'Each Wave_Handoff note is read by the receiving Agent',
]);

/**
 * Latest Handoff_Note per Task id, chosen by the greatest (at, seq). A missing `handoffs` array
 * reads as empty. Returns Map<taskId, note | null>.
 */
function latestHandoffNotes(state) {
  const latest = new Map();
  for (const h of state.handoffs ?? []) {
    const current = latest.get(h.taskId);
    if (!current || h.at > current.at || (h.at === current.at && h.seq > current.seq)) {
      latest.set(h.taskId, h);
    }
  }
  return new Map([...latest].map(([taskId, h]) => [taskId, h.note ?? null]));
}

/**
 * Wave_Handoff: every prerequisite of the Wave's Tasks, Done ones included, listed once and sorted
 * by the prerequisite's (createdAt, id). `latestHandoffNote` is null when the prerequisite has no
 * Handoff, and the UI shows that as "no handoff note".
 */
function contextHandoffFor(rows, ctx) {
  const prerequisites = new Map();
  for (const row of rows) {
    for (const p of row.prerequisites) {
      prerequisites.set(p.taskId, ctx.graph.tasksById.get(p.taskId));
    }
  }
  return [...prerequisites.values()].sort(compareTasks).map((p) => ({
    taskId: p.id,
    title: p.title,
    latestHandoffNote: ctx.latestNotes.get(p.id) ?? null,
  }));
}

/** Wave_Checkpoint: `blocked` while any Task of the Wave is Blocked or needs attention, else `pending`. */
function checkpointFor(index, rows, ctx) {
  const blocked = rows.some(
    (row) => row.status === 'Blocked' || ctx.graph.tasksById.get(row.id).needsAttention === true,
  );
  return {
    id: `wave-${index}`,
    status: blocked ? 'blocked' : 'pending',
    requires: [...CHECKPOINT_REQUIRES],
  };
}

/**
 * Execution_HUD summary. `currentWave` is the lowest wave index among open Tasks, or null when none
 * are open. `counts.done` counts Done Tasks in the whole state. Each list holds the rows of one
 * readiness value. `active` rows carry `startedBeforeDependencies` when they have an unfinished
 * prerequisite (Req 22.3).
 */
export function hudFor(plan, state) {
  const rows = plan.waves.flatMap((wave) => wave.tasks);
  const withReadiness = (value) => rows.filter((row) => row.readiness === value);
  const hasUnfinishedPrerequisite = (row) => row.prerequisites.some((p) => p.status !== 'Done');
  const summary = (row) => ({
    taskId: row.id,
    title: row.title,
    assigneeName: row.assigneeName,
    phase: row.phase,
  });

  const ready = withReadiness('ready');
  const waiting = withReadiness('waiting');
  const blocked = withReadiness('blocked');
  const active = withReadiness('active');

  return {
    currentWave: plan.waves.length > 0 ? Math.min(...plan.waves.map((w) => w.index)) : null,
    counts: {
      ready: ready.length,
      waiting: waiting.length,
      blocked: blocked.length,
      active: active.length,
      done: state.tasks.filter((t) => t.status === 'Done').length,
    },
    ready: ready.map(summary),
    waiting: waiting.map((row) => ({ ...summary(row), reason: row.reason })),
    blocked: blocked.map(summary),
    active: active.map((row) => ({
      ...summary(row),
      startedBeforeDependencies: hasUnfinishedPrerequisite(row),
    })),
  };
}

/**
 * Team summary: `{ groups, unassigned }`, the same shape `teamViewModel` in src/lib/selectors.js
 * returns. Each Agent gets its open Tasks (status not Done) in (createdAt, id) order, including an
 * empty list. `unassigned` holds the open Tasks with no assignee.
 */
export function teamFor(state) {
  const open = state.tasks.filter((t) => t.status !== 'Done').sort(compareTasks);
  const row = (t) => ({ id: t.id, title: t.title, status: t.status, phase: t.phase ?? null });
  return {
    groups: (state.agents ?? []).map((agent) => ({
      agentId: agent.id,
      name: agent.name,
      tasks: open.filter((t) => t.assigneeId === agent.id).map(row),
    })),
    unassigned: open.filter((t) => !t.assigneeId).map(row),
  };
}
