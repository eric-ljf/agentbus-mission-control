// AgentBus Mission Control - API bootstrap.
// Order: bind port -> open Store -> start Simulator -> print URLs.
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAiExecutor } from './ai-executor.js';
import { createApp } from './http/router.js';
import { createSse } from './http/sse.js';
import { createSimulator } from './simulator.js';
import { createFileStore } from './store/fileStore.js';

export const DEFAULT_PORT = 4000;
export const FRONTEND_URL = 'http://localhost:5173';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DATA_FILE = path.resolve(here, '..', 'data', 'agentbus.json');

/**
 * Start the API. Resolves { server, store, simulator, sse, port, close }.
 * Rejects with an Error carrying `.code` ('EADDRINUSE' | 'STORE_LOAD') on startup failure.
 */
export async function start({
  port = Number(process.env.PORT) || DEFAULT_PORT,
  filePath = process.env.AGENTBUS_DATA_FILE || DEFAULT_DATA_FILE,
  logger = console,
} = {}) {
  let appHandler = null;
  const server = http.createServer((req, res) => {
    if (appHandler) return appHandler(req, res);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: { code: 'starting', message: 'Server is starting' } }));
  });

  // 1. Bind the port before touching the Store.
  await new Promise((resolve, reject) => {
    const onError = (err) => {
      if (err?.code === 'EADDRINUSE') {
        const e = new Error(`API port ${port} is already in use`);
        e.code = 'EADDRINUSE';
        reject(e);
      } else reject(err);
    };
    server.once('error', onError);
    server.listen(port, () => {
      server.off('error', onError);
      resolve();
    });
  });

  const boundPort = server.address()?.port ?? port;
  const sse = createSse();
  const store = createFileStore({ filePath, broadcaster: sse });
  const simulator = createSimulator({ store });
  const aiExecutor = createAiExecutor({
    store,
    sse,
    projectRoot: path.resolve(here, '..'),
  });

  const close = () =>
    new Promise((resolve) => {
      simulator.stop();
      sse.close();
      server.close(() => resolve());
      server.closeAllConnections?.();
    });

  // 2. Load the Store (never writes on corruption).
  try {
    store.load();
  } catch (err) {
    await close();
    const e = new Error(err?.message || 'Store could not be loaded');
    e.code = 'STORE_LOAD';
    e.cause = err;
    throw e;
  }

  // 3. Wire the app, start the Simulator from persisted settings.
  const app = createApp({ store, simulator, sse, aiExecutor });
  appHandler = app;
  simulator.start();

  logger.log(`API: http://localhost:${boundPort}`);
  logger.log(`Frontend: ${FRONTEND_URL}`);
  return { server, store, simulator, aiExecutor, sse, port: boundPort, close };
}

/** CLI entry: print the failure and exit 1. */
export async function main() {
  try {
    const running = await start();
    const shutdown = () => {
      running.close().finally(() => process.exit(0));
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
