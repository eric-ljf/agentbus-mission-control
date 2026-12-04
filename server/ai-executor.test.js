import { describe, expect, it, vi } from 'vitest';
import {
  AiExecutionError,
  buildOpencodeInvocation,
  createAiExecutor,
  parseOpencodeJsonl,
  toWslPath,
} from './ai-executor.js';
import { createSeedState } from './store/seed.js';
import { createTask, changeStatus } from './domain/tasks.js';

const FIXED_NOW = 1_700_000_000_000;

function makeCtx() {
  let counter = 0;
  return { now: () => FIXED_NOW, newId: () => `id-${++counter}` };
}

function memoryStore(initial) {
  let state = structuredClone(initial);
  return {
    getState: () => structuredClone(state),
    run: async (op) => {
      const out = await op(structuredClone(state));
      state = out.state;
      return out.result;
    },
  };
}

function inProgressTask(assigneeId = 'antigravity') {
  const ctx = makeCtx();
  const created = createTask(
    createSeedState(),
    {
      title: 'Inspect deployment',
      description: 'Check the local app and report the next safe step.',
      priority: 'Medium',
      assigneeId,
    },
    ctx,
  );
  const started = changeStatus(created.state, created.result.id, 'In Progress', {}, ctx);
  return { state: started.state, id: created.result.id, ctx };
}

describe('OpenCode executor helpers', () => {
  it('converts drive paths to WSL mount paths', () => {
    expect(toWslPath('F:\\Kiro')).toBe('/mnt/f/Kiro');
    expect(toWslPath('C:\\Users\\Ada Lovelace\\project')).toBe(
      '/mnt/c/Users/Ada Lovelace/project',
    );
  });

  it('builds a shell-free WSL invocation on Windows', () => {
    const invocation = buildOpencodeInvocation({
      projectRoot: 'F:\\Kiro',
      model: 'opencode-go/beam-free',
      agent: 'plan',
      prompt: 'Task & text with "quotes"',
      platform: 'win32',
      env: {},
    });
    expect(invocation.file).toBe('wsl.exe');
    expect(invocation.args.slice(0, 4)).toEqual([
      '-e',
      '/home/achil/.local/bin/opencode',
      'run',
      '--dir',
    ]);
    expect(invocation.args).toContain('/mnt/f/Kiro');
    expect(invocation.args.at(-1)).toBe('Task & text with "quotes"');
  });

  it('extracts text events and rejects an error event', () => {
    const ok = [
      JSON.stringify({ type: 'step_start', part: { type: 'step-start' } }),
      JSON.stringify({ type: 'text', part: { type: 'text', text: 'First line' } }),
      JSON.stringify({ type: 'text', part: { type: 'text', text: 'Second line' } }),
    ].join('\n');
    expect(parseOpencodeJsonl(ok)).toBe('First line\nSecond line');

    const failed = JSON.stringify({
      type: 'error',
      error: { data: { message: 'provider unavailable' } },
    });
    expect(() => parseOpencodeJsonl(failed)).toThrow('provider unavailable');
  });
});

describe('createAiExecutor', () => {
  it('runs the model read-only, records the result, and moves the task to review', async () => {
    const { state, id, ctx } = inProgressTask();
    const store = memoryStore(state);
    const broadcast = vi.fn();
    const runModel = vi.fn(async ({ prompt }) => {
      expect(prompt).toContain('Inspect deployment');
      expect(prompt).toContain('read-only');
      return 'Deployment is healthy. Next: inspect the API log.';
    });
    const executor = createAiExecutor({
      store,
      sse: { broadcast },
      ctx,
      runModel,
      model: 'opencode-go/beam-free',
    });

    const result = await executor.runTask(id);
    const next = store.getState();
    const task = next.tasks.find((item) => item.id === id);

    expect(runModel).toHaveBeenCalledOnce();
    expect(task.status).toBe('In Review');
    expect(task.reviewerId).not.toBe('antigravity');
    expect(next.notes.at(-1).text).toContain('[Real AI: opencode-go/beam-free]');
    expect(next.notes.at(-1).text).toContain('Deployment is healthy');
    expect(result.mode).toBe('read-only');
    expect(broadcast).toHaveBeenCalledWith('tasks', 'activity');
  });

  it('rejects a task that is not In Progress without calling the model', async () => {
    const ctx = makeCtx();
    const created = createTask(
      createSeedState(),
      { title: 'Queued work', priority: 'Low', assigneeId: 'rumi' },
      ctx,
    );
    const runModel = vi.fn();
    const executor = createAiExecutor({
      store: memoryStore(created.state),
      sse: { broadcast: vi.fn() },
      ctx,
      runModel,
    });

    await expect(executor.runTask(created.result.id)).rejects.toMatchObject({
      code: 'conflict',
      reason: 'ai_task_not_in_progress',
    });
    expect(runModel).not.toHaveBeenCalled();
  });

  it('leaves the task unchanged when the model fails', async () => {
    const { state, id, ctx } = inProgressTask();
    const store = memoryStore(state);
    const executor = createAiExecutor({
      store,
      sse: { broadcast: vi.fn() },
      ctx,
      runModel: async () => {
        throw new Error('provider unavailable');
      },
    });

    await expect(executor.runTask(id)).rejects.toBeInstanceOf(AiExecutionError);
    expect(store.getState().tasks.find((item) => item.id === id).status).toBe('In Progress');
    expect(store.getState().notes).toHaveLength(0);
  });
});
