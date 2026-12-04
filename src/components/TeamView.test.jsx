import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import TeamView from './TeamView.jsx';

const agents = [
  { id: 'a1', name: 'Builder' },
  { id: 'a2', name: 'Reviewer' },
  { id: 'a3', name: 'Scout' },
];

const tasks = [
  { id: 't1', title: 'Build API', status: 'In Progress', phase: 'Executing', assigneeId: 'a1' },
  { id: 't2', title: 'Review API', status: 'In Review', phase: 'Reviewing', assigneeId: 'a2' },
  { id: 't3', title: 'Plan the release', status: 'Queued', phase: 'Planned', assigneeId: null },
  { id: 't4', title: 'Shipped feature', status: 'Done', phase: 'Completed', assigneeId: 'a1' },
];

describe('TeamView', () => {
  it('groups open tasks under each agent', () => {
    render(<TeamView agents={agents} tasks={tasks} />);

    const builder = screen.getByRole('list', { name: 'Builder open tasks' });
    expect(within(builder).getByText('Build API')).toBeTruthy();
    expect(within(builder).getByText('Status: In Progress')).toBeTruthy();

    const reviewer = screen.getByRole('list', { name: 'Reviewer open tasks' });
    expect(within(reviewer).getByText('Review API')).toBeTruthy();
    expect(within(reviewer).getByText('Phase: Reviewing')).toBeTruthy();
  });

  it('shows No open tasks for an agent with none', () => {
    render(<TeamView agents={agents} tasks={tasks} />);
    const scout = screen.getByRole('region', { name: 'Scout' });
    expect(within(scout).getByText('No open tasks')).toBeTruthy();
  });

  it('lists unassigned open tasks', () => {
    render(<TeamView agents={agents} tasks={tasks} />);
    const unassigned = screen.getByRole('list', { name: 'Unassigned open tasks' });
    expect(within(unassigned).getByText('Plan the release')).toBeTruthy();
  });

  it('does not show Done tasks', () => {
    render(<TeamView agents={agents} tasks={tasks} />);
    expect(screen.queryByText('Shipped feature')).toBeNull();
  });
});
