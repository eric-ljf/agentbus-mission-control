import { describe, expect, it, vi } from 'vitest';
import { createSse } from './sse.js';

/** Minimal req/res pair for the SSE handler. */
function connect(sse) {
  const writes = [];
  const listeners = {};
  const res = {
    status: () => res,
    set: () => res,
    flushHeaders: () => {},
    write: (chunk) => writes.push(chunk),
    end: vi.fn(),
  };
  const req = { on: (ev, fn) => (listeners[ev] = fn) };
  sse.handler(req, res);
  return { writes, res, disconnect: () => listeners.close?.() };
}

const signals = (writes) =>
  writes.filter((w) => w.startsWith('data: ')).map((w) => JSON.parse(w.slice(6)).kind);

describe('SSE hub', () => {
  it('merges the signals of one turn so each kind is sent once', () => {
    const queue = [];
    const sse = createSse({ defer: (fn) => queue.push(fn) });
    const client = connect(sse);

    sse.notify({ events: [{ type: 'task_created' }] }); // from the Store
    sse.broadcast('tasks', 'activity'); // from the route
    sse.broadcast('agents');
    expect(queue).toHaveLength(1);
    queue.shift()();

    expect(signals(client.writes)).toEqual(['tasks', 'activity', 'agents']);
  });

  it('sends nothing for a Store change without events', () => {
    const queue = [];
    const sse = createSse({ defer: (fn) => queue.push(fn) });
    connect(sse);
    sse.notify({ events: [] });
    expect(queue).toHaveLength(0);
  });

  it('stops writing to a client after it disconnects', () => {
    const queue = [];
    const sse = createSse({ defer: (fn) => queue.push(fn) });
    const client = connect(sse);
    expect(sse.clientCount()).toBe(1);
    client.disconnect();
    expect(sse.clientCount()).toBe(0);
    sse.broadcast('tasks');
    queue.shift()();
    expect(signals(client.writes)).toEqual([]);
  });

  it('ends every stream on close', () => {
    const sse = createSse({ defer: () => {} });
    const a = connect(sse);
    const b = connect(sse);
    sse.close();
    expect(a.res.end).toHaveBeenCalled();
    expect(b.res.end).toHaveBeenCalled();
    expect(sse.clientCount()).toBe(0);
  });
});
