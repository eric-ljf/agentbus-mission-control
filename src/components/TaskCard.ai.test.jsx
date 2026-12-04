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

  it('shows an API error on the card', async () => {
    renderCard({ onRunAi: async () => Promise.reject(new Error('Real AI execution failed')) });
    fireEvent.click(screen.getByRole('button', { name: 'Run AI' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Real AI execution failed');
  });
});
