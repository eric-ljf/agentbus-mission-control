import { Router } from 'express';

/** Read-only real AI executor status and synchronous task execution. */
export function aiRoutes({ aiExecutor }) {
  const r = Router();

  r.get('/ai', (req, res) => {
    res.json(aiExecutor.status());
  });

  r.post('/tasks/:id/ai-run', async (req, res) => {
    const result = await aiExecutor.runTask(req.params.id);
    res.status(201).json(result);
  });

  return r;
}
