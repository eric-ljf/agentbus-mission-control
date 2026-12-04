import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import { describe, expect, it, vi } from 'vitest';
import TaskCard from './TaskCard.jsx';

const noop = () => {};
const task = {
  id: 'task-ai',
  title: 'Run the deployment check',
  status: 'In Progress',
  priority: 'High',
  description: 'Inspect the app.',
  assigneeId: 'antigravity',
  createdAt: '2025-01-02T00:00:00.000Z',
  needsAttention: false,
};

const handlers = {
  onMoveRequest: noop,
  onOpen: noop,
  onEdit: noop,
  onDelete: noop,
  onHandoff: noop,
  onApprove: noop,
  onReject: noop,
  onClearAttention: noop,
};

function renderCard(overrides = {}) {
  return render(
    <DndContext>
      <TaskCard task={task} agents={[]} {...handlers} {...overrides} />
    </DndContext>,
  );
}

describe('TaskCard real AI action', () => {
  it('runs AI for an assigned In Progress task', async () => {
    const onRunAi = vi.fn(async () => {});
    renderCard({ onRunAi });

    fireEvent.click(screen.getByRole('button', { name: 'Run AI' }));

    expect(onRunAi).toHaveBeenCalledWith('task-ai');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Run AI' })).toBeTruthy());
  });

  it('does not show Run AI for a queued or unassigned task', () => {
    const { rerender } = renderCard({ onRunAi: vi.fn() });
    expect(screen.getByRole('button', { name: 'Run AI' })).toBeTruthy();

    rerender(
      <DndContext>
        <TaskCard
          task={{ ...task, status: 'Queued' }}
          agents={[]}
          {...handlers}
          onRunAi={vi.fn()}
        />
      </DndContext>,
    );
    expect(screen.queryByRole('button', { name: 'Run AI' })).toBeNull();

    rerender(
      <DndContext>
        <TaskCard
          task={{ ...task, assigneeId: null }}
          agents={[]}
          {...handlers}
          onRunAi={vi.fn()}
        />
      </DndContext>,
    );
    expect(screen.queryByRole('button', { name: 'Run AI' })).toBeNull();
  });

  it('shows a failed run with a Dismiss button', () => {
    const onDismissAi = vi.fn();
    renderCard({
      onRunAi: vi.fn(),
      aiRun: { status: 'failed', error: 'Real AI execution failed' },
      onDismissAi,
    });
    expect(screen.getByRole('alert').textContent).toContain('Real AI execution failed');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismissAi).toHaveBeenCalledWith('task-ai');
  });

  it('shows elapsed time and Cancel while running, and locks conflicting actions', () => {
    const onCancelAi = vi.fn();
    renderCard({
      onRunAi: vi.fn(),
      aiRun: { status: 'running', startedAt: Date.now() - 12_000 },
      onCancelAi,
    });
    expect(screen.getByText(/AI running… 1[2-3]s/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run AI' })).toBeNull();
    for (const name of ['Move to', 'Edit', 'Handoff', 'Delete']) {
      expect(screen.getByRole('button', { name }).disabled).toBe(true);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancelAi).toHaveBeenCalledWith('task-ai');
  });

  it('keeps showing a running run after the task left In Progress', () => {
    renderCard({
      task: { ...task, status: 'In Review' },
      onRunAi: vi.fn(),
      aiRun: { status: 'running', startedAt: Date.now() },
    });
    expect(screen.getByText(/AI running/)).toBeTruthy();
  });

  it('renders an invalid creation date as text instead of crashing', () => {
    renderCard({ task: { ...task, createdAt: 'not a date' }, onRunAi: vi.fn() });
    expect(screen.getByText('not a date')).toBeTruthy();
  });
});
