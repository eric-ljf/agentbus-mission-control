import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ResetControl from './ResetControl.jsx';

describe('ResetControl', () => {
  it('focuses Cancel, not Confirm, when the confirmation opens', () => {
    render(<ResetControl onReset={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('does not reset when the focused button is activated', () => {
    const onReset = vi.fn();
    render(<ResetControl onReset={onReset} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    fireEvent.click(document.activeElement);
    expect(onReset).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy();
  });

  it('resets only after Confirm reset', async () => {
    const onReset = vi.fn(async () => {});
    render(<ResetControl onReset={onReset} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reset' }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});
