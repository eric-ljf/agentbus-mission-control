---
name: executing-plans
description: Run the Tasks of an Execution_Plan wave by wave, check each Wave_Checkpoint before the next wave, and stop at the first failure.
kind: playbook
statuses: Queued, In Progress, Blocked, In Review, Done
phases: Planned, Executing, Verifying, Recovering, Reviewing, Completed
activity: status_changed, progress_note, handoff, verdict, phase_changed, recovery_recorded
review_gate: A Wave completes only when every Task in it is Done through an Approved Verdict from a Reviewer who is not the assignee. The next Wave starts only after its Wave_Checkpoint is satisfied.
---

# Executing Plans

Use this playbook to work through an Execution_Plan from start to finish. Waves run in index order. Each Wave_Checkpoint must be satisfied before the next Wave starts. The run stops at the first failure and reports it.

## Inputs

- The Execution_Plan from `GET /api/plan`. It lists each Wave in index order, with each Task's readiness and reasons. It also lists the Wave_Handoff and the Wave_Checkpoint of each Wave. A checkpoint is `blocked` or `pending`, and it names the Tasks it still requires.
- The Task detail for each Task in the current Wave, from `GET /api/tasks/:id`.
- The Agent roster from `GET /api/agents`.

## Outputs

- A run log with one entry per Task: the Wave index, the Task id, the Task_Status it reached, and its final verdict.
- The Wave_Checkpoint result for each Wave: satisfied, or pending with the Tasks still open.
- On failure: the failing Task id, the step that failed, the error code and reason, and the recovery record if one was recorded.
- A final report to the user: completed, or stopped at a named Wave and Task.

## Stop conditions

- `GET /api/plan` returns a `dependency_cycle` conflict. Stop before any Task is started. No partial plan exists to run.
- A Task in the current Wave moves to Blocked, a Verdict is Rejected, or a request fails. This is the first failure. Stop starting new Tasks.
- A Task in the current Wave has needsAttention set to true. Stop and report it. Verdicts are blocked until the user clears the flag.
- The Wave_Checkpoint of the current Wave is still pending. Do not start the next Wave.
- No online Agent is free for a Task that must start now. Stop and report the Task.

When a failure stops the run, Tasks already in progress keep their current status. Do not move them. Report each of them with its status.

## Verification steps

1. Before each Wave, call `GET /api/plan`. Confirm the Wave is the lowest index still in the plan and that its Tasks are ready.
2. After each Task reaches Done, call `GET /api/tasks/:id`. Confirm the status is Done, the phase is Completed, and the latest verdict is Approved with a reviewerId that differs from assigneeId.
3. Before the next Wave, call `GET /api/plan`. Confirm the finished Wave no longer appears in the plan. A Wave leaves the plan only when every Task in it is Done.
4. On failure, call `GET /api/tasks/:id/timeline` for the failing Task. Confirm the recorded events match the failure report.
5. For each status move in the run, confirm one `status_changed` event exists in the timeline of that Task.

## Instructions

Mapping for this playbook:

- Task_Status: Queued for Tasks not yet started. In Progress while an agent executes. Blocked when a failure stops the Task. In Review while the Task waits for the Review_Gate. Done only through an Approved Verdict.
- Task_Phase: Planned for Queued Tasks. Executing while an agent works. Verifying before a Task moves to In Review, with a verification progress note. Recovering after a recovery record or while Blocked. Reviewing while In Review. Completed when Done.
- Activity_Event types: `status_changed` for each move, `progress_note` for notes, `handoff` for reassignment, `verdict` for review decisions, `phase_changed` for phase changes, and `recovery_recorded` for recovery records.
- Review_Gate: A Wave is complete only when every Task in it has an Approved Verdict from a Reviewer who is not the assignee. A Rejected Verdict is a failure and stops the run.

Steps:

1. Call `GET /api/plan`. If it returns a dependency cycle, stop and report the cycle path.
2. Set the current Wave to the lowest index in the plan.
3. For each Task in the Wave, in the plan order:
   a. Assign an online agent with `POST /api/tasks/:id/assignee` and body `{agentId}`, if the Task has no assignee.
   b. Move the Task to In Progress with `POST /api/tasks/:id/status` and body `{status: "In Progress"}`.
   c. The agent works and records progress with `POST /api/tasks/:id/notes`.
   d. The agent sets the phase to Verifying with `POST /api/tasks/:id/phase` and body `{phase: "Verifying"}`. It records a verification note that lists the checks it ran.
   e. Move the Task to In Review with `POST /api/tasks/:id/status` and body `{status: "In Review", reviewerId}`. The reviewerId must not be the assignee.
   f. The Reviewer submits the Verdict with `POST /api/tasks/:id/verdict`. Approved moves the Task to Done. Rejected returns it to In Progress with a comment, and that counts as a failure.
4. Check each result before the next Task. The first failure goes to the failure path. A failure is any of these: a Task moved to Blocked, a Rejected Verdict, a failed request, or a conflict.
5. Failure path:
   a. Stop starting new Tasks, including Tasks in the same Wave.
   b. For the failing Task, if its status is In Progress or Blocked, record a recovery with `POST /api/tasks/:id/recovery`. The body is `{failure, attempted, nextAction, safeNextAction}`. The nextAction must be one of `retry`, `reassign`, `requeue`, `await_dependency` or `escalate`. Recording a recovery does not move the Task. Apply the nextAction later through the status or assignee endpoints, and only with the user's direction.
   c. Report the failing Task, the step, the error code or verdict comment, the recovery record, and the status of each other Task in the Wave.
6. Wave_Checkpoint: when every Task in the current Wave is Done, the checkpoint is satisfied. Only then move to the next Wave. If any Task is still open, the checkpoint is pending. Stop and report the open Tasks.
7. Repeat steps 3 to 6 for each Wave until the plan is empty. Then report the run as completed.

Limits:

- Do not start a Task from a later Wave while an earlier Wave is pending.
- Do not enable automatic approval. Do not use any option that skips permission prompts.
- Do not record a Verdict on a Task the same agent is assigned to.
- Do not run any Git command that changes repository state. Do not create Git worktrees. Do not delete files.
