import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import RecoveryForm from './RecoveryForm.jsx';

const inProgress = { id: 't1', title: 'Build API', status: 'In Progress' };
const blocked = { id: 't2', title: 'Deploy', status: 'Blocked' };

const fillForm = ({ failure = '', attempted = '', safeNextAction = '' }) => {
  fireEvent.change(screen.getByLabelText('Failure'), { target: { value: failure } });
  fireEvent.change(screen.getByLabelText('Attempted action'), { target: { value: attempted } });
  fireEvent.change(screen.getByLabelText('Safe next action'), { target: { value: safeNextAction } });
};

const submitButton = () => screen.getByRole('button', { name: 'Record recovery' });

describe('RecoveryForm', () => {
  it.each([
    ['In Progress', inProgress],
    ['Blocked', blocked],
  ])('renders the recovery form for a %s task', (_label, task) => {
    render(<RecoveryForm task={task} onSubmit={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Recovery' })).toBeTruthy();
    expect(screen.getByLabelText('Next action')).toBeTruthy();
    expect(submitButton()).toBeTruthy();
  });

  it.each([
    ['Queued', { id: 't3', status: 'Queued' }],
    ['In Review', { id: 't4', status: 'In Review' }],
    ['Done', { id: 't5', status: 'Done' }],
  ])('hides the form for a %s task', (_label, task) => {
    const { container } = render(<RecoveryForm task={task} onSubmit={vi.fn()} />);
    expect(
      screen.getByText('Recovery is available only for In Progress or Blocked tasks.'),
    ).toBeTruthy();
    expect(container.querySelector('form')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record recovery' })).toBeNull();
  });

  it('offers the five next actions', () => {
    render(<RecoveryForm task={inProgress} onSubmit={vi.fn()} />);
    const options = Array.from(screen.getByLabelText('Next action').options).map((o) => o.textContent);
    expect(options).toEqual(['Retry', 'Reassign', 'Requeue', 'Await dependency', 'Escalate']);
  });

  it('shows a required message for each empty text field and does not submit', () => {
    const onSubmit = vi.fn();
    render(<RecoveryForm task={inProgress} onSubmit={onSubmit} />);
    fireEvent.click(submitButton());
    expect(screen.getByText('Failure is required')).toBeTruthy();
    expect(screen.getByText('Attempted action is required')).toBeTruthy();
    expect(screen.getByText('Safe next action is required')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits trimmed values once when the form is valid', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<RecoveryForm task={inProgress} onSubmit={onSubmit} />);
    fillForm({
      failure: '  Build step failed  ',
      attempted: ' Re-ran the build ',
      safeNextAction: ' Ask the reviewer ',
    });
    fireEvent.change(screen.getByLabelText('Next action'), { target: { value: 'escalate' } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      failure: 'Build step failed',
      attempted: 'Re-ran the build',
      nextAction: 'escalate',
      safeNextAction: 'Ask the reviewer',
    });
  });

  it('places a rejected field error beside that field and keeps the typed values', async () => {
    const onSubmit = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('Safe next action must name a concrete step'), {
          field: 'safeNextAction',
        }),
      );
    render(<RecoveryForm task={inProgress} onSubmit={onSubmit} />);
    fillForm({
      failure: 'Build step failed',
      attempted: 'Re-ran the build',
      safeNextAction: 'Do something',
    });
    fireEvent.click(submitButton());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Safe next action must name a concrete step');
    const field = screen.getByLabelText('Safe next action');
    expect(field.parentElement.contains(alert)).toBe(true);
    expect(field.getAttribute('aria-describedby').split(' ')).toContain(alert.id);
    expect(screen.getByLabelText('Failure').value).toBe('Build step failed');
    expect(screen.getByLabelText('Attempted action').value).toBe('Re-ran the build');
    expect(field.value).toBe('Do something');
  });

  it('shows a rejection without a field at the top of the form', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error('Server could not save the recovery'));
    const { container } = render(<RecoveryForm task={inProgress} onSubmit={onSubmit} />);
    fillForm({ failure: 'Build step failed', attempted: 'Re-ran', safeNextAction: 'Retry later' });
    fireEvent.click(submitButton());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Server could not save the recovery');
    expect(alert.parentElement).toBe(container.querySelector('form'));
  });

  it('lists prior records newest first with their next action labels', () => {
    const records = [
      {
        id: 'r1',
        seq: 1,
        at: Date.parse('2024-01-01T10:00:00Z'),
        nextAction: 'retry',
        failure: 'Old failure',
        attempted: 'Old attempt',
        safeNextAction: 'Old safe step',
      },
      {
        id: 'r2',
        seq: 2,
        at: Date.parse('2024-01-02T10:00:00Z'),
        nextAction: 'escalate',
        failure: 'New failure',
        attempted: 'New attempt',
        safeNextAction: 'New safe step',
      },
    ];
    render(<RecoveryForm task={inProgress} records={records} onSubmit={vi.fn()} />);
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText('Escalate')).toBeTruthy();
    expect(within(items[0]).getByText('New failure')).toBeTruthy();
    expect(within(items[1]).getByText('Retry')).toBeTruthy();
    expect(within(items[1]).getByText('Old failure')).toBeTruthy();
  });
});
