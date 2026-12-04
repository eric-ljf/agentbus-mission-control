import { spawn } from 'node:child_process';
import process from 'node:process';
import { defaultCtx } from './domain/common.js';
import { conflict, notFound } from './domain/errors.js';
import { addProgressNote } from './domain/review.js';
import { changeStatus } from './domain/tasks.js';

export const DEFAULT_AI_MODEL = 'opencode-go/beam-free';
export const DEFAULT_AI_AGENT = 'plan';
export const DEFAULT_AI_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const DEFAULT_WSL_OPENCODE = '/home/achil/.local/bin/opencode';

export class AiExecutionError extends Error {
  constructor(message = 'Real AI execution failed', cause) {
    super(message);
    this.name = 'AiExecutionError';
    this.code = 'ai_execution_failed';
    if (cause) this.cause = cause;
  }
}

/** Convert a Windows drive path to its WSL mount equivalent. */
export function toWslPath(filePath) {
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(filePath);
  if (!match) return filePath.replaceAll('\\', '/');
  return `/mnt/${match[1].toLowerCase()}/${match[2].replaceAll('\\', '/')}`;
}

/**
 * Build a shell-free OpenCode invocation. On Windows, OpenCode is reached through WSL so task
 * text is passed as an argument and never interpolated into a shell command.
 */
export function buildOpencodeInvocation({
  projectRoot,
  model,
  agent,
  prompt,
  env = process.env,
  platform = process.platform,
}) {
  const runArgs = [
    'run',
    '--dir',
    platform === 'win32' ? toWslPath(projectRoot) : projectRoot,
    '--agent',
    agent,
    '--format',
    'json',
    '--model',
    model,
    prompt,
  ];
  if (platform === 'win32') {
    return {
      file: env.AGENTBUS_AI_WSL_BIN || 'wsl.exe',
      args: [
        '-e',
        env.AGENTBUS_AI_OPENCODE_BIN || DEFAULT_WSL_OPENCODE,
        ...runArgs,
      ],
    };
  }
  return { file: env.AGENTBUS_AI_OPENCODE_BIN || 'opencode', args: runArgs };
}

/** Extract the final text from OpenCode's JSONL event stream. */
export function parseOpencodeJsonl(stdout) {
  const text = [];
  const errors = [];
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event?.part?.type === 'text' && typeof event.part.text === 'string') {
      text.push(event.part.text);
    }
    if (event?.type === 'error') {
      errors.push(
        event.error?.data?.message ||
          event.error?.message ||
          event.error?.name ||
          'OpenCode reported an error',
      );
    }
  }
  if (errors.length > 0) throw new Error(errors.join('; '));
  const content = text.join('\n').trim();
  if (content) return content;

  // Keep a plain-text fallback for compatible OpenCode versions that do not emit JSONL.
  const fallback = String(stdout ?? '').trim();
  if (fallback) return fallback;
  throw new Error('OpenCode returned no text');
}

function runProcess(file, args, { cwd, timeoutMs, spawnImpl = spawn }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let stdout = '';
    let stderr = '';
    const child = spawnImpl(file, args, {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(reject, new Error(`OpenCode timed out after ${timeoutMs} ms`));
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString();
      if (Buffer.byteLength(stdout) > MAX_OUTPUT_BYTES) {
        child.kill();
        finish(reject, new Error('OpenCode output exceeded the limit'));
      }
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.once('error', (err) => finish(reject, err));
    child.once('close', (code) => {
      if (code === 0) finish(resolve, stdout);
      else finish(reject, new Error(stderr.trim() || `OpenCode exited with code ${code}`));
    });
  });
}

export async function runOpencode({
  projectRoot,
  model,
  agent,
  prompt,
  timeoutMs,
  spawnImpl,
  env,
  platform,
}) {
  const invocation = buildOpencodeInvocation({
    projectRoot,
    model,
    agent,
    prompt,
    env,
    platform,
  });
  const stdout = await runProcess(invocation.file, invocation.args, {
    cwd: projectRoot,
    timeoutMs,
    spawnImpl,
  });
  return parseOpencodeJsonl(stdout);
}

function promptFor(task, agentName) {
  const description = task.description?.trim() || 'No description provided.';
  return [
    'You are the real AI worker for a local mission-control task.',
    'Run in read-only plan mode. Do not edit files, run commands that mutate state, deploy,',
    'send messages, purchase anything, or access secrets.',
    'Return a concise result for the activity timeline in at most 800 characters.',
    'If the task asks for code changes, provide a specific implementation plan instead of editing.',
    '',
    `Task title: ${task.title}`,
    `Task description: ${description}`,
    `Assigned agent: ${agentName}`,
  ].join('\n');
}

function chooseReviewer(state, assigneeId) {
  return (
    state.agents.find((agent) => agent.id === 'rumi' && agent.id !== assigneeId) ||
    state.agents.find((agent) => agent.id !== assigneeId && agent.status !== 'offline') ||
    state.agents.find((agent) => agent.id !== assigneeId) ||
    null
  );
}

/**
 * Create the opt-in real AI executor used by POST /api/tasks/:id/ai-run.
 * A run is synchronous, read-only, and only valid for an assigned In Progress Task.
 */
export function createAiExecutor({
  store,
  sse,
  projectRoot = process.cwd(),
  model = process.env.AGENTBUS_AI_MODEL || DEFAULT_AI_MODEL,
  agent = process.env.AGENTBUS_AI_AGENT || DEFAULT_AI_AGENT,
  timeoutMs = Number(process.env.AGENTBUS_AI_TIMEOUT_MS) || DEFAULT_AI_TIMEOUT_MS,
  ctx = defaultCtx(),
  runModel = runOpencode,
}) {
  async function runTask(id) {
    const initial = store.getState();
    const task = initial.tasks.find((item) => item.id === id);
    if (!task) throw notFound('Task not found', 'id');
    if (task.status !== 'In Progress') {
      throw conflict('ai_task_not_in_progress', 'Real AI can run only for an In Progress task', 'status');
    }
    if (!task.assigneeId) {
      throw conflict('ai_task_unassigned', 'Assign the task before running real AI', 'assigneeId');
    }
    const assignee = initial.agents.find((item) => item.id === task.assigneeId);
    if (!assignee) throw notFound('Assigned agent not found', 'assigneeId');

    let content;
    try {
      content = await runModel({
        projectRoot,
        model,
        agent,
        timeoutMs,
        prompt: promptFor(task, assignee.name),
      });
    } catch (err) {
      throw new AiExecutionError(undefined, err);
    }
    if (typeof content !== 'string' || !content.trim()) {
      throw new AiExecutionError('Real AI returned no text');
    }

    const output = content.trim().slice(0, 900);
    const noteText = `[Real AI: ${model}]\n${output}`;
    let result;
    try {
      result = await store.run((state) => {
        const current = state.tasks.find((item) => item.id === id);
        if (
          !current ||
          current.status !== 'In Progress' ||
          current.assigneeId !== task.assigneeId
        ) {
          throw conflict('ai_task_changed', 'Task changed while real AI was running', 'status');
        }

        const noted = addProgressNote(state, id, noteText, current.assigneeId, ctx);
        const reviewer = chooseReviewer(noted.state, current.assigneeId);
        if (!reviewer) {
          return {
            state: noted.state,
            events: noted.events,
            result: { note: noted.result, task: current, reviewerId: null },
          };
        }
        const reviewed = changeStatus(
          noted.state,
          id,
          'In Review',
          { reviewerId: reviewer.id, agentId: current.assigneeId },
          ctx,
        );
        return {
          state: reviewed.state,
          events: [...noted.events, ...reviewed.events],
          result: { note: noted.result, task: reviewed.result, reviewerId: reviewer.id },
        };
      });
      sse.broadcast('tasks', 'activity');
    } catch (err) {
      if (err?.code === 'conflict' || err?.code === 'not_found') throw err;
      throw new AiExecutionError(undefined, err);
    }

    return {
      ...result,
      provider: 'opencode',
      model,
      mode: 'read-only',
    };
  }

  return {
    runTask,
    status: () => ({
      provider: 'opencode',
      model,
      agent,
      mode: 'read-only',
      timeoutMs,
    }),
  };
}
