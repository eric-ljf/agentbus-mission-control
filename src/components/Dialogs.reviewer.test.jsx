import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ReviewerPrompt, VerdictDialog, defaultReviewer, reviewerChoices } from './Dialogs.jsx';

const agents = [
  { id: 'rumi', name: 'Rumi', status: 'online' },
  { id: 'hermes', name: 'Hermes', status: 'online' },
  { id: 'antigravity', name: 'Antigravity', status: 'busy' },
];

const optionValues = (select) => within(select).getAllByRole('option').map((o) => o.value);

describe('reviewer helpers', () => {
  it('never offer the assignee', () => {
    expect(reviewerChoices(agents, 'rumi').map((a) => a.id)).toEqual(['hermes', 'antigravity']);
    expect(defaultReviewer(agents, 'rumi', ['rumi'])).toBe('hermes');
    expect(defaultReviewer(agents, 'antigravity', ['rumi'])).toBe('rumi');
    expect(defaultReviewer(agents, 'antigravity', [null, 'hermes'])).toBe('hermes');
    expect(defaultReviewer([], 'x')).toBe('');
  });
});

describe('ReviewerPrompt', () => {
  it('preselects Rumi and leaves the assignee out of the list', () => {
    render(<ReviewerPrompt agents={agents} assigneeId="antigravity" onConfirm={vi.fn()} onCancel={vi.fn()} />);
    const select = screen.getByLabelText('Reviewer');
    expect(select.value).toBe('rumi');
    expect(optionValues(select)).not.toContain('antigravity');
  });

  it('picks another agent when Rumi is the assignee', () => {
    const onConfirm = vi.fn();
    render(<ReviewerPrompt agents={agents} assigneeId="rumi" onConfirm={onConfirm} onCancel={vi.fn()} />);
    const select = screen.getByLabelText('Reviewer');
    expect(select.value).toBe('hermes');
    expect(optionValues(select)).not.toContain('rumi');
    fireEvent.click(screen.getByRole('button', { name: 'Move to In Review' }));
    expect(onConfirm).toHaveBeenCalledWith('hermes');
  });
});

describe('VerdictDialog', () => {
  it('defaults to the reviewer named on the task and hides the assignee', () => {
    const task = { id: 't1', title: 'Ship it', assigneeId: 'antigravity', reviewerId: 'hermes' };
    render(<VerdictDialog task={task} agents={agents} onSubmit={vi.fn()} onCancel={vi.fn()} />);
    const select = screen.getByLabelText('Reviewer');
    expect(select.value).toBe('hermes');
    expect(optionValues(select)).not.toContain('antigravity');
  });

  it('falls back from a stale reviewer that is now the assignee', () => {
    const task = { id: 't1', title: 'Ship it', assigneeId: 'rumi', reviewerId: 'rumi' };
    render(<VerdictDialog task={task} agents={agents} onSubmit={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByLabelText('Reviewer').value).toBe('hermes');
  });
});
