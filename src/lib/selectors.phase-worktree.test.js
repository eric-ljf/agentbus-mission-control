import { describe, it, expect } from 'vitest';
import { permittedPhasesFor } from '../../server/domain/phase.js';
import { phaseOptions, worktreeLabel } from './selectors.js';

describe('phaseOptions', () => {
  it.each([
    ['Queued', ['Planned']],
    ['In Progress', ['Executing', 'Verifying', 'Recovering']],
    ['Blocked', ['Recovering']],
    ['In Review', ['Reviewing']],
    ['Done', ['Completed']],
  ])('returns the permitted phases for %s', (status, expected) => {
    expect(phaseOptions(status)).toEqual(expected);
  });

  it('matches the server phase table for every status', () => {
    for (const status of ['Queued', 'In Progress', 'Blocked', 'In Review', 'Done']) {
      expect(phaseOptions(status)).toEqual(permittedPhasesFor(status));
    }
  });

  it('returns an empty list for an unknown status instead of throwing', () => {
    expect(phaseOptions('Archived')).toEqual([]);
    expect(phaseOptions(undefined)).toEqual([]);
  });

  it('returns a fresh array so callers cannot change the table', () => {
    phaseOptions('Queued').push('Completed');
    expect(phaseOptions('Queued')).toEqual(['Planned']);
  });
});

describe('worktreeLabel', () => {
  it("maps 'unavailable' to 'Git unavailable'", () => {
    expect(worktreeLabel('unavailable')).toBe('Git unavailable');
  });

  it("maps 'not_configured' to 'not configured'", () => {
    expect(worktreeLabel('not_configured')).toBe('not configured');
  });

  it("maps 'recorded' to 'worktree recorded'", () => {
    expect(worktreeLabel('recorded')).toBe('worktree recorded');
  });
});
