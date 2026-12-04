---
name: coordinate-agents
description: Assign open tasks to agents and rebalance them, recording each change as a first assignment or a handoff. Use when open tasks need an owner or work must move between agents.
kind: coordinate
statuses: Queued, In Progress, Blocked
phases: Planned, Executing, Recovering
activity: assigned, handoff
review_gate: Assignment only. This skill never gives a Verdict. Verdicts come only from a reviewer agent other than the assignee, through coordinate-review.
---

# Coordinate Agents

This skill decides who works on which task. It changes assignees only. It does not move tasks between statuses and it never gives a verdict.

Base URL: `http://localhost:4000/api`. Every request and response body is JSON. Errors use the envelope `{"error": {"code", "message", "field", "reason"}}`.

## Inputs

- `GET /api/agents`: each agent with `id`, `name`, `role`, `tags` and `status` (`online`, `busy` or `offline`).
- `GET /api/tasks`: each task with `id`, `title`, `status`, `assigneeId`, `phase`, `needsAttention` and `latestVerdict`.
- `GET /api/plan`: the execution plan with waves, per-task `readiness` and `reason`, and each task's assignee name.
- The user's request: the task id, and the target agent id or name. For a handoff or an unassign, a handoff note of 1 to 280 characters after trimming.

## Outputs

- For each change, the task returned by `POST /api/tasks/:id/assignee`, with `assigneeId` set to the new value (or `null` for an unassign).
- A short report in the chat listing, per change: task id, title, previous assignee, new assignee, and the handoff note when one was written.
- The activity event each change produced: `assigned` for a first assignment, `handoff` for a re-assignment or unassign.

## Stop conditions

- The task status is `Done`. A finished task is not reassigned.
- The task id or agent id is not in the lists from the Inputs step (the API returns `not_found`).
- The target agent is the current assignee. The API rejects this as a validation error, so nothing needs to be sent.
- A re-assignment or unassign has no handoff note, or the note is blank after trimming. Ask the user for the note.
- The target agent has status `offline` and the user has not confirmed the assignment.
- Any write returns an error envelope. Report the `code` and `reason`, then stop. Do not repeat the same write.

## Verification steps

1. After each `POST /api/tasks/:id/assignee`, call `GET /api/tasks/:id` and confirm `task.assigneeId` equals the agent id sent (or `null` for an unassign).
2. Call `GET /api/tasks/:id/timeline` and confirm exactly one new `assigned` or `handoff` event for that task.
3. For a handoff, call `GET /api/tasks/:id` and confirm the `handoffs` list has a new entry whose `note` matches the text sent.
4. Call `GET /api/plan` and confirm the task shows the new assignee name in its wave.

## Instructions

1. Read the current state first: `GET /api/agents`, `GET /api/tasks` and `GET /api/plan`. Do not rely on values read earlier in the session.
2. Check the task status and the target agent status against the stop conditions above.
3. Choose the change type from the task's current `assigneeId`:
   - No current assignee: first assignment. Send `POST /api/tasks/:id/assignee` with `{"agentId": "<agent id>"}`. No note is needed.
   - A different current assignee: handoff. Write the note before sending it. The note states what was done, what remains, and any constraint the next agent must respect. Send `{"agentId": "<new agent id>", "note": "<text>"}`.
   - Unassign: send `{"agentId": null, "note": "<text>"}`.
4. If the task has `readiness` of `waiting` in the plan, report it in the chat with its unfinished prerequisites. The API does not block starting such a task, so the user should know the task may begin before its prerequisites finish.
5. Do not start work on the task from this skill. Work is carried out through `coordinate-task`.
6. Guardrails. Never use a permission-bypass option. Never enable automatic approval. Never delete a file or a task. Never run a Git command that changes repository state. Never create a worktree. Never submit a verdict; that is only for a reviewer other than the assignee, through `coordinate-review`.
