---
name: coordinate-review
description: Give an Approved or Rejected verdict on a task In Review, as a reviewer other than the assignee, with the required comment. Use when a task is In Review and needs an approve or reject decision.
kind: coordinate
statuses: In Review, In Progress, Done
phases: Reviewing, Executing, Completed
activity: verdict, progress_note
review_gate: A verdict is given only by a reviewer agent other than the assignee. Approved sets Done. Rejected sets In Progress and needs a comment. Verdicts are blocked while Needs_Attention is set.
---

# Coordinate Review

This skill gives the verdict on a task that is In Review. A verdict is given only by a reviewer agent other than the task's assignee. The API enforces this rule, and this skill also checks it before sending anything.

Base URL: `http://localhost:4000/api`. Every request and response body is JSON. Errors use the envelope `{"error": {"code", "message", "field", "reason"}}`.

## Inputs

- The task id.
- `GET /api/tasks/:id`: the task with `status`, `assigneeId`, `needsAttention`, `consecutiveRejections`, `verdicts` and `history`.
- The reviewer agent id. This must differ from `assigneeId`.
- The verdict: `Approved` or `Rejected`.
- The comment. Required for `Rejected`: 1 to 1000 characters with at least one non-space character. Optional for `Approved`: 0 to 1000 characters.
- The verification evidence, read from the `progress_note` entries in `history`.

## Outputs

- For `Approved`: the task moves to `Done`, its `consecutiveRejections` becomes 0, and one `verdict` event is recorded.
- For `Rejected`: the task moves to `In Progress`, its `consecutiveRejections` increases by 1, and one `verdict` event is recorded. When the count reaches 3, `needsAttention` becomes true.
- A short chat report: the verdict, the reviewer id, the comment, and the resulting status.

## Stop conditions

- The task status is not `In Review`. The API rejects the verdict with `not_in_review`. Stop.
- `needsAttention` is `true`. The API rejects the verdict with `needs_attention`. Stop and tell the user that the task needs attention. Do not call `POST /api/tasks/:id/attention/clear`. Only the user clears Needs_Attention.
- The reviewer id equals `assigneeId`. The API rejects this with `reviewer_is_assignee`. Stop. Ask the user for a different reviewer. Do not reassign the task to get around this rule.
- The current agent is the assignee of the task. Stop. An assignee never reviews its own work.
- The history contains no verification progress note. Stop, and ask the assignee to record verification through `coordinate-task`.
- The verdict is `Rejected` and the comment is blank after trimming. Write a comment that names the specific gap before sending.
- Any write returns an error envelope. Report the `code` and `reason`, then stop. Do not send a second verdict for the same review.

## Verification steps

1. Read the response of `POST /api/tasks/:id/verdict`. It returns status 201 with the stored verdict. Confirm the `verdict`, `reviewerId` and `comment` match the values sent.
2. Call `GET /api/tasks/:id`. Confirm `task.status` is `Done` for `Approved` and `In Progress` for `Rejected`.
3. In the same response, confirm `verdicts` lists the new verdict first (newest first).
4. Confirm `consecutiveRejections` changed as expected: plus 1 for `Rejected`, 0 for `Approved`. For a third consecutive `Rejected`, confirm `needsAttention` is `true`.
5. Call `GET /api/tasks/:id/timeline` and confirm exactly one new `verdict` event.

## Instructions

1. Read `GET /api/tasks/:id`. Check every stop condition above before continuing.
2. Read the `progress_note` entries in `history`. Compare them with the task description and the acceptance criteria written there.
3. Choose the verdict.
   - `Approved`: the evidence matches the task. Send `POST /api/tasks/:id/verdict` with `{"verdict": "Approved", "comment": "<optional, up to 1000 characters>", "reviewerId": "<reviewer agent id>"}`.
   - `Rejected`: name the gap in specific terms, such as the failing check or the missing requirement. Send `POST /api/tasks/:id/verdict` with `{"verdict": "Rejected", "comment": "<required, 1 to 1000 characters>", "reviewerId": "<reviewer agent id>"}`.
4. Read the response and run the verification steps.
5. After a `Rejected` verdict, the task returns to `In Progress`. The assignee fixes the gap and requests review again through `coordinate-task`.
6. If the response shows `needsAttention: true` after a rejection, stop and report it to the user. The user decides what happens next.
7. Guardrails. Never approve automatically. Never use a permission-bypass option. Never clear Needs_Attention. Never delete a task or a file. Never run a Git command that changes repository state. Never create a worktree.
