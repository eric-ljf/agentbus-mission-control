import { render, screen, within } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import { describe, expect, it } from 'vitest';
import TaskCard from './TaskCard.jsx';

const noop = () => {};

const baseTask = {
  id: 't2',
  title: 'Write tests',
  status: 'Queued',
  priority: 'High',
  description: '',
  assigneeId: null,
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

// TaskCard uses useDraggable, so it must render inside a DndContext.
function renderCard(task, dependencyInfo) {
  return render(
    <DndContext>
      <TaskCard task={task} agents={[]} dependencyInfo={dependencyInfo} {...handlers} />
    </DndContext>,
  );
}

describe('TaskCard dependency line', () => {
  it('lists the unfinished prerequisites after "Waits on" and shows no Ready marker', () => {
    renderCard(baseTask, {
      prerequisites: [
        { taskId: 't1', title: 'Design API', status: 'Done' },
        { taskId: 't3', title: 'Build API', status: 'In Progress' },
      ],
    });

    const line = screen.getByTestId('dependency-line-t2');
    expect(line.textContent).toBe('Waits on 1: Build API (In Progress)');
    expect(within(line).queryByText('Ready')).toBeNull();
  });

  it('shows Ready for a Queued card whose prerequisites are all Done', () => {
    renderCard(baseTask, {
      prerequisites: [
        { taskId: 't1', title: 'Design API', status: 'Done' },
        { taskId: 't5', title: 'Set up CI', status: 'Done' },
      ],
    });

    const line = screen.getByTestId('dependency-line-t2');
    expect(within(line).getByText('Ready').textContent).toBe('Ready');
    expect(line.textContent).toBe('Ready (2 prerequisites done)');
  });

  it('does not show Ready for a card that is not Queued, even when all prerequisites are Done', () => {
    renderCard(
      { ...baseTask, status: 'In Progress' },
      {
        prerequisites: [{ taskId: 't1', title: 'Design API', status: 'Done' }],
      },
    );

    const line = screen.getByTestId('dependency-line-t2');
    expect(line.textContent).toBe('1 prerequisite done');
    expect(within(line).queryByText('Ready')).toBeNull();
  });

  it('renders no dependency line without dependencyInfo or without prerequisites', () => {
    const { unmount } = renderCard(baseTask, undefined);
    expect(screen.queryByTestId('dependency-line-t2')).toBeNull();
    unmount();

    renderCard(baseTask, { prerequisites: [] });
    expect(screen.queryByTestId('dependency-line-t2')).toBeNull();
  });
});
