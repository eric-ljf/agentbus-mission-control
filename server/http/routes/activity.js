import { Router } from 'express';
import { coordinationTimeline, queryActivity } from '../../domain/activity.js';
import { notFound } from '../../domain/errors.js';

const str = (v) => (typeof v === 'string' && v !== '' ? v : undefined);

export function activityRoutes({ store }) {
  const r = Router();

  r.get('/activity', (req, res) => {
    const { type, agentId, taskId, before, limit } = req.query;
    const n = Number.parseInt(limit, 10);
    res.json(
      queryActivity(store.getState(), {
        type: str(type),
        agentId: str(agentId),
        taskId: str(taskId),
        before: str(before),
        limit: Number.isInteger(n) ? n : undefined,
      }),
    );
  });

  /**
   * Coordination_Timeline of one Task. 404 only when the Task no longer exists and no Activity_Event
   * references it. Otherwise the events are returned with `taskExists`.
   */
  r.get('/tasks/:id/timeline', (req, res) => {
    const state = store.getState();
    const id = req.params.id;
    const timeline = coordinationTimeline(state, id);
    const anyEvent = state.events.some((e) => e.taskId === id);
    if (!timeline.taskExists && !anyEvent) throw notFound('Task not found', 'id');
    res.json(timeline);
  });

  return r;
}
