import { Router } from 'express';
import { setAgentStatus } from '../../domain/tasks.js';

export function agentsRoutes({ store, sse }) {
  const r = Router();

  r.get('/agents', (req, res) => {
    res.json(store.getState().agents);
  });

  r.patch('/agents/:id', async (req, res) => {
    const agent = await store.run((s) => setAgentStatus(s, req.params.id, req.body?.status));
    sse.broadcast('agents');
    res.json(agent);
  });

  return r;
}
