import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import WorktreePanel from './WorktreePanel.jsx';

const recordedTask = {
  id: 't1',
  title: 'Ship feature',
  status: 'In Progress',
  worktree: { path: '/work/ship', branch: 'feature/ship' },
};

const unconfiguredTask = { id: 't2', title: 'Plan', status: 'Queued', worktree: null };

const submitButton = () => screen.getByRole('button', { name: 'Save worktree' });

describe('WorktreePanel', () => {
  it('shows Git unavailable with the reason and still accepts a worktree', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <WorktreePanel
        task={recordedTask}
        gitStatus={{ state: 'unavailable', reason: 'no_git_directory' }}
        onSave={onSave}
        onClear={vi.fn()}
      />,
    );

    expect(screen.getByText('Git unavailable', { exact: true })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain(
      'no Git repository was found at or above the project folder',
    );

    expect(submitButton().disabled).toBe(false);
    const pathInput = screen.getByLabelText('Worktree path');
    const branchInput = screen.getByLabelText('Branch');
    expect(pathInput.disabled).toBe(false);
    expect(branchInput.disabled).toBe(false);

    fireEvent.change(pathInput, { target: { value: '/work/ship-2' } });
    fireEvent.change(branchInput, { target: { value: 'feature/ship-2' } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith({ path: '/work/ship-2', branch: 'feature/ship-2' });
  });

  it('shows the worktree recorded state with its path and branch when Git is available', () => {
    render(
      <WorktreePanel
        task={recordedTask}
        gitStatus={{ state: 'available', root: '/work', branch: 'main', detached: false }}
        onSave={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    expect(screen.getByText('worktree recorded', { exact: true })).toBeTruthy();
    expect(screen.getByText('/work/ship', { exact: true })).toBeTruthy();
    expect(screen.getByText('feature/ship', { exact: true })).toBeTruthy();
    expect(screen.queryByText('Git unavailable', { exact: true })).toBeNull();
  });

  it('shows the field errors for an empty path and an invalid branch and does not save', () => {
    const onSave = vi.fn();
    render(
      <WorktreePanel task={recordedTask} gitStatus={null} onSave={onSave} onClear={vi.fn()} />,
    );
    fireEvent.change(screen.getByLabelText('Worktree path'), { target: { value: '   ' } });
    fireEvent.change(screen.getByLabelText('Branch'), { target: { value: 'feature/bad branch' } });
    fireEvent.click(submitButton());

    expect(screen.getByText('Worktree path is required')).toBeTruthy();
    expect(screen.getByText(/Branch may contain only letters, digits/)).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('shows the Clear control only when a worktree is set and calls onClear', async () => {
    const onClear = vi.fn().mockResolvedValue(undefined);
    const { unmount } = render(
      <WorktreePanel task={recordedTask} gitStatus={null} onSave={vi.fn()} onClear={onClear} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear worktree' }));
    await waitFor(() => expect(onClear).toHaveBeenCalledTimes(1));
    unmount();

    render(
      <WorktreePanel task={unconfiguredTask} gitStatus={null} onSave={vi.fn()} onClear={onClear} />,
    );
    expect(screen.queryByRole('button', { name: 'Clear worktree' })).toBeNull();
  });

  it('shows the not configured state when a Task has no worktree', () => {
    render(
      <WorktreePanel
        task={unconfiguredTask}
        gitStatus={{ state: 'available', root: '/work', branch: 'main', detached: false }}
        onSave={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    expect(screen.getByText('not configured', { exact: true })).toBeTruthy();
    expect(screen.getByText('No worktree is recorded for this Task.')).toBeTruthy();
  });
});
