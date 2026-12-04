// Demo scenario: a small release with dependencies across three waves, one task in review after a
// rejection, one blocked task with a recovery record, and a handoff. Built only through the domain
// functions, so it obeys the same rules as user actions.
import { addDependency } from '../domain/dependencies.js';
import { setAssignee } from '../domain/handoffs.js';
import { recordRecovery } from '../domain/recovery.js';
import { addProgressNote, submitVerdict } from '../domain/review.js';
import { changeStatus, createTask } from '../domain/tasks.js';
import { createSeedState } from './seed.js';

/**
 * Seed state plus the demo tasks. ctx: { now, newId }. Timestamps start `spanMinutes` before
 * ctx.now() and advance one minute per step, so the timeline reads in a natural order.
 * Returns { state, events }.
 */
export function buildDemoState(ctx, { spanMinutes = 90 } = {}) {
  const end = ctx.now();
  let clock = end - spanMinutes * 60_000;
  const step = { now: () => (clock += 60_000), newId: ctx.newId };

  let state = createSeedState();
  const events = [];
  const apply = (out) => {
    state = out.state;
    events.push(...(out.events ?? []));
    return out.result;
  };
  const task = (input) => apply(createTask(state, input, step));
  const move = (id, to, opts = {}) => apply(changeStatus(state, id, to, opts, step));
  const dependsOn = (id, prereq) => apply(addDependency(state, id, prereq, step));
  const note = (id, text, author) => apply(addProgressNote(state, id, text, author, step));
  const verdict = (id, input) => apply(submitVerdict(state, id, input, step));

  // Wave 0 (done): feedback survey, approved.
  const survey = task({
    title: 'Survey user feedback for v1.1',
    description: 'Group the last month of issues and support tickets by theme.',
    priority: 'Medium',
    assigneeId: 'antigravity',
  });
  move(survey.id, 'In Progress');
  note(survey.id, 'Grouped 42 tickets into 5 themes; login and export are the top two.', 'antigravity');
  move(survey.id, 'In Review', { reviewerId: 'rumi' });
  verdict(survey.id, { verdict: 'Approved', reviewerId: 'rumi', comment: 'Clear themes, thanks.' });

  // Wave 0 (active): API changes, waiting on nothing now that the survey is done.
  const api = task({
    title: 'Draft the export API changes',
    description: 'Add paging and a CSV option to the export endpoint, based on the survey.',
    priority: 'High',
    assigneeId: 'antigravity',
  });
  dependsOn(api.id, survey.id);
  move(api.id, 'In Progress');
  note(api.id, 'Paging done; CSV writer half way.', 'antigravity');

  // Wave 1 (waiting on the API): SDK update, handed over from Antigravity to Hermes.
  const sdk = task({
    title: 'Update the client SDK',
    description: 'Expose the new export options in the SDK and its docs.',
    priority: 'Medium',
    assigneeId: 'antigravity',
  });
  dependsOn(sdk.id, api.id);
  apply(
    setAssignee(state, sdk.id, 'hermes', 'Antigravity is busy with the API. Start from the paging branch notes.', step),
  );

  // Wave 1: migration guide, also waiting on the API, not assigned yet.
  const guide = task({
    title: 'Write the migration guide',
    description: 'Explain the export changes for existing integrations.',
    priority: 'Low',
  });
  dependsOn(guide.id, api.id);

  // Wave 2: release notes, waiting on both the SDK and the guide.
  const notes = task({
    title: 'Publish v1.1 release notes',
    priority: 'Medium',
    assigneeId: 'rumi',
  });
  dependsOn(notes.id, sdk.id);
  dependsOn(notes.id, guide.id);

  // In review after one rejection.
  const flaky = task({
    title: 'Fix the flaky login test',
    description: 'The login test fails about one run in ten on CI.',
    priority: 'High',
    assigneeId: 'antigravity',
  });
  move(flaky.id, 'In Progress');
  move(flaky.id, 'In Review', { reviewerId: 'hermes' });
  verdict(flaky.id, { verdict: 'Rejected', reviewerId: 'hermes', comment: 'Still fails with a cold cache. Please add a wait for the session cookie.' });
  note(flaky.id, 'Added an explicit wait for the session cookie; 200 local runs green.', 'antigravity');
  move(flaky.id, 'In Review', { reviewerId: 'hermes' });

  // Blocked, with a recovery record.
  const creds = task({
    title: 'Rotate staging credentials',
    description: 'Replace the staging database password before the release.',
    priority: 'Critical',
    assigneeId: 'hermes',
  });
  move(creds.id, 'In Progress');
  move(creds.id, 'Blocked');
  apply(
    recordRecovery(
      state,
      creds.id,
      {
        failure: 'The secrets vault rejected the rotation: the service account lacks write access.',
        attempted: 'Retried once with the same account; checked the vault policy.',
        nextAction: 'escalate',
        safeNextAction: 'Ask the platform owner to grant write access, then retry the rotation.',
      },
      step,
    ),
  );

  // Ready now, no prerequisites: can run in parallel with the API work.
  task({
    title: 'Design the release banner',
    description: 'A small banner for the app and the website.',
    priority: 'Low',
  });

  return { state, events };
}
