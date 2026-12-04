import { Router } from 'express';

/** Read-only real AI executor status and synchronous task execution. */
export function aiRoutes({ aiExecutor }) {
  const r = Router();

  r.get('/ai', (req, res) => {
    res.json(aiExecutor.status());
  });

  r.post('/tasks/:id/ai-run', async (req, res) => {
    // Cancel the model run if the browser goes away before the answer is sent.
    // res 'close' (not req 'close') fires when the connection drops.
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) controller.abort();
    });
    const reviewerId = req.body?.reviewerId ?? undefined;
    const result = await aiExecutor.runTask(req.params.id, { reviewerId, signal: controller.signal });
    res.status(201).json(result);
  });

  return r;
}
