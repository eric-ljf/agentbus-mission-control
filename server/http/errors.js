import { DomainError } from '../domain/errors.js';

const STATUS_BY_CODE = { validation: 400, not_found: 404, conflict: 409 };

/** Convert any thrown value into { status, body } using the API error shape. */
export function toErrorResponse(err) {
  if (err instanceof DomainError) {
    const error = { code: err.code, message: err.message };
    if (err.field !== undefined) error.field = err.field;
    if (err.reason !== undefined) error.reason = err.reason;
    if (Array.isArray(err.cycle)) error.cycle = [...err.cycle];
    return { status: STATUS_BY_CODE[err.code] ?? 400, body: { error } };
  }
  if (err?.code === 'store_write_failed') {
    return {
      status: 500,
      body: { error: { code: 'store_write_failed', message: 'Data could not be saved' } },
    };
  }
  if (err?.code === 'ai_execution_failed') {
    return {
      status: 502,
      body: { error: { code: 'ai_execution_failed', message: 'Real AI execution failed' } },
    };
  }
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400)) {
    return {
      status: 400,
      body: { error: { code: 'validation', message: 'Malformed JSON body', reason: 'malformed_json' } },
    };
  }
  if (err?.type === 'entity.too.large') {
    return {
      status: 400,
      body: { error: { code: 'validation', message: 'Request body too large', reason: 'too_large' } },
    };
  }
  return { status: 500, body: { error: { code: 'internal', message: 'Internal server error' } } };
}

export function errorMiddleware(err, req, res, next) {
  if (res.headersSent) return next(err);
  const { status, body } = toErrorResponse(err);
  if (status === 500 && body.error.code === 'internal') console.error(err);
  // The client gets a generic message; keep the real cause in the server log for diagnosis.
  if (body.error.code === 'ai_execution_failed') {
    console.error('[ai] run failed:', err?.cause?.message ?? err?.message ?? err);
  }
  res.status(status).json(body);
}
