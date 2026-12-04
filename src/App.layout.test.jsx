import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.jsx';

const task = {
  id: 't1',
  title: 'Draft the export API changes',
  description: 'Add paging.',
  status: 'Queued',
  priority: 'High',
  assigneeId: null,
  createdAt: 1_700_000_000_000,
  needsAttention: false,
  consecutiveRejections: 0,
  phase: 'Planned',
  worktree: null,
  latestVerdict: null,
};

const row = { id: 't1', title: task.title, status: 'Queued', assigneeName: 'Unassigned', phase: 'Planned', readiness: 'ready', reason: null, prerequisites: [] };

const GET = {
  '/api/agents': () => [],
  '/api/tasks': () => [task],
  '/api/tasks/t1': () => ({ task: { ...task, worktreeStatus: { status: 'not_configured', pathExists: null } }, prerequisites: [], dependents: [], recoveries: [], handoffs: [], verdicts: [], history: [] }),
  '/api/tasks/t1/timeline': () => ({ taskExists: true, items: [] }),
  '/api/simulator': () => ({ enabled: false }),
  '/api/plan': () => ({
    waves: [{ index: 0, tasks: [row], handoff: [], checkpoint: { id: 'wave-0', status: 'pending', requires: [] } }],
    hud: { currentWave: 0, counts: { ready: 1, waiting: 0, blocked: 0, active: 0, done: 0 }, ready: [row], waiting: [], blocked: [], active: [] },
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
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      const { pathname } = new URL(url, 'http://localhost');
      return GET[pathname] ? json(GET[pathname]()) : json({ error: { code: 'not_found', message: pathname } }, 404);
    }),
  );
  vi.stubGlobal('EventSource', IdleEventSource);
});

afterEach(() => vi.unstubAllGlobals());

const tab = (name) => within(screen.getByRole('tablist', { name: 'Inspector' })).getByRole('tab', { name });

describe('workspace and inspector layout', () => {
  it('shows Activity in the inspector until a task is opened', async () => {
    render(<App />);
    await screen.findByText('Draft the export API changes', { selector: 'button.task-title' });
    expect(tab('Task').disabled).toBe(true);
    expect(tab('Activity').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel', { name: 'Activity' }).hidden).toBe(false);
  });

  it('opens a task in the Task tab, switches back to Activity and keeps the task one tab away', async () => {
    render(<App />);
    fireEvent.click(await screen.findByText('Draft the export API changes', { selector: 'button.task-title' }));
    const taskTab = await waitFor(() => tab(/^Task: Draft the export API changes/));
    expect(taskTab.getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByRole('heading', { name: 'Draft the export API changes', level: 2 })).toBeTruthy();

    fireEvent.click(tab('Activity'));
    expect(tab('Activity').getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('inspector-panel-task').hidden).toBe(true);
    expect(document.getElementById('inspector-panel-activity').hidden).toBe(false);

    fireEvent.click(tab(/^Task:/));
    expect(tab(/^Task:/).getAttribute('aria-selected')).toBe('true');
  });

  it('moves between the inspector tabs with the arrow keys', async () => {
    render(<App />);
    fireEvent.click(await screen.findByText('Draft the export API changes', { selector: 'button.task-title' }));
    await waitFor(() => expect(tab(/^Task:/).getAttribute('aria-selected')).toBe('true'));
    fireEvent.keyDown(tab(/^Task:/), { key: 'ArrowRight' });
    expect(tab('Activity').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('Activity'));
    fireEvent.keyDown(tab('Activity'), { key: 'ArrowLeft' });
    expect(tab(/^Task:/).getAttribute('aria-selected')).toBe('true');
  });

  it('closing the task returns the inspector to Activity', async () => {
    render(<App />);
    fireEvent.click(await screen.findByText('Draft the export API changes', { selector: 'button.task-title' }));
    await screen.findByRole('heading', { name: 'Draft the export API changes', level: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(tab('Task').disabled).toBe(true);
    expect(tab('Activity').getAttribute('aria-selected')).toBe('true');
  });

  it('opens Plan in the workspace in place of the board, and a task from Plan keeps Plan open', async () => {
    render(<App />);
    const views = within(await screen.findByRole('group', { name: 'Views' }));
    fireEvent.click(views.getByRole('button', { name: 'Plan' }));
    const workspace = screen.getByRole('region', { name: 'Workspace' });
    expect(await within(workspace).findByRole('heading', { name: 'Plan', level: 2 })).toBeTruthy();
    expect(within(workspace).queryByRole('heading', { name: /^Queued/, level: 3 })).toBeNull();

    fireEvent.click(within(workspace).getByRole('button', { name: 'Draft the export API changes' }));
    await waitFor(() => expect(tab(/^Task:/).getAttribute('aria-selected')).toBe('true'));
    expect(views.getByRole('button', { name: 'Plan' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(views.getByRole('button', { name: 'Board' }));
    expect(views.getByRole('button', { name: 'Board' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(workspace).getByRole('heading', { name: /^Queued/, level: 3 })).toBeTruthy();
  });

  it('keeps Edit, Handoff and Delete in the card More menu', async () => {
    render(<App />);
    await screen.findByText('Draft the export API changes', { selector: 'button.task-title' });
    const card = screen.getByTestId('task-card-t1');
    expect(within(card).queryByRole('button', { name: 'Edit' })).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'More' }));
    const menu = within(card).getByRole('list', { name: 'More actions for Draft the export API changes' });
    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual(['Edit', 'Handoff', 'Delete']);
    fireEvent.click(within(menu).getByRole('button', { name: 'Edit' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('closes the More menu on Escape and returns focus to it', async () => {
    render(<App />);
    await screen.findByText('Draft the export API changes', { selector: 'button.task-title' });
    const card = screen.getByTestId('task-card-t1');
    const more = within(card).getByRole('button', { name: 'More' });
    fireEvent.click(more);
    const edit = within(card).getByRole('button', { name: 'Edit' });
    edit.focus();
    fireEvent.keyDown(edit, { key: 'Escape' });
    expect(within(card).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(document.activeElement).toBe(more);
  });
});
