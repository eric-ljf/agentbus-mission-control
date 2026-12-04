---
name: coordinate-recover
description: Record what failed on a blocked or interrupted task, what was attempted, and the safe next action, without changing its status, assignee or verdicts. Use when a task is blocked, a run was interrupted, or an agent cannot continue.
kind: coordinate
statuses: In Progress, Blocked
phases: Recovering, Executing
activity: recovery_recorded, phase_changed, progress_note, handoff
review_gate: None. Recording a recovery never gives or changes a Verdict and never changes the review gate. Any later reassignment or status change goes through coordinate-agents or coordinate-task.
---

# Coordinate Recover

This skill records a recovery for work that is blocked or was interrupted. A recovery record is a written account of the failure and the next safe step. Recording it changes no status, assignee or verdict. Acting on the next step is a separate action.

Base URL: `http://localhost:4000/api`. Every request and response body is JSON. Errors use the envelope `{"error": {"code", "message", "field", "reason"}}`.

## Inputs

- The task id.
- `GET /api/tasks/:id`: the task with `status`, `phase`, `assigneeId`, `verdicts` and `recoveries`. Save these values before writing.
- `failure`: what went wrong, stated as observed facts. 1 to 500 characters after trimming.
- `attempted`: what was tried to fix it and the outcome. 1 to 500 characters after trimming.
- `nextAction`: exactly one of `retry`, `reassign`, `requeue`, `await_dependency`, `escalate`.
- `safeNextAction`: the next step that cannot lose data or overwrite another agent's work. 1 to 280 characters after trimming.

## Outputs

- The recovery record returned with status 201 by `POST /api/tasks/:id/recovery`, including its `id`, `at` and `seq`.
- For an `In Progress` task: the phase becomes `Recovering` and one `recovery_recorded` event is stored with `meta` showing the previous phase and `Recovering`.
- For a `Blocked` task: the phase stays `Recovering`, and one `recovery_recorded` event is stored.
- The task's status, assignee and verdicts are unchanged.

## Stop conditions

- The task status is not `In Progress` or `Blocked`. The API rejects the request with `not_recoverable`. Stop. Recovery is not allowed for `Queued`, `In Review` or `Done`.
- Any field is missing or outside its limit. The API returns a validation error naming the field. Fix only that field. If the cause of the failure is not clear, ask the user instead of writing a guess.
- `nextAction` is `reassign`, `requeue` or `escalate`. Record the recovery, then stop and ask the user before carrying out that action.
- `nextAction` is `await_dependency` and the task still has unfinished prerequisites. Record the recovery and report the prerequisites to the user.
- Any write returns an error envelope other than a validation error. Report the `code` and `reason`, then stop.

## Verification steps

1. Confirm the response is status 201 and its `failure`, `attempted`, `nextAction` and `safeNextAction` match the values sent.
2. Call `GET /api/tasks/:id` and confirm `recoveries` contains a record with the returned `id`.
3. Confirm `status`, `assigneeId` and the number of `verdicts` equal the values saved in the Inputs step.
4. For an `In Progress` task, confirm `phase` is `Recovering`.
5. Call `GET /api/tasks/:id/timeline` and confirm exactly one new `recovery_recorded` event for the task.

## Instructions

1. Read `GET /api/tasks/:id` and save `status`, `phase`, `assigneeId` and the number of `verdicts`.
2. Confirm the status is `In Progress` or `Blocked`. If not, stop.
3. Write the four text fields from observed facts only. Do not write a guess as a fact.
4. Choose `nextAction` from these meanings:
   - `retry`: the same assignee tries again after a fix.
   - `reassign`: another agent should take the task. This is carried out later through `coordinate-agents`.
   - `requeue`: the task goes back to `Queued`. This is carried out later through `coordinate-task`.
   - `await_dependency`: the task waits for an unfinished prerequisite.
   - `escalate`: the user must decide.
5. Send `POST /api/tasks/:id/recovery` with `{"failure": "...", "attempted": "...", "nextAction": "<value>", "safeNextAction": "..."}`.
6. Run the verification steps.
7. Report the record to the user. State that `nextAction` is advisory. Carry out `retry` only when the user has asked for it. Carry out `reassign`, `requeue` or `escalate` only with the user's approval, through the existing status or assignment endpoints as a separate step.
8. Guardrails. Recovery never writes a handoff. Never change status, assignee or verdicts as part of recording a recovery. Never use a permission-bypass option. Never enable automatic approval. Never delete a file or a task. Never run a Git command that changes repository state.
