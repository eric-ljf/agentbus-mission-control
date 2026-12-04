/**
 * Error thrown by pure domain functions.
 * code: 'validation' | 'not_found' | 'conflict'
 * field: optional name of the offending input field
 * reason: optional specific sub-code (e.g. 'reviewer_is_assignee')
 * cycle: optional Task identifiers of a Dependency_Cycle, in path order
 */
export class DomainError extends Error {
  constructor(code, message, { field, reason, cycle } = {}) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    if (field !== undefined) this.field = field;
    if (reason !== undefined) this.reason = reason;
    if (cycle !== undefined) this.cycle = cycle;
  }
}

export const validationError = (field, message, reason) =>
  new DomainError('validation', message, { field, reason });

export const notFound = (message, field) =>
  new DomainError('not_found', message, { field });

export const conflict = (reason, message, field) =>
  new DomainError('conflict', message, { reason, field });
