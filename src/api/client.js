// Thin fetch wrapper. Failures throw ApiError with { code, field, reason, message }.

export class ApiError extends Error {
  constructor({ code, field = null, reason = null, cycle = null, message }) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.field = field;
    this.reason = reason;
    // Task identifiers of a dependency_cycle conflict, in path order; null otherwise.
    this.cycle = cycle;
  }
}

/** Parse a failed response body into { code, field, reason, cycle, message }. */
export function parseError(status, body) {
  const e = body && typeof body === 'object' ? body.error : null;
  if (e && typeof e === 'object') {
    return {
      code: e.code ?? 'internal',
      field: e.field ?? null,
      reason: e.reason ?? null,
      cycle: Array.isArray(e.cycle) ? e.cycle : null,
      message: e.message ?? `Request failed (${status})`,
    };
  }
  return { code: 'internal', field: null, reason: null, cycle: null, message: `Request failed (${status})` };
}

export async function request(method, path, body, { fetchImpl, signal } = {}) {
  const f = fetchImpl ?? globalThis.fetch;
  let res;
  try {
    res = await f(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch {
    if (signal?.aborted) throw new ApiError({ code: 'aborted', message: 'Request was cancelled' });
    throw new ApiError({ code: 'network', message: 'Could not reach the API' });
  }
  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) throw new ApiError(parseError(res.status, data));
  return data;
}

const qs = (params) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
};

/** Encode a path segment (task or agent id) so it cannot change the route. */
const enc = (segment) => encodeURIComponent(String(segment));

export const api = {
  listAgents: () => request('GET', '/api/agents'),
  setAgentStatus: (id, status) => request('PATCH', `/api/agents/${enc(id)}`, { status }),
  listTasks: () => request('GET', '/api/tasks'),
  getTask: (id) => request('GET', `/api/tasks/${enc(id)}`),
  createTask: (input) => request('POST', '/api/tasks', input),
  updateTask: (id, patch) => request('PATCH', `/api/tasks/${enc(id)}`, patch),
  deleteTask: (id) => request('DELETE', `/api/tasks/${enc(id)}`),
  changeStatus: (id, status, reviewerId) =>
    request('POST', `/api/tasks/${enc(id)}/status`, { status, reviewerId }),
  setAssignee: (id, agentId, note) =>
    request('POST', `/api/tasks/${enc(id)}/assignee`, { agentId, note }),
  submitVerdict: (id, input) => request('POST', `/api/tasks/${enc(id)}/verdict`, input),
  clearAttention: (id) => request('POST', `/api/tasks/${enc(id)}/attention/clear`, {}),
  addNote: (id, text) => request('POST', `/api/tasks/${enc(id)}/notes`, { text }),
  // Cancelling `signal` drops the connection; the API then stops the model run.
  runTaskAi: (id, { signal } = {}) => request('POST', `/api/tasks/${enc(id)}/ai-run`, {}, { signal }),
  getAiStatus: () => request('GET', '/api/ai'),
  listActivity: (params = {}) => request('GET', `/api/activity${qs(params)}`),
  getSimulator: () => request('GET', '/api/simulator'),
  setSimulator: (enabled) => request('PUT', '/api/simulator', { enabled }),
  reset: () => request('POST', '/api/reset', { confirm: true }),
  loadDemo: () => request('POST', '/api/demo', { confirm: true }),

  // Coordination enhancement: dependencies, plan, timeline, recovery, phase, worktree, Git, skills.
  addDependency: (id, dependsOnTaskId) =>
    request('POST', `/api/tasks/${enc(id)}/dependencies`, { dependsOnTaskId }),
  removeDependency: (id, dependsOnTaskId) =>
    request('DELETE', `/api/tasks/${enc(id)}/dependencies/${enc(dependsOnTaskId)}`),
  getPlan: () => request('GET', '/api/plan'),
  getTaskTimeline: (id) => request('GET', `/api/tasks/${enc(id)}/timeline`),
  recordRecovery: (id, input) => request('POST', `/api/tasks/${enc(id)}/recovery`, input),
  setPhase: (id, phase) => request('POST', `/api/tasks/${enc(id)}/phase`, { phase }),
  setWorktree: (id, { path, branch }) =>
    request('PUT', `/api/tasks/${enc(id)}/worktree`, { path, branch }),
  clearWorktree: (id) => request('DELETE', `/api/tasks/${enc(id)}/worktree`),
  getGitStatus: () => request('GET', '/api/workspace/git'),
  listSkills: () => request('GET', '/api/skills'),
};
