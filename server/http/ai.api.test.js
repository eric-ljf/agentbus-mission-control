import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFileStore } from '../store/fileStore.js';
import { AiExecutionError } from '../ai-executor.js';
import { createApp } from './router.js';

let dataDir;
let filePath;
let store;
let broadcasts;

function makeCtx() {
  let counter = 0;
  return { now: () => 1_700_000_000_000, newId: () => `id-${++counter}` };
}

function buildApp(runTask) {
  broadcasts = [];
  const sse = {
    handler: (req, res) => res.status(200).end(),
    broadcast: (...kinds) => broadcasts.push(kinds),
    notify: () => {},
    close: () => {},
    clientCount: () => 0,
  };
  store = createFileStore({ filePath });
  store.load();
  return createApp({
    store,
    simulator: { isEnabled: () => false, setEnabled: async () => {} },
    sse,
    ctx: makeCtx(),
    aiExecutor: {
      status: () => ({ provider: 'opencode', model: 'beam', agent: 'plan', mode: 'read-only' }),
      runTask,
    },
  });
}

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentbus-ai-api-'));
  filePath = path.join(dataDir, 'agentbus.json');
});

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('real AI routes', () => {
  it('reports executor status', async () => {
    const app = buildApp(vi.fn());
    const res = await request(app).get('/api/ai');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      provider: 'opencode',
      model: 'beam',
      mode: 'read-only',
    });
  });

  it('runs AI for a task and returns its result', async () => {
    const runTask = vi.fn(async (id) => ({
      task: { id, status: 'In Review' },
      note: { text: '[Real AI] done' },
      model: 'beam',
    }));
    const app = buildApp(runTask);
    const res = await request(app).post('/api/tasks/task-1/ai-run').send({});
    expect(res.status).toBe(201);
    expect(runTask).toHaveBeenCalledWith('task-1', expect.objectContaining({ reviewerId: undefined }));
    expect(runTask.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(res.body.task.status).toBe('In Review');
  });

  it('passes an explicit reviewer to the executor', async () => {
    const runTask = vi.fn(async (id) => ({ task: { id }, note: { text: 'x' } }));
    const app = buildApp(runTask);
    await request(app).post('/api/tasks/task-1/ai-run').send({ reviewerId: 'hermes' });
    expect(runTask.mock.calls[0][1].reviewerId).toBe('hermes');
  });

  it('maps model failures to a 502 without exposing internals', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = buildApp(async () => {
      throw new AiExecutionError(undefined, new Error('secret provider detail'));
    });
    const res = await request(app).post('/api/tasks/task-1/ai-run').send({});
    expect(res.status).toBe(502);
    expect(res.body).toEqual({
      error: { code: 'ai_execution_failed', message: 'Real AI execution failed' },
    });
  });
});
