import express from 'express';
import { defaultCtx } from '../domain/common.js';
import { errorMiddleware } from './errors.js';
import { localOnly } from './guard.js';
import { activityRoutes } from './routes/activity.js';
import { aiRoutes } from './routes/ai.js';
import { agentsRoutes } from './routes/agents.js';
import { dependenciesRoutes } from './routes/dependencies.js';
import { planRoutes } from './routes/plan.js';
import { systemRoutes } from './routes/system.js';
import { tasksRoutes } from './routes/tasks.js';
import { workflowRoutes } from './routes/workflow.js';
import { createSse } from './sse.js';

/**
 * Build the Express app without binding a port.
 * deps: { store, simulator: {isEnabled(), setEnabled(bool)}, sse?, ctx?, projectRoot? }
 * projectRoot is the directory used for read-only Git and skill inventory (default process.cwd()).
 */
export function createApp({
  store,
  simulator,
  aiExecutor = null,
  sse = createSse(),
  ctx = defaultCtx(),
  projectRoot = process.cwd(),
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(localOnly);
  app.use(express.json({ limit: '256kb' }));

  const deps = { store, simulator, aiExecutor, sse, ctx, projectRoot };
  const api = express.Router();
  if (aiExecutor) api.use(aiRoutes(deps));
  api.use(agentsRoutes(deps));
  api.use(tasksRoutes(deps));
  api.use(dependenciesRoutes(deps));
  api.use(planRoutes(deps));
  api.use(activityRoutes(deps));
  api.use(systemRoutes(deps));
  api.use(workflowRoutes(deps));
  api.use((req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'Route not found' } });
  });
  app.use('/api', api);

  app.use(errorMiddleware);
  app.sse = sse;
  return app;
}
