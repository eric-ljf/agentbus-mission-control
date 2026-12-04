import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import DependencyPanel from './DependencyPanel.jsx';
import { ApiError } from '../api/client.js';

const tasks = [
  { id: 't1', title: 'Design API', status: 'Done' },
  { id: 't2', title: 'Write tests', status: 'Queued' },
  { id: 't3', title: 'Build API', status: 'In Progress' },
  { id: 't4', title: 'Docs', status: 'Queued' },
  { id: 't5', title: 'Deploy', status: 'Blocked' },
];

const task = tasks[1];

const prerequisites = [
  { taskId: 't1', title: 'Design API', status: 'Done' },
  { taskId: 't3', title: 'Build API', status: 'In Progress' },
];

describe('DependencyPanel prerequisites', () => {
  it('lists each prerequisite with a Done or Unfinished label', () => {
    render(<DependencyPanel task={task} prerequisites={prerequisites} tasks={tasks} />);

    const designItem = screen.getByText('Design API').closest('li');
    const buildItem = screen.getByText('Build API').closest('li');
    expect(within(designItem).getByText('Done').textContent).toBe('Done');
    expect(within(buildItem).getByText('Unfinished').textContent).toBe('Unfinished');
  });

  it('shows "No prerequisites" when the Task has none', () => {
    render(<DependencyPanel task={task} prerequisites={[]} tasks={tasks} />);

    expect(screen.getByText('No prerequisites').textContent).toBe('No prerequisites');
  });

  it('removes a prerequisite by calling onRemoveDependency with its id', async () => {
    const onRemove = vi.fn().mockResolvedValue(undefined);
    render(
      <DependencyPanel
        task={task}
        prerequisites={prerequisites}
        tasks={tasks}
        onRemoveDependency={onRemove}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove prerequisite Build API' }));

    await waitFor(() => expect(onRemove).toHaveBeenCalledWith('t3'));
  });
});

describe('DependencyPanel add form', () => {
  it('lists candidate Tasks, excluding this Task and its existing prerequisites', () => {
    render(
      <DependencyPanel
        task={task}
        prerequisites={prerequisites}
        tasks={tasks}
        onAddDependency={vi.fn()}
      />,
    );

    const select = screen.getByLabelText('Add prerequisite');
    const options = within(select)
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(options).toEqual(['Choose a task', 'Docs (Queued)', 'Deploy (Blocked)']);
  });

  it('keeps the add button disabled until a Task is chosen', () => {
    render(
      <DependencyPanel
        task={task}
        prerequisites={prerequisites}
        tasks={tasks}
        onAddDependency={vi.fn()}
      />,
    );

    const button = screen.getByRole('button', { name: 'Add dependency' });
    expect(button.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Add prerequisite'), { target: { value: 't5' } });
    expect(button.disabled).toBe(false);
  });

  it('shows a rejected cycle error at the top of the form and keeps the selection', async () => {
    const message = 'Dependency cycle: Write tests -> Docs -> Write tests';
    const onAdd = vi.fn().mockRejectedValue(
      new ApiError({ code: 'conflict', reason: 'dependency_cycle', message }),
    );
    render(
      <DependencyPanel
        task={task}
        prerequisites={prerequisites}
        tasks={tasks}
        onAddDependency={onAdd}
      />,
    );

    const select = screen.getByLabelText('Add prerequisite');
    fireEvent.change(select, { target: { value: 't4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add dependency' }));

    const alert = await screen.findByRole('alert');
    expect(onAdd).toHaveBeenCalledWith('t4');
    expect(alert.textContent).toBe(message);
    expect(alert.getAttribute('data-reason')).toBe('dependency_cycle');
    // The error sits above the add form.
    expect(alert.compareDocumentPosition(select) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(select.value).toBe('t4');
    expect(screen.getByRole('button', { name: 'Add dependency' }).disabled).toBe(false);
  });
});

describe('DependencyPanel for a Done Task', () => {
  it('shows the no-new-prerequisites note and no add form', () => {
    const done = { id: 't1', title: 'Design API', status: 'Done' };
    render(
      <DependencyPanel
        task={done}
        prerequisites={[]}
        tasks={tasks}
        onAddDependency={vi.fn()}
        onRemoveDependency={vi.fn()}
      />,
    );

    expect(screen.getByText('A Done task cannot gain new prerequisites.').textContent).toBe(
      'A Done task cannot gain new prerequisites.',
    );
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add dependency' })).toBeNull();
  });
});
