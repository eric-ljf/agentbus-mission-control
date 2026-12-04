// Server-Sent Events hub: small change signals plus a heartbeat comment.
export const SIGNAL_KINDS = ['tasks', 'activity', 'agents', 'simulator'];
export const HEARTBEAT_MS = 25000;

/**
 * createSse({ heartbeatMs?, defer? })
 * Signals sent during one event-loop turn are merged and sent once per kind. A mutation is
 * announced by both the Store (notify) and its route (broadcast); without merging, every
 * change would make each browser tab refetch twice. `defer` schedules the flush (setImmediate).
 */
export function createSse({ heartbeatMs = HEARTBEAT_MS, defer = setImmediate } = {}) {
  const clients = new Set();
  const pending = new Set();
  let scheduled = false;

  function write(client, chunk) {
    try {
      client.res.write(chunk);
    } catch {
      remove(client);
    }
  }

  function remove(client) {
    clearInterval(client.timer);
    clients.delete(client);
  }

  /** Express handler for GET /api/events/stream. */
  function handler(req, res) {
    res.status(200).set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    const client = { res, timer: null };
    client.timer = setInterval(() => write(client, ': heartbeat\n\n'), heartbeatMs);
    client.timer.unref?.();
    clients.add(client);
    write(client, ': connected\n\n');
    req.on('close', () => remove(client));
  }

  function flush() {
    scheduled = false;
    const kinds = [...pending];
    pending.clear();
    for (const kind of kinds) {
      const data = `data: ${JSON.stringify({ kind })}\n\n`;
      for (const client of [...clients]) write(client, data);
    }
  }

  /** Queue a signal such as {kind:'tasks'} for every connected client (sent once per turn). */
  function broadcast(...kinds) {
    for (const kind of kinds) pending.add(kind);
    if (!scheduled && pending.size > 0) {
      scheduled = true;
      defer(flush);
    }
  }

  /** Store broadcaster adapter: any recorded event implies tasks + activity changed. */
  function notify(change) {
    if (change?.events?.length) broadcast('tasks', 'activity');
  }

  function close() {
    pending.clear();
    for (const client of [...clients]) {
      remove(client);
      try {
        client.res.end();
      } catch {
        /* ignore */
      }
    }
  }

  return { handler, broadcast, notify, close, clientCount: () => clients.size };
}
