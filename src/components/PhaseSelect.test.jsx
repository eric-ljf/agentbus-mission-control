import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PhaseSelect from './PhaseSelect.jsx';
import { phaseOptions } from '../lib/selectors.js';

const CURRENT_PHASE = {
  Queued: 'Planned',
  'In Progress': 'Executing',
  Blocked: 'Recovering',
  'In Review': 'Reviewing',
  Done: 'Completed',
};

const optionValues = (select) => Array.from(select.options).map((o) => o.value);

describe('PhaseSelect', () => {
  it.each(Object.keys(CURRENT_PHASE))('lists exactly the permitted phases for %s', (status) => {
    render(
      <PhaseSelect
        task={{ id: 't1', status, phase: CURRENT_PHASE[status] }}
        onChange={vi.fn()}
      />,
    );
    const select = screen.getByLabelText('Change phase');
    expect(optionValues(select)).toEqual(phaseOptions(status));
  });

  it('shows Executing, Verifying and Recovering for an In Progress task and leaves the select enabled', () => {
    render(
      <PhaseSelect task={{ id: 't1', status: 'In Progress', phase: 'Executing' }} onChange={vi.fn()} />,
    );
    const select = screen.getByLabelText('Change phase');
    expect(optionValues(select)).toEqual(['Executing', 'Verifying', 'Recovering']);
    expect(select.disabled).toBe(false);
  });

  it('shows Planned only and disables the select with the reason for a Queued task', () => {
    render(<PhaseSelect task={{ id: 't1', status: 'Queued', phase: 'Planned' }} onChange={vi.fn()} />);
    const select = screen.getByLabelText('Change phase');
    expect(optionValues(select)).toEqual(['Planned']);
    expect(select.disabled).toBe(true);
    expect(screen.getByText('Only Planned is permitted while the Task is Queued.')).toBeTruthy();
  });

  it('shows the current phase label', () => {
    render(<PhaseSelect task={{ id: 't1', status: 'In Progress', phase: 'Verifying' }} onChange={vi.fn()} />);
    expect(screen.getByText('Verifying', { selector: '.coord-value' })).toBeTruthy();
  });

  it('shows the error and returns to the previous phase when the change fails', async () => {
    const onChange = vi.fn().mockRejectedValue(new Error('Phase change was rejected'));
    render(<PhaseSelect task={{ id: 't1', status: 'In Progress', phase: 'Executing' }} onChange={onChange} />);
    const select = screen.getByLabelText('Change phase');
    fireEvent.change(select, { target: { value: 'Verifying' } });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Phase change was rejected');
    expect(onChange).toHaveBeenCalledWith('Verifying');
    expect(select.value).toBe('Executing');
  });

  it('calls onChange with the new phase when the change succeeds', async () => {
    const onChange = vi.fn().mockResolvedValue(undefined);
    render(<PhaseSelect task={{ id: 't1', status: 'In Progress', phase: 'Executing' }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Change phase'), { target: { value: 'Recovering' } });
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(onChange).toHaveBeenCalledWith('Recovering');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
