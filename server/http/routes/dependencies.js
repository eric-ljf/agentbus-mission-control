import { Router } from 'express';
import { addDependency, removeDependency } from '../../domain/dependencies.js';
import { validationError } from '../../domain/errors.js';

/**
 * Validate the `dependsOnTaskId` body field before the Mutator runs.
 * Missing or empty values report reason `required`. Non-text values report reason `invalid`.
 */
function requireDependsOnTaskId(value) {
  if (value === undefined || value === null) {
    throw validationError('dependsOnTaskId', 'dependsOnTaskId is required', 'required');
  }
  if (typeof value !== 'string') {
    throw validationError('dependsOnTaskId', 'dependsOnTaskId must be a Task identifier', 'invalid');
  }
  if (value.trim() === '') {
    throw validationError('dependsOnTaskId', 'dependsOnTaskId is required', 'required');
  }
  return value;
}

export function dependenciesRoutes({ store, sse, ctx }) {
  const r = Router();

  r.post('/tasks/:id/dependencies', async (req, res) => {
    const dependsOnTaskId = requireDependsOnTaskId(req.body?.dependsOnTaskId);
    const edge = await store.run((s) => addDependency(s, req.params.id, dependsOnTaskId, ctx));
    sse.broadcast('tasks', 'activity');
    res.status(201).json(edge);
  });

  r.delete('/tasks/:id/dependencies/:dependsOnTaskId', async (req, res) => {
    await store.run((s) =>
      removeDependency(s, req.params.id, req.params.dependsOnTaskId, ctx),
    );
    sse.broadcast('tasks', 'activity');
    res.status(204).end();
  });

  return r;
}
