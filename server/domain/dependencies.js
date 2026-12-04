import { cloneState, recordEvent } from './common.js';
import { DomainError, conflict, notFound, validationError } from './errors.js';

/** Dependency edges stored on state. Missing collection (pre-v2 state) reads as empty. */
function edgesOf(state) {
  return state.dependencies ?? [];
}

function findTaskIn(tasks, id) {
  return tasks.find((t) => t.id === id);
}

function findEdge(edges, taskId, dependsOnTaskId) {
  return edges.find((e) => e.taskId === taskId && e.dependsOnTaskId === dependsOnTaskId);
}

/**
 * Order Task ids by ascending (createdAt, id). An id with no Task record sorts last.
 * Used for every traversal so cycle results do not depend on array insertion order.
 */
function taskOrder(state) {
  const createdAt = new Map(state.tasks.map((t) => [t.id, t.createdAt]));
  return (a, b) => {
    const ca = createdAt.get(a) ?? Infinity;
    const cb = createdAt.get(b) ?? Infinity;
    if (ca !== cb) return ca < cb ? -1 : 1;
    if (a === b) return 0;
    return a < b ? -1 : 1;
  };
}

/** Map each dependent Task id to its prerequisite ids, each list in traversal order. */
function prerequisiteIndex(edges, order) {
  const index = new Map();
  for (const e of edges) {
    if (!index.has(e.taskId)) index.set(e.taskId, []);
    index.get(e.taskId).push(e.dependsOnTaskId);
  }
  for (const list of index.values()) list.sort(order);
  return index;
}

/**
 * Find a Dependency_Cycle among the stored edges with a deterministic three-colour DFS.
 * Start nodes and neighbours are visited in (createdAt, id) order, so the first back edge
 * gives the same cycle every time. Returns the closing path in dependency order, with the
 * first id repeated at the end (e.g. ['A', 'B', 'A']), or null when no cycle exists.
 */
export function findDependencyCycle(state) {
  const edges = edgesOf(state);
  const order = taskOrder(state);
  const prerequisites = prerequisiteIndex(edges, order);
  const nodes = [
    ...new Set([...state.tasks.map((t) => t.id), ...edges.flatMap((e) => [e.taskId, e.dependsOnTaskId])]),
  ].sort(order);

  const WHITE = 0;
  const GREY = 1;
  const BLACK = 2;
  const colour = new Map();
  const onPath = [];

  const visit = (id) => {
    colour.set(id, GREY);
    onPath.push(id);
    for (const next of prerequisites.get(id) ?? []) {
      const c = colour.get(next) ?? WHITE;
      if (c === GREY) return [...onPath.slice(onPath.indexOf(next)), next];
      if (c === WHITE) {
        const found = visit(next);
        if (found) return found;
      }
    }
    onPath.pop();
    colour.set(id, BLACK);
    return null;
  };

  for (const id of nodes) {
    if ((colour.get(id) ?? WHITE) === WHITE) {
      const found = visit(id);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Check whether adding `taskId` depends on `dependsOnTaskId` would close a cycle.
 * Searches depth-first from `dependsOnTaskId` over stored prerequisite edges. If the search
 * reaches `taskId`, returns the path taskId -> dependsOnTaskId -> ... -> taskId. Otherwise null.
 */
export function wouldCreateCycle(state, taskId, dependsOnTaskId) {
  const prerequisites = prerequisiteIndex(edgesOf(state), taskOrder(state));
  const visited = new Set();
  const path = [];

  const reach = (id) => {
    if (id === taskId) return true;
    if (visited.has(id)) return false;
    visited.add(id);
    path.push(id);
    for (const next of prerequisites.get(id) ?? []) {
      if (reach(next)) return true;
    }
    path.pop();
    return false;
  };

  if (reach(dependsOnTaskId)) return [taskId, ...path, taskId];
  return null;
}

/**
 * Build the `dependency_cycle` error for a cycle path. The message names the Tasks in path order,
 * e.g. "Dependency cycle: Ship API -> Write tests -> Ship API". `code` is 'validation' for
 * addDependency and 'conflict' for plan reads. `field` is optional and is set on write errors.
 */
export function cycleError(state, cycle, code, field) {
  const titles = new Map(state.tasks.map((t) => [t.id, t.title]));
  const message = `Dependency cycle: ${cycle.map((id) => titles.get(id) ?? id).join(' -> ')}`;
  return new DomainError(code, message, { field, reason: 'dependency_cycle', cycle: [...cycle] });
}

/**
 * Add a Dependency: `taskId` waits until `dependsOnTaskId` is Done.
 * Checks run in this order, before any state change:
 *   not_found -> dependency_self -> task_done -> dependency_exists -> dependency_cycle.
 * Returns the stored edge as `result`.
 */
export function addDependency(state, taskId, dependsOnTaskId, ctx) {
  const task = findTaskIn(state.tasks, taskId);
  const prerequisite = findTaskIn(state.tasks, dependsOnTaskId);
  if (!task) throw notFound('Task not found', 'taskId');
  if (!prerequisite) throw notFound('Prerequisite task not found', 'dependsOnTaskId');

  if (dependsOnTaskId === taskId) {
    throw validationError('dependsOnTaskId', 'A task cannot depend on itself', 'dependency_self');
  }
  if (task.status === 'Done') {
    throw conflict('task_done', 'A Done task cannot gain a dependency');
  }
  if (findEdge(edgesOf(state), taskId, dependsOnTaskId)) {
    throw conflict('dependency_exists', 'This dependency already exists');
  }
  const cycle = wouldCreateCycle(state, taskId, dependsOnTaskId);
  if (cycle) throw cycleError(state, cycle, 'validation', 'dependsOnTaskId');

  const next = cloneState(state);
  if (!Array.isArray(next.dependencies)) next.dependencies = [];
  const dependent = findTaskIn(next.tasks, taskId);
  const prereq = findTaskIn(next.tasks, dependsOnTaskId);

  const id = ctx.newId();
  const event = recordEvent(next, ctx, {
    type: 'dependency_added',
    taskId: dependent.id,
    taskTitle: dependent.title,
    agentId: dependent.assigneeId,
    summary: `Depends on: ${prereq.title}`,
    meta: { dependsOnTaskId },
  });
  const edge = {
    id,
    taskId,
    dependsOnTaskId,
    createdAt: ctx.now(),
    seq: event.seq,
  };
  next.dependencies.push(edge);
  return { state: next, events: [event], result: edge };
}

/**
 * Remove a Dependency. Missing edge -> not_found. Never checks for cycles,
 * so removal always succeeds when the edge exists (Requirement 15.5).
 */
export function removeDependency(state, taskId, dependsOnTaskId, ctx) {
  if (!findEdge(edgesOf(state), taskId, dependsOnTaskId)) {
    throw notFound('Dependency not found', 'dependsOnTaskId');
  }

  const next = cloneState(state);
  const dependent = findTaskIn(next.tasks, taskId);
  const prereq = findTaskIn(next.tasks, dependsOnTaskId);
  next.dependencies = edgesOf(next).filter(
    (e) => !(e.taskId === taskId && e.dependsOnTaskId === dependsOnTaskId),
  );

  const event = recordEvent(next, ctx, {
    type: 'dependency_removed',
    taskId,
    taskTitle: dependent?.title ?? '',
    agentId: dependent?.assigneeId ?? null,
    summary: `No longer depends on: ${prereq?.title ?? dependsOnTaskId}`,
    meta: { dependsOnTaskId },
  });
  return { state: next, events: [event], result: undefined };
}
