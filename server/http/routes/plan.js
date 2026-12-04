import { Router } from 'express';
import { buildExecutionPlan } from '../../domain/plan.js';

/**
 * Read-only route. It emits no SSE signal. A stored dependency cycle surfaces as a
 * 409 `conflict` through the error envelope, and no partial plan is returned.
 */
export function planRoutes({ store }) {
  const r = Router();

  r.get('/plan', (req, res) => {
    res.status(200).json(buildExecutionPlan(store.getState()));
  });

  return r;
}
