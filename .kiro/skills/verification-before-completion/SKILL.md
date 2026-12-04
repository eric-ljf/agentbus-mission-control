---
name: verification-before-completion
description: Verify the work, record a verification note in the Verifying phase, then move the Task to In Review for a reviewer.
kind: playbook
statuses: In Progress, In Review
phases: Verifying, Reviewing
activity: phase_changed, progress_note, status_changed, verdict
review_gate: A verification Progress_Note is required before In Review. Done only comes from an Approved verdict by a reviewer other than the assignee, and this playbook never issues that verdict.
---

# Verification before completion

A Task moves through verification before a reviewer sees it. The Task must be In Progress with Task_Phase `Verifying`, and it must carry a recorded verification Progress_Note, before it moves to In Review. An agent cannot skip to Done. Done comes only from the Review_Gate.

## Inputs

Mapping: Task_Status In Progress (before the move) and In Review (after it). Task_Phase Verifying (required before the move) and Reviewing (set by the move). Activity_Event types phase_changed, progress_note and status_changed. Review_Gate: a verification Progress_Note is required, and a verdict by a reviewer other than the assignee follows the move.

- The Task id and its current Task_Status and Task_Phase, read with GET /api/tasks/:id.
- The checks the Task requires, such as tests, build steps or manual review points.
- The results of those checks, written by the agent in its own words.
- The reviewerId of the reviewer who will decide the verdict. This must not be the Task's assignee.

## Outputs

Mapping: phase_changed event (unless the phase was already Verifying). progress_note event for the verification note. status_changed event for the move to In Review. Review_Gate: the verdict that follows is recorded by a reviewer.

- Task_Phase `Verifying` on the Task, set with POST /api/tasks/:id/phase `{phase: "Verifying"}` while the Task is In Progress.
- One verification Progress_Note through POST /api/tasks/:id/notes `{text}`. The text is 1 to 1000 characters after trimming. It states each check, its result and any open issue.
- The Task moved to In Review through POST /api/tasks/:id/status `{status: "In Review", reviewerId}`. The Task_Phase then becomes `Reviewing`.

## Stop conditions

Mapping: Task_Status In Progress. Task_Phase Verifying or Executing. Activity_Event types progress_note and status_changed. Review_Gate: a stop here keeps the Task out of In Review.

- A check fails or cannot be run. Record the failure in a Progress_Note, keep the Task In Progress, and stop. Do not move the Task.
- No verification Progress_Note has been recorded. Do not move the Task to In Review.
- The Task is Queued or Blocked. Only In Progress can move to In Review, so stop and report the current status.
- The reviewerId equals the assignee. Stop and ask the user for a different reviewer. The gate rejects this case anyway.
- The Task has Needs_Attention set. Stop and ask the user to clear it. This playbook never clears it.
- The request asks to mark the Task Done, or to skip the review. Refuse. The status endpoint rejects In Review to Done with `review_gate_required`, and a Queued or Blocked Task cannot reach Done directly.

## Verification steps

Mapping: Task_Status In Progress, then In Review. Task_Phase Verifying, then Reviewing. Activity_Event types progress_note, phase_changed and status_changed. Review_Gate: the checks confirm that no step skipped the gate.

1. Call GET /api/tasks/:id. The status must be In Progress and the phase must be `Verifying` before the move.
2. Call GET /api/tasks/:id/timeline. A progress_note with the verification text must appear before the status_changed event to In Review, in ascending order.
3. After the move, call GET /api/tasks/:id. The status must be In Review and the phase must be `Reviewing`.
4. Confirm that no verdict was posted by this playbook. Done appears only after a reviewer posts an Approved verdict.

## Instructions

Mapping: Task_Status In Progress, then In Review. Task_Phase Executing, then Verifying, then Reviewing. Activity_Event types phase_changed, progress_note and status_changed. Review_Gate: the verification note is required before In Review. Done comes only from a verdict.

1. Confirm the Task is In Progress with GET /api/tasks/:id.
2. Run each check the Task requires. Keep the results.
3. Set the phase to `Verifying` with POST /api/tasks/:id/phase if it is not already `Verifying`.
4. Post the verification Progress_Note. This note is required before the move. Record each check and its result.
5. Move the Task to In Review with POST /api/tasks/:id/status, sending a reviewerId that is not the assignee.
6. Stop. Do not post a verdict and do not try to move the Task to Done. The reviewer decides through the Review_Gate.

Rules that apply to every step:

- Never issue an Approved or Rejected verdict on the reviewer's behalf.
- Never clear Needs_Attention, and never use a permission-bypass option.
- Never approve a Task automatically, and never delete a file.
