// Server-Sent Events hub: small change signals plus a heartbeat comment.
export const SIGNAL_KINDS = ['tasks', 'activity', 'agents', 'simulator'];
export const HEARTBEAT_MS = 25000;

export function createSse({ heartbeatMs = HEARTBEAT_MS } = {}) {
  const clients = new Set();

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

  /** Send a signal such as {kind:'tasks'} to every connected client. */
  function broadcast(...kinds) {
    for (const kind of new Set(kinds)) {
      const data = `data: ${JSON.stringify({ kind })}\n\n`;
      for (const client of [...clients]) write(client, data);
    }
  }

  /** Store broadcaster adapter: any recorded event implies tasks + activity changed. */
  function notify(change) {
    if (change?.events?.length) broadcast('tasks', 'activity');
  }

  function close() {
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
