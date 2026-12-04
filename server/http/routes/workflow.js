import { Router } from 'express';
import { setPhase } from '../../domain/phase.js';
import { recordRecovery } from '../../domain/recovery.js';
import { scanSkills } from '../../domain/skills.js';
import { detectGitStatus } from '../../domain/git-status.js';
import { clearWorktree, setWorktree } from '../../domain/worktree.js';

/**
 * Recovery, phase, worktree, read-only Git and skill routes.
 * Mutations go through store.run and then send the `tasks` and `activity` signals.
 * Git and skill reads never spawn a process, never write, and send no signal.
 */
export function workflowRoutes({ store, sse, ctx, projectRoot = process.cwd() }) {
  const r = Router();

  /** Run a domain op through the Store, then signal tasks and activity. */
  async function mutate(op) {
    const result = await store.run(op);
    sse.broadcast('tasks', 'activity');
    return result;
  }

  r.post('/tasks/:id/recovery', async (req, res) => {
    const record = await mutate((s) => recordRecovery(s, req.params.id, req.body ?? {}, ctx));
    res.status(201).json(record);
  });

  r.post('/tasks/:id/phase', async (req, res) => {
    const phase = req.body?.phase;
    res.status(200).json(await mutate((s) => setPhase(s, req.params.id, phase, ctx)));
  });

  r.put('/tasks/:id/worktree', async (req, res) => {
    res.status(200).json(await mutate((s) => setWorktree(s, req.params.id, req.body ?? {}, ctx)));
  });

  r.delete('/tasks/:id/worktree', async (req, res) => {
    res.status(200).json(await mutate((s) => clearWorktree(s, req.params.id, ctx)));
  });

  r.get('/workspace/git', (req, res) => {
    res.status(200).json(detectGitStatus(projectRoot));
  });

  r.get('/skills', (req, res) => {
    res.status(200).json(scanSkills(projectRoot));
  });

  return r;
}
