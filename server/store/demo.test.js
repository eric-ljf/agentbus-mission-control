import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findDependencyCycle } from '../domain/dependencies.js';
import { buildExecutionPlan } from '../domain/plan.js';
import { createApp } from '../http/router.js';
import { buildDemoState } from './demo.js';
import { createFileStore, isValidState } from './fileStore.js';

function makeCtx() {
  let counter = 0;
  return { now: () => 1_700_000_000_000, newId: () => `id-${String(++counter).padStart(4, '0')}` };
}

describe('buildDemoState', () => {
  const { state, events } = buildDemoState(makeCtx());
  const byTitle = (title) => state.tasks.find((t) => t.title === title);

  it('is a valid store document without dependency cycles', () => {
    expect(isValidState(state)).toBe(true);
    expect(findDependencyCycle(state)).toBeNull();
    expect(events.length).toBeGreaterThan(10);
  });

  it('covers every status the board shows', () => {
    const statuses = new Set(state.tasks.map((t) => t.status));
    for (const s of ['Queued', 'In Progress', 'Blocked', 'In Review', 'Done']) expect(statuses).toContain(s);
  });

  it('plans three waves with ready, waiting and blocked work', () => {
    const plan = buildExecutionPlan(state);
    expect(plan.waves.length).toBe(3);
    expect(plan.hud.counts.ready).toBeGreaterThan(0);
    expect(plan.hud.counts.waiting).toBeGreaterThan(0);
    expect(plan.hud.counts.blocked).toBe(1);
  });

  it('includes a handoff, a rejection and a recovery record', () => {
    expect(state.handoffs).toHaveLength(1);
    expect(state.verdicts.some((v) => v.verdict === 'Rejected')).toBe(true);
    expect(state.recoveries).toHaveLength(1);
    expect(byTitle('Rotate staging credentials').status).toBe('Blocked');
    expect(byTitle('Fix the flaky login test').reviewerId).toBe('hermes');
  });

  it('stamps events in order before now', () => {
    const times = state.events.map((e) => e.at);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(Math.max(...times)).toBeLessThanOrEqual(1_700_000_000_000);
  });
});

describe('POST /api/demo', () => {
  let dataDir;
  let app;
  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentbus-demo-'));
    const store = createFileStore({ filePath: path.join(dataDir, 'agentbus.json') });
    store.load();
    app = createApp({ store, simulator: { isEnabled: () => false, setEnabled: async () => {} }, ctx: makeCtx() });
  });
  afterEach(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  it('requires confirmation', async () => {
    const res = await request(app).post('/api/demo').send({});
    expect(res.status).toBe(400);
    expect(res.body.error.reason).toBe('confirmation_required');
  });

  it('replaces the data with the demo and serves its plan', async () => {
    const res = await request(app).post('/api/demo').send({ confirm: true });
    expect(res.status).toBe(201);
    const tasks = (await request(app).get('/api/tasks')).body;
    expect(tasks.length).toBe(res.body.tasks);
    const plan = await request(app).get('/api/plan');
    expect(plan.status).toBe(200);
    expect(plan.body.waves.length).toBe(3);
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'agentbus.json'), 'utf8'));
    expect(saved.tasks.length).toBe(tasks.length);
  });
});
