import { Router } from 'express';
import { validationError } from '../../domain/errors.js';
import { buildDemoState } from '../../store/demo.js';

export function systemRoutes({ store, simulator, sse, ctx }) {
  const r = Router();

  r.get('/simulator', (req, res) => {
    res.json({ enabled: Boolean(simulator.isEnabled()) });
  });

  r.put('/simulator', async (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') {
      throw validationError('enabled', 'enabled must be true or false', 'invalid');
    }
    await simulator.setEnabled(enabled);
    sse.broadcast('simulator');
    res.json({ enabled: Boolean(simulator.isEnabled()) });
  });

  r.post('/reset', async (req, res) => {
    if (req.body?.confirm !== true) {
      throw validationError('confirm', 'Reset requires confirm: true', 'confirmation_required');
    }
    await store.reset();
    // Seed state has the simulator off; make the running timer agree.
    if (simulator.isEnabled()) await simulator.setEnabled(false);
    sse.broadcast('tasks', 'activity', 'agents', 'simulator');
    res.json({ ok: true });
  });

  // Replace all data with the demo scenario. Like Reset it needs confirm: true.
  r.post('/demo', async (req, res) => {
    if (req.body?.confirm !== true) {
      throw validationError('confirm', 'Loading the demo requires confirm: true', 'confirmation_required');
    }
    const tasks = await store.run(() => {
      const demo = buildDemoState(ctx);
      return { state: demo.state, events: demo.events, result: demo.state.tasks.length };
    });
    if (simulator.isEnabled()) await simulator.setEnabled(false);
    sse.broadcast('tasks', 'activity', 'agents', 'simulator');
    res.status(201).json({ ok: true, tasks });
  });

  r.get('/events/stream', sse.handler);

  return r;
}
