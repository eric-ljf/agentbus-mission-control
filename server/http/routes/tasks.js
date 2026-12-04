import { Router } from 'express';
import {
  buildTaskHistory,
  handoffsFor,
  latestVerdict,
  verdictsFor,
} from '../../domain/activity.js';
import { notFound } from '../../domain/errors.js';
import { detectGitStatus, worktreeStatusFor } from '../../domain/git-status.js';
import { setAssignee } from '../../domain/handoffs.js';
import { addProgressNote, clearAttention, submitVerdict } from '../../domain/review.js';
import { changeStatus, createTask, deleteTask, updateTask } from '../../domain/tasks.js';

/** Newest first by (at, seq). Same order the verdict list uses. */
const newestFirst = (a, b) => b.at - a.at || b.seq - a.seq;

/**
 * Body of GET /api/tasks/:id. Keeps the existing keys (task, handoffs, verdicts, history) and
 * adds prerequisites, dependents and recoveries. The Task carries phase and worktree from its
 * record, plus worktreeStatus and latestVerdict. Each handoff carries `context`, or null when the
 * handoff was stored before Handoff_Context existed.
 */
function taskDetail(state, task, gitStatus) {
  const tasksById = new Map(state.tasks.map((t) => [t.id, t]));
  const edges = state.dependencies ?? [];
  const summary = (t) => ({ taskId: t.id, title: t.title, status: t.status });

  const prerequisites = edges
    .filter((e) => e.taskId === task.id)
    .map((e) => tasksById.get(e.dependsOnTaskId))
    .filter(Boolean)
    .map(summary);
  const dependents = edges
    .filter((e) => e.dependsOnTaskId === task.id)
    .map((e) => tasksById.get(e.taskId))
    .filter(Boolean)
    .map(summary);
  const recoveries = (state.recoveries ?? [])
    .filter((rec) => rec.taskId === task.id)
    .sort(newestFirst);

  return {
    task: {
      ...task,
      latestVerdict: latestVerdict(state, task.id),
      worktreeStatus: worktreeStatusFor(task, gitStatus),
    },
    prerequisites,
    dependents,
    recoveries,
    handoffs: handoffsFor(state, task.id).map((h) => ({ ...h, context: h.context ?? null })),
    verdicts: verdictsFor(state, task.id),
    history: buildTaskHistory(state, task.id),
  };
}

export function tasksRoutes({ store, sse, ctx, projectRoot = process.cwd() }) {
  const r = Router();

  /** Run a domain op, then signal tasks (+ activity when the op records events). */
  async function mutate(op, { activity = true } = {}) {
    const result = await store.run(op);
    sse.broadcast('tasks', ...(activity ? ['activity'] : []));
    return result;
  }

  r.get('/tasks', (req, res) => {
    const state = store.getState();
    res.json(state.tasks.map((t) => ({ ...t, latestVerdict: latestVerdict(state, t.id) })));
  });

  r.post('/tasks', async (req, res) => {
    const task = await mutate((s) => createTask(s, req.body, ctx));
    res.status(201).json(task);
  });

  r.get('/tasks/:id', (req, res) => {
    const state = store.getState();
    const task = state.tasks.find((t) => t.id === req.params.id);
    if (!task) throw notFound('Task not found', 'id');
    // Read-only Git detection, run once for this request.
    const gitStatus = detectGitStatus(projectRoot);
    res.json(taskDetail(state, task, gitStatus));
  });

  r.patch('/tasks/:id', async (req, res) => {
    const { title, description, priority } = req.body ?? {};
    const patch = {};
    if (title !== undefined) patch.title = title;
    if (description !== undefined) patch.description = description;
    if (priority !== undefined) patch.priority = priority;
    res.json(await mutate((s) => updateTask(s, req.params.id, patch, ctx)));
  });

  r.delete('/tasks/:id', async (req, res) => {
    await mutate((s) => deleteTask(s, req.params.id, ctx));
    res.status(204).end();
  });

  r.post('/tasks/:id/status', async (req, res) => {
    const { status, reviewerId } = req.body ?? {};
    res.json(await mutate((s) => changeStatus(s, req.params.id, status, { reviewerId }, ctx)));
  });

  r.post('/tasks/:id/assignee', async (req, res) => {
    const { agentId, note } = req.body ?? {};
    res.json(await mutate((s) => setAssignee(s, req.params.id, agentId ?? null, note, ctx)));
  });

  r.post('/tasks/:id/verdict', async (req, res) => {
    const verdict = await mutate((s) => submitVerdict(s, req.params.id, req.body, ctx));
    res.status(201).json(verdict);
  });

  r.post('/tasks/:id/attention/clear', async (req, res) => {
    res.json(await mutate((s) => clearAttention(s, req.params.id, ctx), { activity: false }));
  });

  r.post('/tasks/:id/notes', async (req, res) => {
    const note = await mutate((s) =>
      addProgressNote(s, req.params.id, req.body?.text, null, ctx),
    );
    res.status(201).json(note);
  });

  return r;
}
