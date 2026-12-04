import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.jsx';

const demoTask = {
  id: 't1',
  title: 'Survey user feedback for v1.1',
  description: '',
  status: 'Queued',
  priority: 'Medium',
  assigneeId: null,
  createdAt: 1_700_000_000_000,
  needsAttention: false,
  consecutiveRejections: 0,
  phase: 'Planned',
  worktree: null,
  latestVerdict: null,
};

let tasks;
const posts = [];

const GET = {
  '/api/agents': () => [],
  '/api/tasks': () => tasks,
  '/api/simulator': () => ({ enabled: false }),
  '/api/plan': () => ({
    waves: [],
    hud: { currentWave: null, counts: { ready: 0, waiting: 0, blocked: 0, active: 0, done: 0 }, ready: [], waiting: [], blocked: [], active: [] },
    team: null,
  }),
  '/api/workspace/git': () => ({ state: 'unavailable', reason: 'no_git_directory' }),
  '/api/skills': () => ({ available: false, skills: [] }),
  '/api/activity': () => ({ items: [], hasMore: false, nextBefore: null }),
};

const json = (body, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

class IdleEventSource {
  close() {}
}

beforeEach(() => {
  tasks = [];
  posts.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init) => {
      const { pathname } = new URL(url, 'http://localhost');
      if ((init?.method ?? 'GET') === 'POST' && pathname === '/api/demo') {
        posts.push(JSON.parse(init.body));
        tasks = [demoTask];
        return json({ ok: true, tasks: 1 }, 201);
      }
      return GET[pathname] ? json(GET[pathname]()) : json({ error: { code: 'not_found', message: 'x' } }, 404);
    }),
  );
  vi.stubGlobal('EventSource', IdleEventSource);
});

afterEach(() => vi.unstubAllGlobals());

describe('first run', () => {
  it('offers the demo scenario on an empty board and loads it', async () => {
    render(<App />);
    const button = await screen.findByRole('button', { name: 'Load demo scenario' });
    fireEvent.click(button);
    await waitFor(() => expect(posts).toEqual([{ confirm: true }]));
    expect(await screen.findByText('Survey user feedback for v1.1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load demo scenario' })).toBeNull();
  });
});
