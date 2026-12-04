import { describe, expect, it, vi } from 'vitest';
import {
  AiExecutionError,
  DEFAULT_AI_TIMEOUT_MS,
  WSL_LAUNCH_SCRIPT,
  buildNoteText,
  buildOpencodeInvocation,
  chooseReviewer,
  runProcess,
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
    // A fixed login-shell script; the prompt and every other value are positional arguments.
    expect(invocation.args.slice(0, 8)).toEqual([
      '-e',
      'sh',
      '-lc',
      WSL_LAUNCH_SCRIPT,
      'agentbus-ai',
      String(Math.ceil(DEFAULT_AI_TIMEOUT_MS / 1000) + 5),
      'opencode',
      'run',
    ]);
    expect(invocation.args).toContain('/mnt/f/Kiro');
    expect(invocation.args.at(-1)).toBe('Task & text with "quotes"');
    expect(WSL_LAUNCH_SCRIPT).not.toContain('Task');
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

describe('run safety', () => {
  function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  it('refuses a second run for the same task while the first is in flight', async () => {
    const { state, id, ctx } = inProgressTask();
    const gate = deferred();
    const runModel = vi.fn(() => gate.promise);
    const executor = createAiExecutor({ store: memoryStore(state), sse: { broadcast: vi.fn() }, ctx, runModel });

    const first = executor.runTask(id);
    expect(executor.isRunning(id)).toBe(true);
    await expect(executor.runTask(id)).rejects.toMatchObject({ code: 'conflict', reason: 'ai_run_in_progress' });
    expect(runModel).toHaveBeenCalledOnce();

    gate.resolve('Done.');
    await first;
    expect(executor.isRunning(id)).toBe(false);
  });

  it('caps runs across tasks and frees the slot after a failure', async () => {
    const a = inProgressTask();
    const ctx = a.ctx;
    const second = createTask(a.state, { title: 'Second', priority: 'Low', assigneeId: 'hermes' }, ctx);
    const started = changeStatus(second.state, second.result.id, 'In Progress', {}, ctx);
    const gate = deferred();
    const executor = createAiExecutor({
      store: memoryStore(started.state),
      sse: { broadcast: vi.fn() },
      ctx,
      maxRuns: 1,
      runModel: () => gate.promise,
    });

    const first = executor.runTask(a.id);
    await expect(executor.runTask(second.result.id)).rejects.toMatchObject({ reason: 'ai_busy' });
    gate.reject(new Error('provider down'));
    await expect(first).rejects.toBeInstanceOf(AiExecutionError);
    expect(executor.status().running).toEqual([]);
  });

  it('passes an abort signal that fires when the caller cancels', async () => {
    const { state, id, ctx } = inProgressTask();
    let seen;
    const runModel = ({ signal }) =>
      new Promise((resolve, reject) => {
        seen = signal;
        signal.addEventListener('abort', () => reject(new Error('cancelled')));
      });
    const executor = createAiExecutor({ store: memoryStore(state), sse: { broadcast: vi.fn() }, ctx, runModel });
    const caller = new AbortController();
    const run = executor.runTask(id, { signal: caller.signal });
    caller.abort();
    await expect(run).rejects.toBeInstanceOf(AiExecutionError);
    expect(seen.aborted).toBe(true);
    expect(executor.isRunning(id)).toBe(false);
  });

  it('records the Verifying phase and uses the requested reviewer', async () => {
    const { state, id, ctx } = inProgressTask();
    const store = memoryStore(state);
    const executor = createAiExecutor({ store, sse: { broadcast: vi.fn() }, ctx, runModel: async () => 'Plan ready.' });
    await executor.runTask(id, { reviewerId: 'hermes' });
    const next = store.getState();
    const task = next.tasks.find((t) => t.id === id);
    expect(task.status).toBe('In Review');
    expect(task.reviewerId).toBe('hermes');
    const phaseEvents = next.events.filter((e) => e.type === 'phase_changed' && e.taskId === id);
    expect(phaseEvents.map((e) => e.meta.to)).toContain('Verifying');
  });

  it('rejects the assignee as reviewer before calling the model', async () => {
    const { state, id, ctx } = inProgressTask('antigravity');
    const runModel = vi.fn();
    const executor = createAiExecutor({ store: memoryStore(state), sse: { broadcast: vi.fn() }, ctx, runModel });
    await expect(executor.runTask(id, { reviewerId: 'antigravity' })).rejects.toMatchObject({
      reason: 'reviewer_is_assignee',
    });
    expect(runModel).not.toHaveBeenCalled();
  });

  it('stays In Progress (Verifying) when no agent can review', async () => {
    const { state, id, ctx } = inProgressTask('antigravity');
    for (const agent of state.agents) if (agent.id !== 'antigravity') agent.status = 'offline';
    const store = memoryStore(state);
    const executor = createAiExecutor({ store, sse: { broadcast: vi.fn() }, ctx, runModel: async () => 'Notes.' });
    const result = await executor.runTask(id);
    const task = store.getState().tasks.find((t) => t.id === id);
    expect(result.reviewerId).toBeNull();
    expect(task.status).toBe('In Progress');
    expect(task.phase).toBe('Verifying');
  });
});

describe('reviewer and note helpers', () => {
  it('never picks the assignee or an offline agent', () => {
    const state = createSeedState();
    const rumi = state.agents.find((a) => a.id === 'rumi');
    expect(chooseReviewer(state, 'antigravity').id).toBe('rumi');
    expect(chooseReviewer(state, 'rumi').id).not.toBe('rumi');
    rumi.status = 'offline';
    const picked = chooseReviewer(state, 'antigravity');
    expect(picked.id).not.toBe('rumi');
    expect(picked.status).not.toBe('offline');
  });

  it('keeps the note within the 1000 character limit even with a long model name', () => {
    const text = buildNoteText('m'.repeat(500), 'x'.repeat(5000));
    expect(text.length).toBeLessThanOrEqual(1000);
    expect(text.startsWith('[Real AI: ')).toBe(true);
  });
});

describe('runProcess', () => {
  function fakeChild() {
    const listeners = {};
    const stream = () => {
      const s = { handlers: [], setEncoding: vi.fn(), on: (ev, fn) => s.handlers.push(fn) };
      return s;
    };
    const child = {
      pid: 4242,
      exitCode: null,
      signalCode: null,
      stdout: stream(),
      stderr: stream(),
      once: (ev, fn) => {
        listeners[ev] = fn;
      },
      kill: vi.fn(),
      emit: (ev, ...args) => listeners[ev]?.(...args),
    };
    return child;
  }

  it('kills the whole process tree on timeout', async () => {
    vi.useFakeTimers();
    try {
      const child = fakeChild();
      const kill = vi.fn();
      const run = runProcess('wsl.exe', ['-e'], { timeoutMs: 1000, spawnImpl: () => child, platform: 'win32', kill });
      const assertion = expect(run).rejects.toThrow('timed out');
      await vi.advanceTimersByTimeAsync(1000);
      await assertion;
      expect(kill).toHaveBeenCalledWith(child, expect.objectContaining({ platform: 'win32' }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('kills the process when the signal aborts', async () => {
    const child = fakeChild();
    const kill = vi.fn();
    const controller = new AbortController();
    const run = runProcess('opencode', [], {
      timeoutMs: 60_000,
      signal: controller.signal,
      spawnImpl: () => child,
      platform: 'linux',
      kill,
    });
    controller.abort();
    await expect(run).rejects.toThrow('cancelled');
    expect(kill).toHaveBeenCalledOnce();
  });

  it('decodes output as UTF-8 and resolves on exit code 0', async () => {
    const child = fakeChild();
    const run = runProcess('opencode', [], { timeoutMs: 60_000, spawnImpl: () => child, platform: 'linux', kill: vi.fn() });
    expect(child.stdout.setEncoding).toHaveBeenCalledWith('utf8');
    child.stdout.handlers.forEach((fn) => fn('héllo'));
    child.emit('close', 0);
    await expect(run).resolves.toBe('héllo');
  });

  it('rejects with stderr on a non-zero exit', async () => {
    const child = fakeChild();
    const run = runProcess('opencode', [], { timeoutMs: 60_000, spawnImpl: () => child, platform: 'linux', kill: vi.fn() });
    child.stderr.handlers.forEach((fn) => fn('model not found'));
    child.emit('close', 1);
    await expect(run).rejects.toThrow('model not found');
  });
});
