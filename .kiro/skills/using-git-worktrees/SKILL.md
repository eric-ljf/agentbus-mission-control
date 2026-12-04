---
name: using-git-worktrees
description: Check Git read-only, then record worktree metadata the user created by hand, or stop when Git is unavailable. Use when an agent works in its own Git worktree and the task should record where.
kind: playbook
statuses: Queued, In Progress, Blocked
phases: Planned, Executing, Recovering
activity: worktree_updated, progress_note
review_gate: Worktree metadata is text only and does not satisfy or bypass the Review_Gate. Done still needs an Approved verdict from a reviewer other than the assignee.
---

# Using Git worktrees

This playbook records which Git worktree and branch a Task uses. It never creates a worktree and never runs a Git command. The user creates the worktree by hand. The only Git check is a read-only API call.

## Inputs

Mapping: Task_Status Queued, In Progress or Blocked. Task_Phase Planned, Executing or Recovering. Activity_Event types worktree_updated and progress_note. Review_Gate: none at this step, because worktree metadata does not change review rules.

- The Task id, read with GET /api/tasks/:id.
- The Git_Status returned by GET /api/workspace/git. It is either available (with repository root and branch) or unavailable (with a reason).
- The worktree path and branch that the user has already created by hand. The path is 1 to 260 characters with no control characters. The branch is 1 to 120 characters from letters, digits, `.`, `_`, `/` and `-`, with no `..` and no leading `-`.

## Outputs

Mapping: worktree_updated event on the Task. progress_note event when Git is unavailable. Review_Gate: unchanged.

- Worktree metadata stored with PUT /api/tasks/:id/worktree `{path, branch}`. Send this only when Git is available and the user supplied both values.
- When Git is unavailable, one Progress_Note through POST /api/tasks/:id/notes `{text}` that reads "Worktree status: unavailable" followed by the reason from the Git check. The API derives worktree status and does not store it, so this note is the written record.
- A read-back of the Task's worktreeStatus from GET /api/tasks/:id: `not_configured` when no metadata exists, `unavailable` when metadata exists and Git is unavailable, and `recorded` when metadata exists and Git is available.

## Stop conditions

Mapping: Task_Status In Progress or Blocked during recovery. Task_Phase Recovering. Activity_Event types progress_note. Review_Gate: a stop here never passes or skips the gate.

- Git_Status is unavailable. Stop all worktree steps, record the unavailable note, and continue the rest of the workflow, which does not depend on Git.
- The user has not created the worktree. Stop and ask the user to create it by hand.
- The path or branch fails validation. Stop, show the rejected field to the user, and wait for a corrected value. The API stores nothing on rejection.
- The request asks this playbook to create a worktree, delete a directory, delete a file, change Git configuration or run a Git command. Refuse and report the request to the user.

## Verification steps

Mapping: Task_Status as the Task currently has it. Task_Phase Planned, Executing or Recovering. Activity_Event types worktree_updated and progress_note. Review_Gate: the verification does not change the gate.

1. Call GET /api/workspace/git before any write and record the Git_Status returned.
2. After a PUT, call GET /api/tasks/:id. The path and branch must match the values sent, and worktreeStatus must be `recorded` when Git is available.
3. When Git is unavailable, call GET /api/tasks/:id. worktreeStatus must be `unavailable` if metadata exists, or `not_configured` if none exists.
4. Call GET /api/tasks/:id/timeline. A worktree_updated event must appear for each successful PUT or DELETE.
5. Confirm that the playbook ran no Git command and deleted no file or directory.

## Instructions

Mapping: Task_Status Queued, In Progress or Blocked. Task_Phase Planned, Executing or Recovering. Activity_Event types worktree_updated and progress_note. Review_Gate: worktree metadata is text only and never changes who may approve a Task.

1. Call GET /api/workspace/git. This is the only Git check. It reads files and starts no process. Do not run `git` yourself.
2. If the result is unavailable, post the unavailable Progress_Note described in Outputs, then stop the worktree steps.
3. If the result is available, ask the user to confirm the worktree and branch that the user created by hand. Then send PUT /api/tasks/:id/worktree `{path, branch}`.
4. Clear metadata with DELETE /api/tasks/:id/worktree only when the user asks. The call clears the metadata and deletes nothing: no directory, file or Git reference is removed.
5. Keep the Task's Review_Gate unchanged. Recording a worktree does not move a Task, does not issue a verdict and does not approve work.

Rules that apply to every step:

- Never create a worktree, and never run a Git command that changes repository state or configuration.
- Never delete a file or a directory.
- Never use a permission-bypass option, and never approve a Task automatically.
