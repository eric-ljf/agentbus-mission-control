---
name: coordinate-task
description: Move one task through progress notes, verification and review request, one step at a time, without skipping the review gate. Use when one assigned task needs to be carried from start to the review request.
kind: coordinate
statuses: Queued, In Progress, Blocked, In Review
phases: Planned, Executing, Verifying, Reviewing
activity: status_changed, progress_note, phase_changed
review_gate: Moving a task to In Review requires a reviewer agent other than the assignee. Done is reached only by an Approved verdict from a reviewer other than the assignee, never by the status endpoint.
---

# Coordinate Task

This skill drives one task from its current status to the review request. It records progress and phase changes, and it asks for review. It never approves its own work.

Base URL: `http://localhost:4000/api`. Every request and response body is JSON. Errors use the envelope `{"error": {"code", "message", "field", "reason"}}`.

## Inputs

- The task id.
- `GET /api/tasks/:id`: the task with `status`, `phase`, `assigneeId`, `reviewerId`, `needsAttention`, and the `prerequisites` list.
- `GET /api/plan`: the readiness of the task (`ready`, `waiting`, `active` or `blocked`) and its reason.
- The requested step: a progress note of 1 to 1000 characters after trimming, a phase, a status target from the list below, or a request to request review.
- For `In Review`: the id of a reviewer agent other than the task's `assigneeId`.

## Outputs

- The task after each step, as returned by the endpoint or read again with `GET /api/tasks/:id`.
- One `status_changed` event for each status move that changed the status. One `progress_note` event for each note. One `phase_changed` event for each manual phase change.
- A short chat report listing each step taken and the resulting status and phase.

## Stop conditions

- The requested target is `Done`. Stop. This skill never sets `Done`.
- The requested target is `In Progress` from `In Review`. Stop. That move happens only through a reject verdict.
- The task has `needsAttention: true`. Report it and wait for the user. Only the user can clear Needs_Attention.
- The move to `In Review` has no reviewer id, or the reviewer id equals `assigneeId`.
- The move to `In Progress` is requested for a task with no assignee. Ask the user who should work the task.
- The task is `Queued` with `readiness` of `waiting`. Ask the user before starting it, because its prerequisites are not finished.
- The status endpoint returns `conflict` with reason `illegal_transition`, or `review_gate_required`. Report the source and target from the error. Do not try another route to the same status.
- Any write returns an error envelope. Report the `code` and `reason`, then stop.

## Verification steps

1. After `POST /api/tasks/:id/status`, call `GET /api/tasks/:id` and confirm `task.status` equals the target.
2. Call `GET /api/tasks/:id/timeline` and confirm exactly one new `status_changed` event whose `meta.from` and `meta.to` match the move.
3. After `POST /api/tasks/:id/notes`, confirm the `history` of `GET /api/tasks/:id` contains a `progress_note` entry with the same text.
4. After `POST /api/tasks/:id/phase`, confirm `task.phase` equals the requested phase and that one `phase_changed` event was recorded.
5. After a move to `In Review`, confirm `task.reviewerId` equals the reviewer id sent.

## Instructions

1. Read `GET /api/tasks/:id` and `GET /api/plan`. Note the status, phase, assignee, `needsAttention` and readiness. Check the stop conditions.
2. Carry out the work one step at a time. Use these calls:
   - Progress: `POST /api/tasks/:id/notes` with `{"text": "<factual summary of what changed>"}`.
   - Phase: `POST /api/tasks/:id/phase` with `{"phase": "Executing"}` or `{"phase": "Verifying"}`. These phases are allowed only while the task is `In Progress`.
   - Blocked: `POST /api/tasks/:id/status` with `{"status": "Blocked"}` from `In Progress`. Record the blocking reason in a progress note first.
   - Unblocked: `POST /api/tasks/:id/status` with `{"status": "In Progress"}` from `Blocked`.
   - Requeue: `POST /api/tasks/:id/status` with `{"status": "Queued"}` from any status other than `Done`. Use this only when the user asks.
3. Starting work: move the task from `Queued` to `In Progress` with `POST /api/tasks/:id/status` and `{"status": "In Progress"}`. The phase becomes `Executing` automatically, and that change records no `phase_changed` event.
4. Before requesting review:
   a. Set the phase to `Verifying` with `POST /api/tasks/:id/phase`.
   b. Run the checks the task description names. Record the commands and their outcome in a progress note.
   c. If any check failed, record the failure and keep working. Do not request review.
5. Request review: `POST /api/tasks/:id/status` with `{"status": "In Review", "reviewerId": "<reviewer agent id>"}`. The reviewer must be an agent other than `assigneeId`.
6. Stop after the move to `In Review`. The review is performed by `coordinate-review` under a reviewer other than the assignee.
7. Guardrails. Never use a permission-bypass option. Never enable automatic approval. Never delete a file or a task. Never run a Git command that changes repository state. Never create a worktree. Never set `Done`.
