import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.jsx';

// GET responses keyed by pathname. Query strings are ignored when matching.
const ROUTES = {
  '/api/agents': () => [],
  '/api/tasks': () => [],
  '/api/simulator': () => ({ enabled: false }),
  '/api/plan': () => ({
    waves: [],
    hud: {
      currentWave: null,
      counts: { ready: 0, waiting: 0, blocked: 0, active: 0, done: 0 },
      ready: [],
      waiting: [],
      blocked: [],
      active: [],
    },
    team: null,
  }),
  '/api/workspace/git': () => ({ state: 'unavailable', reason: 'no_git_directory' }),
  '/api/skills': () => ({ available: false, skills: [] }),
  '/api/activity': () => ({ items: [], hasMore: false, nextBefore: null }),
};

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

// A stream that never emits, so no live signal changes the state during a test.
class IdleEventSource {
  constructor() {
    this.onmessage = null;
    this.onerror = null;
  }
  close() {}
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init) => {
      const { pathname } = new URL(url, 'http://localhost');
      const method = init?.method ?? 'GET';
      const route = ROUTES[pathname];
      if (method !== 'GET' || !route) {
        return jsonResponse({ error: { code: 'not_found', message: `No route for ${method} ${pathname}` } }, 404);
      }
      return jsonResponse(route());
    }),
  );
  vi.stubGlobal('EventSource', IdleEventSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// Waits for the first plan load, which shows "No open work" in the HUD.
async function renderLoadedApp() {
  render(<App />);
  await screen.findByText('No open work');
  return within(screen.getByRole('group', { name: 'Views' }));
}

const pressed = (button) => button.getAttribute('aria-pressed');

describe('App view entry points', () => {
  it('shows Plan, Team and Skills buttons in the header with none pressed on the board', async () => {
    const views = await renderLoadedApp();

    for (const name of ['Plan', 'Team', 'Skills']) {
      expect(pressed(views.getByRole('button', { name }))).toBe('false');
    }
    expect(screen.queryByRole('heading', { name: 'Plan', level: 2 })).toBeNull();
  });

  it('opens the Plan view when Plan is clicked and shows the Plan heading', async () => {
    const views = await renderLoadedApp();

    fireEvent.click(views.getByRole('button', { name: 'Plan' }));

    expect(pressed(views.getByRole('button', { name: 'Plan' }))).toBe('true');
    expect(await screen.findByRole('heading', { name: 'Plan', level: 2 })).toBeTruthy();
    expect(screen.getByText('No open waves').textContent).toBe('No open waves');
  });

  it('opens the Team view when Team is clicked and moves the pressed state to Team', async () => {
    const views = await renderLoadedApp();

    fireEvent.click(views.getByRole('button', { name: 'Plan' }));
    fireEvent.click(views.getByRole('button', { name: 'Team' }));

    expect(pressed(views.getByRole('button', { name: 'Team' }))).toBe('true');
    expect(pressed(views.getByRole('button', { name: 'Plan' }))).toBe('false');
    expect(await screen.findByRole('heading', { name: 'Team', level: 2 })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Plan', level: 2 })).toBeNull();
  });

  it('opens the Skills view when Skills is clicked and shows the skill folder message', async () => {
    const views = await renderLoadedApp();

    fireEvent.click(views.getByRole('button', { name: 'Skills' }));

    expect(pressed(views.getByRole('button', { name: 'Skills' }))).toBe('true');
    expect(await screen.findByRole('heading', { name: 'Skills', level: 2 })).toBeTruthy();
    expect(await screen.findByText('No skill folder found')).toBeTruthy();
  });

  it('returns to the board when the open view button is clicked again', async () => {
    const views = await renderLoadedApp();

    fireEvent.click(views.getByRole('button', { name: 'Team' }));
    expect(await screen.findByRole('heading', { name: 'Team', level: 2 })).toBeTruthy();

    fireEvent.click(views.getByRole('button', { name: 'Team' }));

    expect(pressed(views.getByRole('button', { name: 'Team' }))).toBe('false');
    expect(screen.queryByRole('heading', { name: 'Team', level: 2 })).toBeNull();
    // The board columns are back.
    expect(screen.getByRole('heading', { name: /^Queued/, level: 3 })).toBeTruthy();
  });
});
