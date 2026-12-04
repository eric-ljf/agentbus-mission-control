import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ExecutionHud from './ExecutionHud.jsx';

const plan = {
  waves: [],
  hud: {
    currentWave: 0,
    counts: { ready: 2, waiting: 1, blocked: 1, active: 2, done: 3 },
    ready: [],
    waiting: [],
    blocked: [],
    active: [
      {
        taskId: 't4',
        title: 'Build API',
        assigneeName: 'Ada',
        phase: 'Verifying',
        startedBeforeDependencies: true,
      },
      {
        taskId: 't5',
        title: 'Write docs',
        assigneeName: 'Unassigned',
        phase: 'Executing',
        startedBeforeDependencies: false,
      },
    ],
  },
  team: null,
};

// Returns the value shown next to a count label such as "Ready".
function countOf(label) {
  return screen.getByText(label, { selector: 'dt' }).nextElementSibling.textContent;
}

describe('ExecutionHud counts and wave', () => {
  it('shows the current wave and the Ready, Waiting, Blocked and Active counts as labelled text', () => {
    render(<ExecutionHud plan={plan} />);

    expect(screen.getByText('Wave 0').textContent).toBe('Wave 0');
    expect(countOf('Ready')).toBe('2');
    expect(countOf('Waiting')).toBe('1');
    expect(countOf('Blocked')).toBe('1');
    expect(countOf('Active')).toBe('2');
  });
});

describe('ExecutionHud active Tasks', () => {
  it('lists each active Task with its agent and phase', () => {
    render(<ExecutionHud plan={plan} />);

    const list = screen.getByRole('list', { name: 'Active tasks' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText('Agent: Ada').textContent).toBe('Agent: Ada');
    expect(within(items[0]).getByText('Phase: Verifying').textContent).toBe('Phase: Verifying');
    expect(within(items[1]).getByText('Agent: Unassigned').textContent).toBe('Agent: Unassigned');
  });

  it('flags only the Task that started before its dependencies completed', () => {
    render(<ExecutionHud plan={plan} />);

    const flagged = screen.getByText('Build API').closest('li');
    const unflagged = screen.getByText('Write docs').closest('li');
    expect(within(flagged).getByText('Started before dependencies completed').textContent).toBe(
      'Started before dependencies completed',
    );
    expect(within(unflagged).queryByText('Started before dependencies completed')).toBeNull();
    expect(screen.getAllByText('Started before dependencies completed')).toHaveLength(1);
  });
});

describe('ExecutionHud empty and unloaded states', () => {
  it('shows "Plan not loaded" and no counts when the plan is null', () => {
    render(<ExecutionHud plan={null} />);

    expect(screen.getByText('Plan not loaded').textContent).toBe('Plan not loaded');
    expect(screen.queryByText('Ready', { selector: 'dt' })).toBeNull();
  });

  it('shows "No open work" and zero counts for a plan with no open Tasks', () => {
    const empty = {
      waves: [],
      hud: {
        currentWave: null,
        counts: { ready: 0, waiting: 0, blocked: 0, active: 0, done: 4 },
        ready: [],
        waiting: [],
        blocked: [],
        active: [],
      },
      team: null,
    };
    render(<ExecutionHud plan={empty} />);

    expect(screen.getByText('No open work').textContent).toBe('No open work');
    expect(screen.getByText('None').textContent).toBe('None');
    expect(countOf('Ready')).toBe('0');
    expect(countOf('Waiting')).toBe('0');
    expect(countOf('Blocked')).toBe('0');
    expect(countOf('Active')).toBe('0');
  });
});
