import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PlanView from './PlanView.jsx';
import { ApiError } from '../api/client.js';

const CHECKPOINT_REQUIRES = ['Every Task of the wave is Done through the Review_Gate'];

function row(overrides) {
  return {
    id: 'x',
    title: 'Task',
    status: 'Queued',
    phase: 'Planned',
    assigneeId: null,
    assigneeName: 'Unassigned',
    readiness: 'ready',
    reason: null,
    prerequisites: [],
    ...overrides,
  };
}

// Waves are listed out of order on purpose: the view must sort them by index.
const plan = {
  waves: [
    {
      index: 1,
      tasks: [
        row({
          id: 't3',
          title: 'Build API',
          readiness: 'waiting',
          reason: 'waiting_on',
          prerequisites: [{ taskId: 't1', title: 'Design API', status: 'Queued' }],
        }),
        row({ id: 't6', title: 'Release', status: 'Blocked', readiness: 'blocked', phase: 'Recovering' }),
      ],
      contextHandoff: [
        { taskId: 't1', title: 'Design API', latestHandoffNote: 'Use the v2 schema' },
        { taskId: 't2', title: 'Write schema', latestHandoffNote: null },
      ],
      checkpoint: { id: 'wave-1', status: 'blocked', requires: CHECKPOINT_REQUIRES },
    },
    {
      index: 0,
      tasks: [
        row({ id: 't1', title: 'Design API' }),
        row({ id: 't2', title: 'Write schema' }),
        row({
          id: 't5',
          title: 'Deploy',
          readiness: 'waiting',
          reason: 'needs_attention',
          needsAttention: true,
        }),
      ],
      contextHandoff: [],
      checkpoint: { id: 'wave-0', status: 'pending', requires: CHECKPOINT_REQUIRES },
    },
  ],
  hud: null,
  team: null,
};

describe('PlanView waves', () => {
  it('renders waves in ascending index order under "Wave N" headings', () => {
    render(<PlanView plan={plan} planLoaded onOpenTask={vi.fn()} />);

    const headings = screen
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
    expect(headings).toEqual(['Wave 0', 'Wave 1']);
  });

  it('shows the ready Tasks of Wave 0 as one "Ready to run in parallel" group', () => {
    render(<PlanView plan={plan} planLoaded onOpenTask={vi.fn()} />);

    const group = screen.getByRole('region', { name: 'Ready to run in parallel (2)' });
    expect(within(group).getByText('Design API')).toBeTruthy();
    expect(within(group).getByText('Write schema')).toBeTruthy();
    // Only Wave 0 has ready Tasks, so there is exactly one such group.
    expect(screen.getAllByRole('region', { name: /Ready to run in parallel/ })).toHaveLength(1);
  });

  it('shows the reason each waiting Task is waiting', () => {
    render(<PlanView plan={plan} planLoaded onOpenTask={vi.fn()} />);

    expect(screen.getByText('Waiting on Design API').textContent).toBe('Waiting on Design API');
    expect(screen.getByText('Waiting: needs attention').textContent).toBe('Waiting: needs attention');
  });

  it('shows the wave checkpoint label for pending and blocked waves', () => {
    render(<PlanView plan={plan} planLoaded onOpenTask={vi.fn()} />);

    expect(screen.getByText('Checkpoint pending').textContent).toBe('Checkpoint pending');
    expect(screen.getByText('Checkpoint blocked').textContent).toBe('Checkpoint blocked');
  });

  it('shows each prerequisite handoff note, or "no handoff note" when there is none', () => {
    render(<PlanView plan={plan} planLoaded onOpenTask={vi.fn()} />);

    expect(screen.getByText('Use the v2 schema').textContent).toBe('Use the v2 schema');
    expect(screen.getByText('no handoff note').textContent).toBe('no handoff note');
  });

  it('calls onOpenTask with the Task id when its title is clicked', () => {
    const onOpenTask = vi.fn();
    render(<PlanView plan={plan} planLoaded onOpenTask={onOpenTask} />);

    fireEvent.click(screen.getByRole('button', { name: 'Design API' }));

    expect(onOpenTask).toHaveBeenCalledWith('t1');
  });
});

describe('PlanView empty and error states', () => {
  it('shows "No open waves" for a plan with no waves', () => {
    render(<PlanView plan={{ waves: [], hud: null, team: null }} planLoaded onOpenTask={vi.fn()} />);

    expect(screen.getByText('No open waves').textContent).toBe('No open waves');
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
  });

  it('shows the cycle as an alert and no waves when the plan reports a dependency cycle', () => {
    render(
      <PlanView
        plan={null}
        planLoaded
        cycle={[
          { id: 't1', title: 'Design API' },
          { id: 't3', title: 'Build API' },
          { id: 't1', title: 'Design API' },
        ]}
        onOpenTask={vi.fn()}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Dependency cycle: Design API -> Build API -> Design API');
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('shows the load error with a Retry control that calls onRetry', () => {
    const onRetry = vi.fn();
    render(
      <PlanView
        plan={null}
        planError={new ApiError({ code: 'internal', message: 'Request failed (500)' })}
        planLoaded={false}
        onOpenTask={vi.fn()}
        onRetry={onRetry}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Could not load the plan. Request failed (500)');
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));

    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
