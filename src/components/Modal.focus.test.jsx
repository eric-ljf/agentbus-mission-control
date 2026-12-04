import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Modal } from './Dialogs.jsx';
import HandoffTarget from './HandoffTarget.jsx';
import TaskBoard from './TaskBoard.jsx';

function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <Modal title="Example" onCancel={() => setOpen(false)}>
          <button type="button">First</button>
          <button type="button">Last</button>
        </Modal>
      )}
    </>
  );
}

describe('Modal keyboard behaviour', () => {
  it('traps Tab inside the dialog in both directions', () => {
    render(<Opener />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    const first = screen.getByRole('button', { name: 'First' });
    const last = screen.getByRole('button', { name: 'Last' });
    expect(document.activeElement).toBe(first);

    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('closes on Escape and returns focus to the opener', () => {
    render(<Opener />);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('HandoffTarget', () => {
  const agents = [
    { id: 'rumi', name: 'Rumi' },
    { id: 'hermes', name: 'Hermes' },
  ];

  it('uses the shared dialog, skips the current assignee and confirms the choice', () => {
    const onConfirm = vi.fn();
    render(<HandoffTarget task={{ id: 't', assigneeId: 'rumi' }} agents={agents} onConfirm={onConfirm} onCancel={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Hand off to…' })).toBeTruthy();
    const select = screen.getByLabelText('Receiving agent');
    expect(document.activeElement).toBe(select);
    expect([...select.options].map((o) => o.value)).toEqual(['hermes', '']);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onConfirm).toHaveBeenCalledWith('hermes');
  });

  it('cancels on Escape', () => {
    const onCancel = vi.fn();
    render(<HandoffTarget task={{ id: 't', assigneeId: null }} agents={agents} onConfirm={vi.fn()} onCancel={onCancel} />);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledOnce();
  });
});

describe('TaskBoard focus after a move', () => {
  it('puts focus back on the moved card in its new column', async () => {
    const task = {
      id: 'task-1',
      title: 'Move me',
      status: 'Queued',
      priority: 'Low',
      description: '',
      assigneeId: null,
      createdAt: '2025-01-01T00:00:00.000Z',
      needsAttention: false,
    };
    const noop = () => {};
    const onMove = vi.fn(async () => {});
    render(
      <DndContext>
        <TaskBoard
          tasks={[task]}
          agents={[]}
          onMove={onMove}
          onOpen={noop}
          onEdit={noop}
          onDelete={noop}
          onHandoff={noop}
          onApprove={noop}
          onReject={noop}
          onClearAttention={noop}
          requestReviewer={async () => null}
          requestVerdict={noop}
        />
      </DndContext>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Move to' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'In Progress' }));
    });
    expect(onMove).toHaveBeenCalledWith('task-1', 'In Progress', undefined);
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Move me'));
  });
});
