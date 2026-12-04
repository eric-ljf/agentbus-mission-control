import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileStore } from '../store/fileStore.js';
import { createApp } from './router.js';

/**
 * supertest API tests for the coordination routes: dependencies, plan, task detail, timeline,
 * activity filter, recovery, phase, worktree, Git status and skills, plus SSE signals.
 * Each test builds its own app over a temporary data file and project folder, both removed in
 * afterEach. The clock and ids are fixed, and the SSE hub records broadcasts without writing
 * to any client.
 */

const FIXED_NOW = 1700000000000;
const TEMP_IS_INSIDE_REPO = hasGitAncestor(os.tmpdir());

const RECOVERY_BODY = Object.freeze({
  failure: 'Build step failed',
  attempted: 'Re-ran the build',
  nextAction: 'retry',
  safeNextAction: 'Re-run npm test in the worktree',
});

let dataDir;
let filePath;
let projectRoot;
let store;
let app;
let broadcasts;

function hasGitAncestor(start) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return true;
    const parent = path.dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

function makeCtx() {
  let counter = 0;
  return { now: () => FIXED_NOW, newId: () => `id-${++counter}` };
}

function buildApp() {
  broadcasts = [];
  const sse = {
    handler: (req, res) => res.status(200).end(),
    broadcast: (...kinds) => {
      broadcasts.push(kinds);
    },
    notify: () => {},
    close: () => {},
    clientCount: () => 0,
  };
  const simulator = { isEnabled: () => false, setEnabled: async () => {} };
  store = createFileStore({ filePath });
  store.load();
  app = createApp({ store, simulator, sse, ctx: makeCtx(), projectRoot });
}

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentbus-api-'));
  filePath = path.join(dataDir, 'agentbus.json');
  projectRoot = path.join(dataDir, 'project');
  fs.mkdirSync(projectRoot);
  buildApp();
});

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const api = () => request(app);
const stateSnapshot = () => store.getState();
const eventsOf = (type) => store.getState().events.filter((e) => e.type === type);
const edge = (taskId, dependsOnTaskId, seq) => ({
  id: `edge-${taskId}-${dependsOnTaskId}`,
  taskId,
  dependsOnTaskId,
  createdAt: FIXED_NOW,
  seq,
});

/** Replace the stored Dependencies directly, bypassing the routes (used for stored-cycle cases). */
async function storeDependencies(edges) {
  await store.run((s) => ({ state: { ...s, dependencies: edges }, events: [], result: undefined }));
}

async function addTask(fields = {}) {
  const res = await api()
    .post('/api/tasks')
    .send({ title: 'Task', priority: 'Medium', assigneeId: 'rumi', ...fields });
  expect(res.status).toBe(201);
  return res.body;
}

async function setStatus(id, status, extra = {}) {
  const res = await api().post(`/api/tasks/${id}/status`).send({ status, ...extra });
  expect(res.status).toBe(200);
  return res.body;
}

async function addDependency(taskId, dependsOnTaskId) {
  const res = await api().post(`/api/tasks/${taskId}/dependencies`).send({ dependsOnTaskId });
  expect(res.status).toBe(201);
  return res.body;
}

function postRecovery(id, fields = {}) {
  return api().post(`/api/tasks/${id}/recovery`).send({ ...RECOVERY_BODY, ...fields });
}

async function completeTask(id) {
  await setStatus(id, 'In Progress');
  await setStatus(id, 'In Review', { reviewerId: 'hermes' });
  const res = await api()
    .post(`/api/tasks/${id}/verdict`)
    .send({ verdict: 'Approved', reviewerId: 'hermes', comment: 'Verified' });
  expect(res.status).toBe(201);
}

function writeGitHead(root, content) {
  const gitDir = path.join(root, '.git');
  fs.mkdirSync(gitDir, { recursive: true });
  fs.writeFileSync(path.join(gitDir, 'HEAD'), content, 'utf8');
}

/** Run one mutation and assert it sent exactly one `tasks` + `activity` signal. */
async function expectSignal(run) {
  const before = broadcasts.length;
  const result = await run();
  expect(broadcasts.length).toBe(before + 1);
  expect(broadcasts.at(-1)).toEqual(['tasks', 'activity']);
  return result;
}

describe('POST and DELETE /api/tasks/:id/dependencies', () => {
  it('adds a dependency with 201, records dependency_added, and sends tasks and activity signals', async () => {
    const prerequisite = await addTask({ title: 'Write tests' });
    const dependent = await addTask({ title: 'Ship API' });
    broadcasts.splice(0);

    const res = await api()
      .post(`/api/tasks/${dependent.id}/dependencies`)
      .send({ dependsOnTaskId: prerequisite.id });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      taskId: dependent.id,
      dependsOnTaskId: prerequisite.id,
      createdAt: FIXED_NOW,
    });
    expect(store.getState().dependencies).toEqual([res.body]);
    const added = eventsOf('dependency_added');
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      taskId: dependent.id,
      meta: { dependsOnTaskId: prerequisite.id },
    });
    expect(added[0].seq).toBe(res.body.seq);
    expect(broadcasts).toEqual([['tasks', 'activity']]);
  });

  it('removes a dependency with 204, then returns 404 on a second delete with no change and no signal', async () => {
    const prerequisite = await addTask({ title: 'Write tests' });
    const dependent = await addTask({ title: 'Ship API' });
    await addDependency(dependent.id, prerequisite.id);
    broadcasts.splice(0);

    const removed = await api().delete(
      `/api/tasks/${dependent.id}/dependencies/${prerequisite.id}`,
    );
    expect(removed.status).toBe(204);
    expect(removed.text).toBe('');
    expect(store.getState().dependencies).toEqual([]);
    expect(eventsOf('dependency_removed')).toHaveLength(1);
    expect(broadcasts).toEqual([['tasks', 'activity']]);

    broadcasts.splice(0);
    const before = stateSnapshot();
    const again = await api().delete(
      `/api/tasks/${dependent.id}/dependencies/${prerequisite.id}`,
    );
    expect(again.status).toBe(404);
    expect(again.body.error).toMatchObject({ code: 'not_found', field: 'dependsOnTaskId' });
    expect(stateSnapshot()).toEqual(before);
    expect(broadcasts).toEqual([]);
  });

  it('rejects a self dependency with 400 naming dependsOnTaskId and reason dependency_self', async () => {
    const task = await addTask({ title: 'Solo' });
    broadcasts.splice(0);
    const before = stateSnapshot();

    const res = await api()
      .post(`/api/tasks/${task.id}/dependencies`)
      .send({ dependsOnTaskId: task.id });

    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({
      code: 'validation',
      message: 'A task cannot depend on itself',
      field: 'dependsOnTaskId',
      reason: 'dependency_self',
    });
    expect(stateSnapshot()).toEqual(before);
    expect(broadcasts).toEqual([]);
  });

  it('returns 404 when the dependent or the prerequisite Task does not exist, with no change', async () => {
    const existing = await addTask();
    broadcasts.splice(0);
    const before = stateSnapshot();

    const missingDependent = await api()
      .post('/api/tasks/no-such-task/dependencies')
      .send({ dependsOnTaskId: existing.id });
    expect(missingDependent.status).toBe(404);
    expect(missingDependent.body.error).toMatchObject({ code: 'not_found', field: 'taskId' });

    const missingPrerequisite = await api()
      .post(`/api/tasks/${existing.id}/dependencies`)
      .send({ dependsOnTaskId: 'no-such-task' });
    expect(missingPrerequisite.status).toBe(404);
    expect(missingPrerequisite.body.error).toMatchObject({
      code: 'not_found',
      field: 'dependsOnTaskId',
    });

    expect(stateSnapshot()).toEqual(before);
    expect(broadcasts).toEqual([]);
  });

  it('rejects a dependency for a Done Task with 409 task_done', async () => {
    const prerequisite = await addTask({ title: 'Prerequisite' });
    const finished = await addTask({ title: 'Finished' });
    await completeTask(finished.id);
    broadcasts.splice(0);
    const before = stateSnapshot();

    const res = await api()
      .post(`/api/tasks/${finished.id}/dependencies`)
      .send({ dependsOnTaskId: prerequisite.id });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'conflict', reason: 'task_done' });
    expect(stateSnapshot()).toEqual(before);
    expect(broadcasts).toEqual([]);
  });

  it('rejects a repeated dependency with 409 dependency_exists', async () => {
    const prerequisite = await addTask({ title: 'Prerequisite' });
    const dependent = await addTask({ title: 'Dependent' });
    await addDependency(dependent.id, prerequisite.id);
    broadcasts.splice(0);
    const before = stateSnapshot();

    const res = await api()
      .post(`/api/tasks/${dependent.id}/dependencies`)
      .send({ dependsOnTaskId: prerequisite.id });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'conflict', reason: 'dependency_exists' });
    expect(stateSnapshot()).toEqual(before);
    expect(broadcasts).toEqual([]);
  });

  it('rejects a Dependency_Cycle with 400, the cycle path, and a titled message', async () => {
    const writeTests = await addTask({ title: 'Write tests' });
    const shipApi = await addTask({ title: 'Ship API' });
    await addDependency(writeTests.id, shipApi.id);
    broadcasts.splice(0);
    const before = stateSnapshot();

    const res = await api()
      .post(`/api/tasks/${shipApi.id}/dependencies`)
      .send({ dependsOnTaskId: writeTests.id });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: {
        code: 'validation',
        message: 'Dependency cycle: Ship API -> Write tests -> Ship API',
        field: 'dependsOnTaskId',
        reason: 'dependency_cycle',
        cycle: [shipApi.id, writeTests.id, shipApi.id],
      },
    });
    expect(stateSnapshot()).toEqual(before);
    expect(eventsOf('dependency_added')).toHaveLength(1);
    expect(broadcasts).toEqual([]);
  });

  it.each([
    ['is missing', undefined, 'required'],
    ['is null', { dependsOnTaskId: null }, 'required'],
    ['is blank', { dependsOnTaskId: '   ' }, 'required'],
    ['is not text', { dependsOnTaskId: 42 }, 'invalid'],
  ])('returns 400 naming dependsOnTaskId when the value %s', async (_label, body, reason) => {
    const task = await addTask();
    broadcasts.splice(0);
    const before = stateSnapshot();

    const req = api().post(`/api/tasks/${task.id}/dependencies`);
    const res = await (body === undefined ? req : req.send(body));

    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'validation', field: 'dependsOnTaskId', reason });
    expect(stateSnapshot()).toEqual(before);
    expect(broadcasts).toEqual([]);
  });

  it('accepts removing a Dependency while the stored Dependencies contain a cycle', async () => {
    const a = await addTask({ title: 'Alpha' });
    const b = await addTask({ title: 'Beta' });
    await storeDependencies([edge(a.id, b.id, 1), edge(b.id, a.id, 2)]);

    const removed = await api().delete(`/api/tasks/${b.id}/dependencies/${a.id}`);

    expect(removed.status).toBe(204);
    expect(store.getState().dependencies).toEqual([edge(a.id, b.id, 1)]);
    const plan = await api().get('/api/plan');
    expect(plan.status).toBe(200);
  });
});

describe('GET /api/plan', () => {
  it('returns waves in index order with readiness, reasons and prerequisites, and sends no signal', async () => {
    const first = await addTask({ title: 'Write tests' });
    const second = await addTask({ title: 'Ship API' });
    await addDependency(second.id, first.id);
    broadcasts.splice(0);

    const res = await api().get('/api/plan');

    expect(res.status).toBe(200);
    expect(res.body.waves.map((wave) => wave.index)).toEqual([0, 1]);
    expect(res.body.waves[0].tasks).toEqual([
      expect.objectContaining({
        id: first.id,
        status: 'Queued',
        readiness: 'ready',
        reason: null,
        assigneeName: 'Rumi',
      }),
    ]);
    expect(res.body.waves[1].tasks).toEqual([
      expect.objectContaining({
        id: second.id,
        readiness: 'waiting',
        reason: 'waiting_on',
        prerequisites: [{ taskId: first.id, title: 'Write tests', status: 'Queued' }],
      }),
    ]);
    expect(res.body.hud.counts).toMatchObject({ ready: 1, waiting: 1 });
    expect(broadcasts).toEqual([]);
  });

  it('returns no waves when no unfinished Task exists', async () => {
    const res = await api().get('/api/plan');

    expect(res.status).toBe(200);
    expect(res.body.waves).toEqual([]);
    expect(res.body.hud.currentWave).toBeNull();
  });

  it('returns 409 dependency_cycle with the cycle and no waves for a stored cycle, and sends no signal', async () => {
    const a = await addTask({ title: 'Write tests' });
    const b = await addTask({ title: 'Ship API' });
    await storeDependencies([edge(a.id, b.id, 1), edge(b.id, a.id, 2)]);
    broadcasts.splice(0);

    const res = await api().get('/api/plan');

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'conflict', reason: 'dependency_cycle' });
    expect(res.body.error.message).toMatch(/^Dependency cycle: /);
    const { cycle } = res.body.error;
    expect(cycle).toHaveLength(3);
    expect(cycle[0]).toBe(cycle[2]);
    expect(new Set(cycle)).toEqual(new Set([a.id, b.id]));
    expect(res.body.waves).toBeUndefined();
    expect(res.body.hud).toBeUndefined();
    expect(broadcasts).toEqual([]);
  });
});

describe('GET /api/tasks/:id', () => {
  it('returns prerequisites, dependents, recoveries and handoff context, with worktreeStatus not_configured', async () => {
    const prerequisite = await addTask({ title: 'Prereq' });
    const main = await addTask({ title: 'Main' });
    await addDependency(main.id, prerequisite.id);
    await setStatus(main.id, 'In Progress');
    const recovery = await postRecovery(main.id);
    expect(recovery.status).toBe(201);
    const handoff = await api()
      .post(`/api/tasks/${main.id}/assignee`)
      .send({ agentId: 'hermes', note: 'Take over the build' });
    expect(handoff.status).toBe(200);

    const res = await api().get(`/api/tasks/${main.id}`);

    expect(res.status).toBe(200);
    expect(res.body.task).toMatchObject({
      id: main.id,
      status: 'In Progress',
      assigneeId: 'hermes',
      phase: 'Recovering',
      worktree: null,
      worktreeStatus: { status: 'not_configured', pathExists: null },
    });
    expect(res.body.prerequisites).toEqual([
      { taskId: prerequisite.id, title: 'Prereq', status: 'Queued' },
    ]);
    expect(res.body.dependents).toEqual([]);
    expect(res.body.recoveries).toEqual([recovery.body]);
    expect(res.body.handoffs).toHaveLength(1);
    expect(res.body.handoffs[0]).toMatchObject({ toAgentId: 'hermes', note: 'Take over the build' });
    expect(res.body.handoffs[0].context).toEqual({
      unmetPrerequisites: [{ taskId: prerequisite.id, title: 'Prereq', status: 'Queued' }],
      latestRecovery: expect.objectContaining({
        failure: RECOVERY_BODY.failure,
        nextAction: 'retry',
        safeNextAction: RECOVERY_BODY.safeNextAction,
      }),
    });

    const prereqDetail = await api().get(`/api/tasks/${prerequisite.id}`);
    expect(prereqDetail.body.dependents).toEqual([
      { taskId: main.id, title: 'Main', status: 'In Progress' },
    ]);
  });
});

describe('GET /api/tasks/:id/timeline and GET /api/activity', () => {
  it('returns the Coordination_Timeline in ascending order with taskExists true', async () => {
    const prerequisite = await addTask({ title: 'Prerequisite' });
    const task = await addTask({ title: 'Main task' });
    await setStatus(task.id, 'In Progress');
    await addDependency(task.id, prerequisite.id);
    await api()
      .put(`/api/tasks/${task.id}/worktree`)
      .send({ path: path.join(dataDir, 'wt'), branch: 'main' });
    broadcasts.splice(0);

    const res = await api().get(`/api/tasks/${task.id}/timeline`);

    expect(res.status).toBe(200);
    expect(res.body.taskExists).toBe(true);
    expect(res.body.items.map((e) => e.type)).toEqual([
      'task_created',
      'status_changed',
      'dependency_added',
      'worktree_updated',
    ]);
    const seqs = res.body.items.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
    expect(res.body.items.every((e) => e.taskId === task.id && e.taskExists === true)).toBe(true);
    expect(broadcasts).toEqual([]);
  });

  it('keeps the timeline of a deleted Task with taskExists false, and returns 404 when no Task or event matches', async () => {
    const task = await addTask({ title: 'Doomed' });
    await setStatus(task.id, 'In Progress');
    const before = await api().get(`/api/tasks/${task.id}/timeline`);

    const deleted = await api().delete(`/api/tasks/${task.id}`);
    expect(deleted.status).toBe(204);

    const after = await api().get(`/api/tasks/${task.id}/timeline`);
    expect(after.status).toBe(200);
    expect(after.body.taskExists).toBe(false);
    expect(after.body.items.map((e) => e.type)).toEqual([
      ...before.body.items.map((e) => e.type),
      'task_deleted',
    ]);
    expect(after.body.items.every((e) => e.taskExists === false)).toBe(true);

    const unknown = await api().get('/api/tasks/no-such-task/timeline');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('not_found');
  });

  it('filters GET /api/activity by taskId, and by taskId with type together', async () => {
    const alpha = await addTask({ title: 'Alpha' });
    const beta = await addTask({ title: 'Beta' });
    await setStatus(alpha.id, 'In Progress');
    await addDependency(beta.id, alpha.id);

    const byTask = await api().get(`/api/activity?taskId=${alpha.id}`);

    expect(byTask.status).toBe(200);
    expect(byTask.body.items.map((e) => e.type).sort()).toEqual([
      'status_changed',
      'task_created',
    ]);
    expect(byTask.body.items.every((e) => e.taskId === alpha.id && e.taskExists === true)).toBe(
      true,
    );

    const combined = await api().get(`/api/activity?taskId=${alpha.id}&type=status_changed`);
    expect(combined.body.items.map((e) => e.type)).toEqual(['status_changed']);

    const none = await api().get(`/api/activity?taskId=${beta.id}&type=status_changed`);
    expect(none.body.items).toEqual([]);
  });
});

describe('POST /api/tasks/:id/recovery', () => {
  it('stores a Recovery_Record with 201 for an In Progress Task, sets phase Recovering, and keeps status, assignee and verdicts', async () => {
    const task = await addTask({ title: 'Flaky build' });
    await setStatus(task.id, 'In Progress');
    const before = stateSnapshot();
    broadcasts.splice(0);

    const res = await postRecovery(task.id);

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ taskId: task.id, ...RECOVERY_BODY, phaseBefore: 'Executing' });
    const after = stateSnapshot();
    expect(after.tasks.find((t) => t.id === task.id)).toMatchObject({
      status: 'In Progress',
      assigneeId: 'rumi',
      phase: 'Recovering',
    });
    expect(after.verdicts).toEqual(before.verdicts);
    expect(after.recoveries).toEqual([res.body]);
    const recorded = eventsOf('recovery_recorded');
    expect(recorded).toHaveLength(1);
    expect(recorded[0].meta).toEqual({ from: 'Executing', to: 'Recovering' });
    expect(broadcasts).toEqual([['tasks', 'activity']]);
  });

  it('accepts a Blocked Task and leaves its status unchanged', async () => {
    const task = await addTask();
    await setStatus(task.id, 'In Progress');
    await setStatus(task.id, 'Blocked');

    const res = await postRecovery(task.id);

    expect(res.status).toBe(201);
    expect(store.getState().tasks.find((t) => t.id === task.id)).toMatchObject({
      status: 'Blocked',
      phase: 'Recovering',
    });
  });

  it.each([
    ['Queued', async () => {}],
    [
      'In Review',
      async (id) => {
        await setStatus(id, 'In Progress');
        await setStatus(id, 'In Review', { reviewerId: 'hermes' });
      },
    ],
    ['Done', (id) => completeTask(id)],
  ])('returns 409 not_recoverable for a %s Task and changes nothing', async (status, reach) => {
    const task = await addTask();
    await reach(task.id);
    expect(store.getState().tasks.find((t) => t.id === task.id).status).toBe(status);
    const before = stateSnapshot();
    broadcasts.splice(0);

    const res = await postRecovery(task.id);

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'conflict', reason: 'not_recoverable' });
    expect(stateSnapshot()).toEqual(before);
    expect(eventsOf('recovery_recorded')).toHaveLength(0);
    expect(broadcasts).toEqual([]);
  });

  it.each([
    ['failure', { failure: '' }],
    ['failure', { failure: 'x'.repeat(501) }],
    ['attempted', { attempted: '   ' }],
    ['attempted', { attempted: 'y'.repeat(501) }],
    ['nextAction', { nextAction: 'pause' }],
    ['nextAction', { nextAction: undefined }],
    ['safeNextAction', { safeNextAction: '' }],
    ['safeNextAction', { safeNextAction: 'z'.repeat(281) }],
  ])('returns 400 naming %s for an invalid value and changes nothing', async (field, override) => {
    const task = await addTask();
    await setStatus(task.id, 'In Progress');
    const before = stateSnapshot();
    broadcasts.splice(0);

    const res = await postRecovery(task.id, override);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'validation', field });
    expect(stateSnapshot()).toEqual(before);
    expect(eventsOf('recovery_recorded')).toHaveLength(0);
    expect(broadcasts).toEqual([]);
  });
});

describe('POST /api/tasks/:id/phase', () => {
  it('sets a permitted phase with 200 and records phase_changed with previous and new phase', async () => {
    const task = await addTask();
    await setStatus(task.id, 'In Progress');
    broadcasts.splice(0);

    const res = await api().post(`/api/tasks/${task.id}/phase`).send({ phase: 'Verifying' });

    expect(res.status).toBe(200);
    expect(res.body.phase).toBe('Verifying');
    const changed = eventsOf('phase_changed');
    expect(changed).toHaveLength(1);
    expect(changed[0].meta).toEqual({ from: 'Executing', to: 'Verifying' });
    expect(broadcasts).toEqual([['tasks', 'activity']]);
  });

  it.each([
    ['In Progress', 'Planned'],
    ['Queued', 'Executing'],
  ])(
    'returns 409 phase_status_mismatch for a %s Task set to %s, with no event',
    async (status, phase) => {
      const task = await addTask();
      if (status === 'In Progress') await setStatus(task.id, 'In Progress');
      const before = stateSnapshot();
      broadcasts.splice(0);

      const res = await api().post(`/api/tasks/${task.id}/phase`).send({ phase });

      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: 'conflict',
        reason: 'phase_status_mismatch',
        field: 'phase',
      });
      expect(stateSnapshot()).toEqual(before);
      expect(eventsOf('phase_changed')).toHaveLength(0);
      expect(broadcasts).toEqual([]);
    },
  );
});

describe('PUT and DELETE /api/tasks/:id/worktree', () => {
  it('stores valid metadata with 200, then clears it with 200 and leaves the folder in place', async () => {
    const task = await addTask();
    const worktreeDir = path.join(dataDir, 'worktrees', 'api-tests');
    fs.mkdirSync(worktreeDir, { recursive: true });
    broadcasts.splice(0);

    const put = await api()
      .put(`/api/tasks/${task.id}/worktree`)
      .send({ path: worktreeDir, branch: 'feature/api-tests' });
    expect(put.status).toBe(200);
    expect(put.body.worktree).toEqual({ path: worktreeDir, branch: 'feature/api-tests' });
    expect(eventsOf('worktree_updated')).toHaveLength(1);
    expect(broadcasts).toEqual([['tasks', 'activity']]);

    broadcasts.splice(0);
    const cleared = await api().delete(`/api/tasks/${task.id}/worktree`);
    expect(cleared.status).toBe(200);
    expect(cleared.body.worktree).toBeNull();
    const updates = eventsOf('worktree_updated');
    expect(updates).toHaveLength(2);
    expect(updates[1].meta).toEqual({ path: null, branch: null });
    expect(broadcasts).toEqual([['tasks', 'activity']]);
    expect(fs.existsSync(worktreeDir)).toBe(true);
  });

  it.each([
    ['path', { path: '   ', branch: 'main' }, 'required'],
    ['path', { path: 'C:\\repo\u0007', branch: 'main' }, 'invalid'],
    ['path', { path: 'p'.repeat(261), branch: 'main' }, 'too_long'],
    ['branch', { path: 'C:\\repo', branch: 'feature branch' }, 'invalid'],
    ['branch', { path: 'C:\\repo', branch: '-main' }, 'invalid'],
    ['branch', { path: 'C:\\repo', branch: 'a..b' }, 'invalid'],
    ['branch', { path: 'C:\\repo', branch: 'b'.repeat(121) }, 'too_long'],
  ])('returns 400 naming %s for an invalid value and stores nothing', async (field, body, reason) => {
    const task = await addTask();
    const before = stateSnapshot();
    broadcasts.splice(0);

    const res = await api().put(`/api/tasks/${task.id}/worktree`).send(body);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'validation', field, reason });
    expect(stateSnapshot()).toEqual(before);
    expect(eventsOf('worktree_updated')).toHaveLength(0);
    expect(broadcasts).toEqual([]);
  });

  it('reports worktreeStatus recorded with pathExists when the injected project folder is a Git repository', async () => {
    writeGitHead(projectRoot, 'ref: refs/heads/main\n');
    const task = await addTask();
    const present = path.join(projectRoot, 'wt-present');
    const missing = path.join(projectRoot, 'wt-missing');
    fs.mkdirSync(present);

    await api().put(`/api/tasks/${task.id}/worktree`).send({ path: present, branch: 'main' });
    const existing = await api().get(`/api/tasks/${task.id}`);
    expect(existing.body.task.worktreeStatus).toEqual({ status: 'recorded', pathExists: true });

    await api().put(`/api/tasks/${task.id}/worktree`).send({ path: missing, branch: 'main' });
    const absent = await api().get(`/api/tasks/${task.id}`);
    expect(absent.body.task.worktreeStatus).toEqual({ status: 'recorded', pathExists: false });
  });

  it.skipIf(TEMP_IS_INSIDE_REPO)(
    'reports worktreeStatus unavailable when no Git repository is found',
    async () => {
      const task = await addTask();
      const present = path.join(projectRoot, 'wt-present');
      fs.mkdirSync(present);
      await api().put(`/api/tasks/${task.id}/worktree`).send({ path: present, branch: 'main' });

      const res = await api().get(`/api/tasks/${task.id}`);

      expect(res.body.task.worktreeStatus).toEqual({ status: 'unavailable', pathExists: null });
    },
  );
});

describe('GET /api/workspace/git', () => {
  it('reports available with the root and branch when the project folder has a Git HEAD', async () => {
    writeGitHead(projectRoot, 'ref: refs/heads/main\n');

    const res = await api().get('/api/workspace/git');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      state: 'available',
      root: projectRoot,
      branch: 'main',
      detached: false,
    });
    expect(broadcasts).toEqual([]);
  });

  it.skipIf(TEMP_IS_INSIDE_REPO)(
    'reports unavailable with a reason when no .git entry exists',
    async () => {
      const res = await api().get('/api/workspace/git');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ state: 'unavailable', reason: 'no_git_directory' });
    },
  );
});

describe('GET /api/skills', () => {
  it('returns an empty inventory with available false when .kiro/skills is missing', async () => {
    const res = await api().get('/api/skills');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ available: false, skills: [] });
  });

  it('lists fixture Skills with validity, mappings and reasons, sorted by name', async () => {
    const skillsRoot = path.join(projectRoot, '.kiro', 'skills');
    const writeSkill = (folder, text) => {
      fs.mkdirSync(path.join(skillsRoot, folder), { recursive: true });
      fs.writeFileSync(path.join(skillsRoot, folder, 'SKILL.md'), text, 'utf8');
    };
    writeSkill(
      'coordinate-task',
      [
        '---',
        'name: coordinate-task',
        'description: Move one Task through its lifecycle.',
        'kind: coordinate',
        'statuses: Queued, In Progress, In Review, Done',
        'phases: Planned, Executing, Reviewing, Completed',
        'activity: status_changed, verdict',
        'review_gate: Reviewer other than the assignee.',
        '---',
        '',
        '# coordinate-task',
        '',
      ].join('\n'),
    );
    writeSkill(
      'broken',
      ['---', 'name: other-name', 'kind: coordinate', '---', '', '# broken', ''].join('\n'),
    );

    const res = await api().get('/api/skills');

    expect(res.status).toBe(200);
    expect(res.body.available).toBe(true);
    expect(res.body.skills.map((s) => [s.name, s.valid, s.reason])).toEqual([
      ['broken', false, 'name_mismatch'],
      ['coordinate-task', true, null],
    ]);
    expect(res.body.skills[1]).toMatchObject({
      statuses: ['Queued', 'In Progress', 'In Review', 'Done'],
      phases: ['Planned', 'Executing', 'Reviewing', 'Completed'],
      activity: ['status_changed', 'verdict'],
      reviewGate: 'Reviewer other than the assignee.',
      path: '.kiro/skills/coordinate-task/SKILL.md',
    });
  });
});

describe('SSE change signals', () => {
  it('sends tasks and activity after each successful mutation', async () => {
    const a = await expectSignal(() => addTask({ title: 'Alpha' }));
    const b = await expectSignal(() => addTask({ title: 'Beta' }));
    await expectSignal(() => setStatus(a.id, 'In Progress'));
    await expectSignal(() =>
      api().post(`/api/tasks/${b.id}/assignee`).send({ agentId: 'hermes', note: 'Take over' }),
    );
    await expectSignal(() => addDependency(b.id, a.id));
    await expectSignal(() => api().delete(`/api/tasks/${b.id}/dependencies/${a.id}`));
    await expectSignal(() => addDependency(b.id, a.id));
    await expectSignal(() => postRecovery(a.id));
    await expectSignal(() =>
      api().post(`/api/tasks/${a.id}/phase`).send({ phase: 'Verifying' }),
    );
    await expectSignal(() =>
      api()
        .put(`/api/tasks/${a.id}/worktree`)
        .send({ path: path.join(dataDir, 'wt'), branch: 'main' }),
    );
    await expectSignal(() => api().delete(`/api/tasks/${a.id}/worktree`));
    await expectSignal(() => setStatus(a.id, 'In Review', { reviewerId: 'hermes' }));
    await expectSignal(() =>
      api()
        .post(`/api/tasks/${a.id}/verdict`)
        .send({ verdict: 'Approved', reviewerId: 'hermes', comment: 'Done' }),
    );
    await expectSignal(() => api().delete(`/api/tasks/${b.id}`));
  });

  it('sends no signal for reads', async () => {
    const task = await addTask();
    broadcasts.splice(0);

    for (const url of [
      '/api/tasks',
      `/api/tasks/${task.id}`,
      `/api/tasks/${task.id}/timeline`,
      '/api/activity',
      '/api/plan',
      '/api/workspace/git',
      '/api/skills',
    ]) {
      const res = await api().get(url);
      expect(res.status, url).toBe(200);
    }

    expect(broadcasts).toEqual([]);
  });
});
