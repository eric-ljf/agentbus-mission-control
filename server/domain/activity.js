// Pure read-side helpers: activity queries, task history, board columns and view models.
import { TASK_STATUSES } from './validate.js';

export const PAGE_SIZE = 100;
export const HISTORY_TYPES = ['assigned', 'handoff', 'status_changed', 'verdict', 'progress_note'];
export const COORDINATION_EVENT_TYPES = [
  'dependency_added',
  'dependency_removed',
  'phase_changed',
  'recovery_recorded',
  'worktree_updated',
];
// Types shown on a Task's Coordination_Timeline: the existing Activity_Event types plus the coordination types.
export const TIMELINE_TYPES = [
  'task_created',
  'task_updated',
  'task_deleted',
  'assigned',
  'handoff',
  'status_changed',
  'verdict',
  'progress_note',
  ...COORDINATION_EVENT_TYPES,
];

const byAtSeqAsc = (a, b) => a.at - b.at || a.seq - b.seq;
const byAtSeqDesc = (a, b) => b.at - a.at || b.seq - a.seq;

/**
 * Timeline page. Filters: `type`, `agentId`, `taskId` (all optional, ANDed).
 * Order: (at, seq) descending. Cursor: `before` = seq of the last entry of the previous page;
 * returns entries that come after that entry in the descending order.
 * Returns { items, nextBefore, hasMore } where items carry `taskExists`.
 */
export function queryActivity(state, { type, agentId, taskId, before, limit } = {}) {
  const size = Math.min(
    Number.isInteger(limit) && limit > 0 ? limit : PAGE_SIZE,
    PAGE_SIZE,
  );
  let events = state.events.filter(
    (e) =>
      (!type || e.type === type) &&
      (!agentId || e.agentId === agentId) &&
      (!taskId || e.taskId === taskId),
  );
  events = [...events].sort(byAtSeqDesc);

  if (before !== undefined && before !== null && before !== '') {
    const cursor = Number(before);
    const idx = events.findIndex((e) => e.seq === cursor);
    if (idx >= 0) {
      events = events.slice(idx + 1);
    } else {
      // Cursor entry not in the filtered set: fall back to seq comparison.
      events = events.filter((e) => e.seq < cursor);
    }
  }

  const taskIds = new Set(state.tasks.map((t) => t.id));
  const page = events.slice(0, size);
  const items = page.map((e) => ({
    ...e,
    taskExists: e.taskId != null && taskIds.has(e.taskId),
  }));
  const hasMore = events.length > size;
  return {
    items,
    hasMore,
    nextBefore: hasMore && page.length ? page[page.length - 1].seq : null,
  };
}

/** Display name of an author: the agent's name, or "User" when there is none. */
export function authorName(agents, agentId) {
  if (agentId === null || agentId === undefined) return 'User';
  const agent = agents.find((a) => a.id === agentId);
  return agent ? agent.name : 'User';
}

/** Task history entries (ascending by (at, seq)) with a display `authorName`. */
export function buildTaskHistory(state, taskId) {
  return state.events
    .filter((e) => e.taskId === taskId && HISTORY_TYPES.includes(e.type))
    .sort(byAtSeqAsc)
    .map((e) => ({
      id: e.id,
      seq: e.seq,
      at: e.at,
      type: e.type,
      summary: e.summary,
      agentId: e.agentId ?? null,
      authorName: authorName(state.agents, e.agentId),
    }));
}

/**
 * Coordination_Timeline of one Task: its Activity_Events in ascending (at, seq) order.
 * `taskExists` reports whether the Task is still in state.tasks. Each item carries the same flag.
 * Route code decides the 404 case (no Task and no events).
 */
export function coordinationTimeline(state, taskId) {
  const taskExists = state.tasks.some((t) => t.id === taskId);
  const items = state.events
    .filter((e) => e.taskId === taskId && TIMELINE_TYPES.includes(e.type))
    .sort(byAtSeqAsc)
    .map((e) => ({ ...e, taskExists }));
  return { taskExists, items };
}

/** Handoffs of a task, ascending by (at, seq). */
export function handoffsFor(state, taskId) {
  return state.handoffs.filter((h) => h.taskId === taskId).sort(byAtSeqAsc);
}

/** Verdicts of a task, newest first by (at, seq). */
export function verdictsNewestFirst(verdicts) {
  return [...verdicts].sort(byAtSeqDesc);
}

export function verdictsFor(state, taskId) {
  return verdictsNewestFirst(state.verdicts.filter((v) => v.taskId === taskId));
}

/** Latest verdict of a task, or null when it has none. */
export function latestVerdict(state, taskId) {
  return verdictsFor(state, taskId)[0] ?? null;
}

/** Group tasks into the five fixed columns, in order, each with its count. */
export function columnsFor(tasks) {
  return TASK_STATUSES.map((status) => {
    const items = tasks.filter((t) => t.status === status);
    return { status, count: items.length, tasks: items };
  });
}

/** Card view model: assignee name or "Unassigned", plus latest verdict. */
export function buildCard(task, agents, verdicts = []) {
  const assignee = task.assigneeId ? agents.find((a) => a.id === task.assigneeId) : null;
  const latest = verdictsNewestFirst(verdicts.filter((v) => v.taskId === task.id))[0] ?? null;
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    priority: task.priority,
    status: task.status,
    createdAt: task.createdAt,
    assigneeId: task.assigneeId ?? null,
    assigneeName: assignee ? assignee.name : 'Unassigned',
    latestVerdict: latest,
    needsAttention: Boolean(task.needsAttention),
  };
}
