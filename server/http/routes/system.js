import { Router } from 'express';
import { validationError } from '../../domain/errors.js';

export function systemRoutes({ store, simulator, sse }) {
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

  r.get('/events/stream', sse.handler);

  return r;
}
