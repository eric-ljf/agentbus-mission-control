// HTTP smoke test for AgentBus Mission Control. Node built-ins only.
//
// Starts server/index.js on a free port with a temporary Store file, then drives the
// coordination flow over HTTP: dependency creation and cycle rejection, plan generation,
// handoff, recovery, review, timelines, Git status and the skill inventory. Each mutation must
// send the expected SSE change signal within 3 seconds. The server is stopped with SIGTERM,
// the port is checked, and only the temporary folder this script created is removed.
//
// Usage: npm run smoke            (optional: PORT=4917 npm run smoke)
// Exit code: 0 when every check passes, 1 otherwise.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_ENTRY = path.join('server', 'index.js');
const STARTUP_TIMEOUT_MS = 15000;
const SIGNAL_TIMEOUT_MS = 3000;
const STOP_TIMEOUT_MS = 5000;
const EXPECTED_SKILL_COUNT = 12;

class SmokeFailure extends Error {
  constructor(message) {
    super(message);
    this.name = 'SmokeFailure';
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const compareEvents = (a, b) => a.at - b.at || a.seq - b.seq;

const passedChecks = [];

function pass(label) {
  passedChecks.push(label);
  console.log(`PASS  ${label}`);
}

function expect(condition, label, detail = '') {
  if (!condition) throw new SmokeFailure(detail ? `${label}: ${detail}` : label);
  pass(label);
}

function expectStatus(res, status, label) {
  expect(res.status === status, `${label} returns HTTP ${status}`, `got ${res.status} ${res.text.slice(0, 300)}`);
}

function expectAscending(items, label) {
  const ordered = items.every((event, i) => i === 0 || compareEvents(items[i - 1], event) < 0);
  expect(ordered, `${label} is in ascending (at, seq) order`);
}

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new SmokeFailure(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Free TCP port chosen by listening on port 0, or the PORT environment variable. */
function findFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function choosePort() {
  if (process.env.PORT === undefined || process.env.PORT === '') return findFreePort();
  const port = Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SmokeFailure(`PORT must be a port number, got "${process.env.PORT}"`);
  }
  return port;
}

/** Spawn the API from the project root with its own port and Store file. */
function startServer(port, dataFile) {
  const child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, PORT: String(port), AGENTBUS_DATA_FILE: dataFile },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const log = { text: '' };
  const capture = (chunk) => {
    log.text = (log.text + chunk).slice(-4000);
  };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  const exited = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  return { child, exited, log };
}

async function waitForReady(baseUrl, server) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (server.child.exitCode !== null) {
      throw new SmokeFailure(`server exited during startup with code ${server.child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/agents`);
      await res.arrayBuffer();
      if (res.status === 200) return;
    } catch {
      // Not listening yet.
    }
    await sleep(100);
  }
  throw new SmokeFailure(`GET /api/agents did not return 200 within ${STARTUP_TIMEOUT_MS} ms`);
}

/** Stop the server with SIGTERM. Force-kill only if it ignores the signal. */
async function stopServer(server) {
  let forced = false;
  const forceTimer = setTimeout(() => {
    forced = true;
    server.child.kill('SIGKILL');
  }, STOP_TIMEOUT_MS);
  server.child.kill('SIGTERM');
  await server.exited;
  clearTimeout(forceTimer);
  expect(!forced, `server exits within ${STOP_TIMEOUT_MS} ms of SIGTERM`);
}

async function expectPortClosed(port) {
  await sleep(500);
  let reachable = true;
  try {
    await fetch(`http://127.0.0.1:${port}/api/agents`);
  } catch {
    reachable = false;
  }
  expect(!reachable, `port ${port} refuses connections after the server stopped`);
}

/** Plain HTTP request. Body is sent as JSON when provided. */
async function request(baseUrl, method, urlPath, body) {
  const headers = {};
  const init = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, init);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, body: json, text };
}

function expectStatusOk(res, status, label) {
  expectStatus(res, status, label);
  return res.body;
}

/**
 * Open GET /api/events/stream and collect each `data:` message as { kind }.
 * `connected` resolves once the server sends its connection comment.
 */
function openSignalStream(baseUrl) {
  const signals = [];
  const controller = new AbortController();
  let markConnected;
  const connected = new Promise((resolve) => {
    markConnected = resolve;
  });
  const stream = { signals, connected, error: null };
  const reading = (async () => {
    const res = await fetch(`${baseUrl}/api/events/stream`, {
      headers: { Accept: 'text/event-stream' },
      signal: controller.signal,
    });
    if (res.status !== 200) throw new SmokeFailure(`GET /api/events/stream returns HTTP 200 (got ${res.status})`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let end = buffer.indexOf('\n\n');
      while (end !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        for (const line of block.split('\n')) {
          if (line.startsWith('data:')) signals.push({ kind: JSON.parse(line.slice(5)).kind });
        }
        if (block.includes(': connected')) markConnected();
        end = buffer.indexOf('\n\n');
      }
    }
  })();
  reading.catch((err) => {
    if (!controller.signal.aborted) stream.error = err;
  });
  stream.close = async () => {
    controller.abort();
    await reading.catch(() => {});
  };
  return stream;
}

/** Wait until a signal of `kind` arrives at or after `fromIndex`. */
async function waitForSignal(stream, kind, fromIndex, label) {
  const deadline = Date.now() + SIGNAL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (stream.signals.slice(fromIndex).some((s) => s.kind === kind)) return;
    await sleep(25);
  }
  const reason = stream.error ? `; stream error: ${stream.error.message}` : '';
  throw new SmokeFailure(`${label}: no '${kind}' SSE signal within ${SIGNAL_TIMEOUT_MS} ms${reason}`);
}

/**
 * Send a mutation, check its status code, then wait for each expected SSE signal.
 * The signal index is taken before the request, so only signals caused by this mutation count.
 */
async function mutate(ctx, label, method, urlPath, body, { status, signals = ['tasks'] }) {
  const mark = ctx.stream.signals.length;
  const res = await request(ctx.baseUrl, method, urlPath, body);
  const data = expectStatusOk(res, status, label);
  for (const kind of signals) await waitForSignal(ctx.stream, kind, mark, label);
  pass(`${label}: SSE ${signals.map((k) => `'${k}'`).join(' and ')} signal received`);
  return data;
}

async function getJson(ctx, urlPath) {
  const res = await request(ctx.baseUrl, 'GET', urlPath);
  return expectStatusOk(res, 200, `GET ${urlPath}`);
}

/** Find a plan row by Task id, with the wave index it sits in. */
function planRow(plan, taskId) {
  for (const wave of plan.waves) {
    const row = wave.tasks.find((t) => t.id === taskId);
    if (row) return { ...row, wave: wave.index };
  }
  return undefined;
}

async function runFlow(ctx) {
  const { runId } = ctx;

  const agents = await getJson(ctx, '/api/agents');
  expect(
    Array.isArray(agents) && ['rumi', 'hermes'].every((id) => agents.some((a) => a.id === id)),
    'agent registry lists the demo agents Rumi and Hermes',
  );

  // Dependency creation and cycle rejection.
  const prerequisite = await mutate(
    ctx,
    'POST /api/tasks (prerequisite)',
    'POST',
    '/api/tasks',
    { title: `Smoke ${runId} prerequisite`, description: 'Finish the schema first', priority: 'High' },
    { status: 201, signals: ['tasks', 'activity'] },
  );
  const dependent = await mutate(
    ctx,
    'POST /api/tasks (dependent)',
    'POST',
    '/api/tasks',
    { title: `Smoke ${runId} dependent`, description: 'Waits for the schema', priority: 'Medium' },
    { status: 201, signals: ['tasks', 'activity'] },
  );

  const edge = await mutate(
    ctx,
    'POST /api/tasks/:id/dependencies (dependent waits for prerequisite)',
    'POST',
    `/api/tasks/${dependent.id}/dependencies`,
    { dependsOnTaskId: prerequisite.id },
    { status: 201, signals: ['tasks', 'activity'] },
  );
  expect(
    edge.taskId === dependent.id && edge.dependsOnTaskId === prerequisite.id,
    'dependency edge names the dependent and its prerequisite',
  );

  const reverse = await request(ctx.baseUrl, 'POST', `/api/tasks/${prerequisite.id}/dependencies`, {
    dependsOnTaskId: dependent.id,
  });
  expectStatus(reverse, 400, 'POST reverse dependency (cycle)');
  expect(
    reverse.body?.error?.reason === 'dependency_cycle',
    'cycle rejection carries reason dependency_cycle',
    reverse.text,
  );
  const cyclePath = reverse.body.error.cycle;
  expect(
    Array.isArray(cyclePath) &&
      cyclePath[0] === prerequisite.id &&
      cyclePath.at(-1) === prerequisite.id &&
      cyclePath.includes(dependent.id),
    'cycle array lists both Tasks in path order',
    JSON.stringify(cyclePath),
  );

  const dependentDetail = await getJson(ctx, `/api/tasks/${dependent.id}`);
  expect(
    dependentDetail.prerequisites.some((p) => p.taskId === prerequisite.id),
    'task detail lists the prerequisite of the dependent Task',
  );

  // Plan generation before any work starts.
  const plan = await getJson(ctx, '/api/plan');
  const prereqRow = planRow(plan, prerequisite.id);
  const depRow = planRow(plan, dependent.id);
  expect(
    prereqRow?.wave === 0 && prereqRow.readiness === 'ready',
    'plan puts the prerequisite in wave 0 as ready',
  );
  expect(
    depRow?.readiness === 'waiting' && depRow.reason === 'waiting_on' && depRow.wave > 0,
    'plan lists the dependent as waiting on its prerequisite',
  );

  // Assignment, status move and handoff with a note.
  await mutate(
    ctx,
    'POST /api/tasks/:id/assignee (first assignment to Rumi)',
    'POST',
    `/api/tasks/${prerequisite.id}/assignee`,
    { agentId: 'rumi' },
    { status: 200, signals: ['tasks', 'activity'] },
  );
  await mutate(
    ctx,
    'POST /api/tasks/:id/status (Queued to In Progress)',
    'POST',
    `/api/tasks/${prerequisite.id}/status`,
    { status: 'In Progress' },
    { status: 200, signals: ['tasks', 'activity'] },
  );
  const handoffNote = `Handoff ${runId}: schema is ready, continue with the API`;
  await mutate(
    ctx,
    'POST /api/tasks/:id/assignee (handoff to Hermes with note)',
    'POST',
    `/api/tasks/${prerequisite.id}/assignee`,
    { agentId: 'hermes', note: handoffNote },
    { status: 200, signals: ['tasks', 'activity'] },
  );
  let detail = await getJson(ctx, `/api/tasks/${prerequisite.id}`);
  expect(detail.task.assigneeId === 'hermes', 'task assignee is Hermes after the handoff');
  expect(
    detail.handoffs.length === 1 && detail.handoffs[0].note === handoffNote,
    'handoff with its note appears in task detail',
  );
  expect(isObject(detail.handoffs[0].context), 'handoff carries a context object');

  // Recovery on the In Progress Task.
  await mutate(
    ctx,
    'POST /api/tasks/:id/recovery (In Progress task)',
    'POST',
    `/api/tasks/${prerequisite.id}/recovery`,
    {
      failure: 'Schema migration timed out',
      attempted: 'Retried the migration once',
      nextAction: 'retry',
      safeNextAction: 'Re-run the migration with a longer timeout',
    },
    { status: 201, signals: ['tasks', 'activity'] },
  );
  detail = await getJson(ctx, `/api/tasks/${prerequisite.id}`);
  expect(detail.task.phase === 'Recovering', 'task phase is Recovering after the recovery');
  expect(detail.task.status === 'In Progress', 'task status is still In Progress after the recovery');
  expect(
    detail.recoveries.length === 1 && detail.recoveries[0].nextAction === 'retry',
    'recovery record is stored on the task',
  );

  // Review gate: move to In Review with a reviewer who is not the assignee, then approve.
  await mutate(
    ctx,
    'POST /api/tasks/:id/status (In Progress to In Review, reviewer Rumi)',
    'POST',
    `/api/tasks/${prerequisite.id}/status`,
    { status: 'In Review', reviewerId: 'rumi' },
    { status: 200, signals: ['tasks', 'activity'] },
  );
  const verdict = await mutate(
    ctx,
    'POST /api/tasks/:id/verdict (Approved by Rumi)',
    'POST',
    `/api/tasks/${prerequisite.id}/verdict`,
    { verdict: 'Approved', comment: 'Smoke review: approved', reviewerId: 'rumi' },
    { status: 201, signals: ['tasks', 'activity'] },
  );
  expect(
    verdict.verdict === 'Approved' && verdict.reviewerId === 'rumi',
    'stored verdict is Approved with reviewer Rumi',
  );
  detail = await getJson(ctx, `/api/tasks/${prerequisite.id}`);
  expect(detail.task.status === 'Done', 'approval moves the prerequisite to Done');

  // The prerequisite is Done, so the dependent is now ready in the plan.
  const planAfter = await getJson(ctx, '/api/plan');
  expect(planRow(planAfter, prerequisite.id) === undefined, 'Done prerequisite leaves the plan');
  expect(
    planRow(planAfter, dependent.id)?.readiness === 'ready',
    'dependent becomes ready once its prerequisite is Done',
  );

  // Coordination timelines.
  const prereqTimeline = await getJson(ctx, `/api/tasks/${prerequisite.id}/timeline`);
  expect(prereqTimeline.taskExists === true, 'prerequisite timeline reports the Task exists');
  expectAscending(prereqTimeline.items, 'prerequisite timeline');
  const prereqTypes = new Set(prereqTimeline.items.map((e) => e.type));
  for (const type of ['assigned', 'status_changed', 'handoff', 'recovery_recorded', 'verdict']) {
    expect(prereqTypes.has(type), `prerequisite timeline includes ${type}`);
  }
  const depTimeline = await getJson(ctx, `/api/tasks/${dependent.id}/timeline`);
  expectAscending(depTimeline.items, 'dependent timeline');
  expect(
    depTimeline.items.some((e) => e.type === 'dependency_added'),
    'dependent timeline includes dependency_added',
  );

  // Read-only Git status and the skill inventory.
  const git = await getJson(ctx, '/api/workspace/git');
  expect(
    ['available', 'unavailable'].includes(git.state),
    'GET /api/workspace/git reports an available or unavailable state',
    JSON.stringify(git),
  );
  const skills = await getJson(ctx, '/api/skills');
  expect(skills.available === true, 'skill inventory is available');
  expect(
    skills.skills.length === EXPECTED_SKILL_COUNT,
    `skill inventory lists ${EXPECTED_SKILL_COUNT} skills`,
    `found ${skills.skills.length}`,
  );
  const invalid = skills.skills.filter((s) => s.valid !== true).map((s) => `${s.name}: ${s.reason}`);
  expect(invalid.length === 0, 'every skill in the inventory is valid', invalid.join('; '));

  // The Store file must hold the same results (persisted before each response).
  const stored = JSON.parse(fs.readFileSync(ctx.dataFile, 'utf8'));
  const storedPrereq = stored.tasks.find((t) => t.id === prerequisite.id);
  expect(
    storedPrereq?.status === 'Done' && stored.dependencies.length === 1,
    'Store file on disk holds the Done Task and the dependency',
  );
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentbus-smoke-'));
  const dataFile = path.join(tmpDir, 'agentbus.json');
  const runId = Date.now().toString(36);
  let port = null;
  let server = null;
  let stream = null;
  let failure = null;

  try {
    port = await choosePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    server = startServer(port, dataFile);
    await waitForReady(baseUrl, server);
    pass(`API answers GET /api/agents with HTTP 200 on port ${port}`);

    stream = openSignalStream(baseUrl);
    await withTimeout(stream.connected, SIGNAL_TIMEOUT_MS, 'SSE stream did not connect');
    pass('SSE stream /api/events/stream is connected');

    await runFlow({ baseUrl, stream, dataFile, runId });
  } catch (err) {
    failure = err;
  } finally {
    if (stream) await stream.close();
    if (server) {
      try {
        await stopServer(server);
        if (port !== null) await expectPortClosed(port);
      } catch (err) {
        failure ??= err;
      }
    }
    try {
      // Removes only the temporary folder created at the top of main().
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (err) {
      failure ??= new SmokeFailure(`could not remove temporary folder ${tmpDir}: ${err.message}`);
    }
  }

  console.log('');
  if (failure) {
    console.log(`FAIL  ${failure.message}`);
    if (server) console.log(`--- server output (tail) ---\n${server.log.text}`);
    console.log(`SMOKE FAIL: ${passedChecks.length} checks passed before the failure.`);
    process.exitCode = 1;
  } else {
    console.log(`SMOKE PASS: ${passedChecks.length} checks passed.`);
  }
}

main().catch((err) => {
  console.error(`FAIL  ${err.message}`);
  process.exitCode = 1;
});
