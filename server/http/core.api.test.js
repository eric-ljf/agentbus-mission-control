// API tests for the original core rules: status transitions, the Review Gate, reviewer
// independence, the three-rejection cap, handoff notes and progress notes (tasks.md 5.4, 2.10).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REJECTION_CAP } from '../domain/review.js';
import { createFileStore } from '../store/fileStore.js';
import { createApp } from './router.js';

let dataDir;
let app;

function makeCtx() {
  let counter = 0;
  let clock = 1_700_000_000_000;
  return { now: () => (clock += 1000), newId: () => `id-${String(++counter).padStart(4, '0')}` };
}

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentbus-core-api-'));
  const store = createFileStore({ filePath: path.join(dataDir, 'agentbus.json') });
  store.load();
  app = createApp({
    store,
    simulator: { isEnabled: () => false, setEnabled: async () => {} },
    ctx: makeCtx(),
  });
});

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function newTask(fields = {}) {
  const res = await request(app)
    .post('/api/tasks')
    .send({ title: 'Write the report', priority: 'Medium', assigneeId: 'antigravity', ...fields });
  expect(res.status).toBe(201);
  return res.body;
}

const move = (id, status, reviewerId) =>
  request(app).post(`/api/tasks/${id}/status`).send({ status, reviewerId });
const verdict = (id, body) => request(app).post(`/api/tasks/${id}/verdict`).send(body);
const getTask = async (id) => (await request(app).get(`/api/tasks/${id}`)).body;
const eventCount = async () => (await request(app).get('/api/activity?limit=200')).body.items?.length;

async function inReview() {
  const task = await newTask();
  expect((await move(task.id, 'In Progress')).status).toBe(200);
  expect((await move(task.id, 'In Review', 'rumi')).status).toBe(200);
  return task;
}

describe('status transitions', () => {
  it('rejects an illegal move and leaves the task unchanged', async () => {
    const task = await newTask();
    const res = await move(task.id, 'Done');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'conflict', reason: 'illegal_transition' });
    expect((await getTask(task.id)).task.status).toBe('Queued');
  });

  it('rejects an unknown status with a validation error', async () => {
    const task = await newTask();
    const res = await move(task.id, 'Finished');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'validation', field: 'status' });
  });

  it('requires a reviewer to enter In Review', async () => {
    const task = await newTask();
    await move(task.id, 'In Progress');
    const res = await move(task.id, 'In Review');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ field: 'reviewerId', reason: 'required' });
  });

  it('refuses the assignee as reviewer when entering In Review', async () => {
    const task = await newTask();
    await move(task.id, 'In Progress');
    const res = await move(task.id, 'In Review', 'antigravity');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ field: 'reviewerId', reason: 'reviewer_is_assignee' });
    expect((await getTask(task.id)).task.status).toBe('In Progress');
  });

  it('blocks In Review to Done through the status endpoint (Review Gate)', async () => {
    const task = await inReview();
    const res = await move(task.id, 'Done');
    expect(res.status).toBe(409);
    expect(res.body.error.reason).toBe('review_gate_required');
    expect((await getTask(task.id)).task.status).toBe('In Review');
  });

  it('allows requeueing from In Review but not leaving Done', async () => {
    const task = await inReview();
    expect((await move(task.id, 'Queued')).status).toBe(200);
    const done = await inReview();
    await verdict(done.id, { verdict: 'Approved', reviewerId: 'rumi' });
    const res = await move(done.id, 'Queued');
    expect(res.status).toBe(409);
    expect(res.body.error.reason).toBe('illegal_transition');
  });
});

describe('Review Gate verdicts', () => {
  it('approves to Done and records the verdict', async () => {
    const task = await inReview();
    const res = await verdict(task.id, { verdict: 'Approved', reviewerId: 'rumi', comment: 'Looks good' });
    expect(res.status).toBe(201);
    const detail = await getTask(task.id);
    expect(detail.task.status).toBe('Done');
    expect(detail.task.phase).toBe('Completed');
    expect(detail.verdicts[0]).toMatchObject({ verdict: 'Approved', reviewerId: 'rumi', comment: 'Looks good' });
  });

  it('requires a comment to reject', async () => {
    const task = await inReview();
    const res = await verdict(task.id, { verdict: 'Rejected', reviewerId: 'rumi', comment: '   ' });
    expect(res.status).toBe(400);
    expect(res.body.error.field).toBe('comment');
    expect((await getTask(task.id)).task.status).toBe('In Review');
  });

  it('rejects back to In Progress', async () => {
    const task = await inReview();
    const res = await verdict(task.id, { verdict: 'Rejected', reviewerId: 'rumi', comment: 'Missing tests' });
    expect(res.status).toBe(201);
    expect((await getTask(task.id)).task.status).toBe('In Progress');
  });

  it('refuses a verdict from the assignee and stores nothing', async () => {
    const task = await inReview();
    const before = await eventCount();
    for (const v of ['Approved', 'Rejected']) {
      const res = await verdict(task.id, { verdict: v, reviewerId: 'antigravity', comment: 'self' });
      expect(res.status).toBe(400);
      expect(res.body.error.reason).toBe('reviewer_is_assignee');
    }
    const detail = await getTask(task.id);
    expect(detail.task.status).toBe('In Review');
    expect(detail.verdicts).toHaveLength(0);
    expect(await eventCount()).toBe(before);
  });

  it('refuses a verdict when the task is not In Review', async () => {
    const task = await newTask();
    const res = await verdict(task.id, { verdict: 'Approved', reviewerId: 'rumi' });
    expect(res.status).toBe(409);
    expect(res.body.error.reason).toBe('not_in_review');
  });

  it(`flags Needs Attention after ${REJECTION_CAP} rejections in a row and blocks verdicts until cleared`, async () => {
    const task = await inReview();
    for (let i = 0; i < REJECTION_CAP; i++) {
      const res = await verdict(task.id, { verdict: 'Rejected', reviewerId: 'rumi', comment: `Round ${i + 1}` });
      expect(res.status).toBe(201);
      if (i < REJECTION_CAP - 1) await move(task.id, 'In Review', 'rumi');
    }
    let detail = await getTask(task.id);
    expect(detail.task.needsAttention).toBe(true);

    await move(task.id, 'In Review', 'rumi');
    const blocked = await verdict(task.id, { verdict: 'Approved', reviewerId: 'rumi' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.reason).toBe('needs_attention');

    expect((await request(app).post(`/api/tasks/${task.id}/attention/clear`).send({})).status).toBe(200);
    detail = await getTask(task.id);
    expect(detail.task.needsAttention).toBe(false);
    expect(detail.task.consecutiveRejections).toBe(0);
    expect((await verdict(task.id, { verdict: 'Approved', reviewerId: 'rumi' })).status).toBe(201);
  });

  it('resets the rejection count on approval', async () => {
    const task = await inReview();
    await verdict(task.id, { verdict: 'Rejected', reviewerId: 'rumi', comment: 'Again' });
    await move(task.id, 'In Review', 'hermes');
    await verdict(task.id, { verdict: 'Approved', reviewerId: 'hermes' });
    expect((await getTask(task.id)).task.consecutiveRejections).toBe(0);
  });
});

describe('handoffs and notes', () => {
  it('requires a handoff note when reassigning', async () => {
    const task = await newTask();
    const res = await request(app).post(`/api/tasks/${task.id}/assignee`).send({ agentId: 'hermes', note: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.field).toBe('note');
    expect((await getTask(task.id)).task.assigneeId).toBe('antigravity');
  });

  it('records a handoff with its note', async () => {
    const task = await newTask();
    const res = await request(app)
      .post(`/api/tasks/${task.id}/assignee`)
      .send({ agentId: 'hermes', note: 'Draft is in the shared folder' });
    expect(res.status).toBe(200);
    const detail = await getTask(task.id);
    expect(detail.task.assigneeId).toBe('hermes');
    expect(detail.handoffs[0]).toMatchObject({ fromAgentId: 'antigravity', toAgentId: 'hermes', note: 'Draft is in the shared folder' });
  });

  it('rejects an empty progress note and trims a valid one', async () => {
    const task = await newTask();
    expect((await request(app).post(`/api/tasks/${task.id}/notes`).send({ text: '  ' })).status).toBe(400);
    const res = await request(app).post(`/api/tasks/${task.id}/notes`).send({ text: '  halfway  ' });
    expect(res.status).toBe(201);
    expect(res.body.text).toBe('halfway');
  });

  it('answers 404 for an unknown task', async () => {
    const res = await move('no-such-task', 'In Progress');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });
});
