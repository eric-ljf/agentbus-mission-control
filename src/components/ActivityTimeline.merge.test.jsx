import { describe, expect, it } from 'vitest';
import { EVENT_TYPES, mergeTopPage } from './ActivityTimeline.jsx';

const item = (seq) => ({ id: `e${seq}`, seq });

describe('ActivityTimeline paging', () => {
  it('puts new events on top and keeps the older pages already loaded', () => {
    const shown = [item(10), item(9), item(8), item(3), item(2), item(1)];
    const page = [item(12), item(11), item(10), item(9), item(8)];
    expect(mergeTopPage(shown, page).map((i) => i.seq)).toEqual([12, 11, 10, 9, 8, 3, 2, 1]);
  });

  it('leaves the list alone when the new page is empty', () => {
    const shown = [item(2), item(1)];
    expect(mergeTopPage(shown, [])).toBe(shown);
  });

  it('offers every event type the API records, including coordination events', () => {
    for (const type of ['dependency_added', 'dependency_removed', 'phase_changed', 'recovery_recorded', 'worktree_updated', 'verdict']) {
      expect(EVENT_TYPES).toContain(type);
    }
  });
});
