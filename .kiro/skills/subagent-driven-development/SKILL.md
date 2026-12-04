---
name: subagent-driven-development
description: An orchestrator dispatches one implementation agent per Task and routes each result through the Review_Gate. The orchestrator never edits code itself. Use when an orchestrator hands each task of a plan to its own implementation agent.
kind: playbook
statuses: Queued, In Progress, Blocked, In Review, Done
phases: Planned, Executing, Verifying, Recovering, Reviewing, Completed
activity: assigned, handoff, status_changed, progress_note, verdict, phase_changed
review_gate: Done is reached only through an Approved Verdict from a Reviewer who is not the assignee. A Rejected Verdict returns the Task to In Progress. Three consecutive Rejected Verdicts set needsAttention, and only the user can clear it.
---

# Subagent-Driven Development

Use this playbook when one or more Tasks need code or document changes. The orchestrator is the agent that assigns work and moves Tasks. It dispatches one implementation agent per Task. Every result passes through the Review_Gate. The orchestrator never edits project files.

## Inputs

- The Task to work on, from `GET /api/tasks/:id`: id, title, description, priority, status, phase, assigneeId, reviewerId, needsAttention, consecutiveRejections, and the prerequisites list.
- The Agent roster from `GET /api/agents`, with each Agent's role and status.
- The Handoff_Context of the latest handoff, when the Task is being reassigned. It lists the unmet prerequisites and the latest recovery record.
- The verdicts already stored on the Task, with their comments, from `GET /api/tasks/:id`.

## Outputs

- One implementation agent recorded as assignee of the Task. A reassignment carries a handoff note.
- One `status_changed` Activity_Event for each status move.
- A progress note from the implementation agent that summarizes the change and lists what it verified.
- One Verdict per review, stored by the Reviewer. A Rejected Verdict always has a comment.
- The Task_Phase after each step, as shown by the Task.

## Stop conditions

- A prerequisite of the Task is not Done. Do not dispatch the Task. Report the prerequisite id and its status.
- The Task has needsAttention set to true. Stop. Verdicts are blocked until the user clears the flag. Report the Task to the user.
- The only available Reviewer is the assignee. Stop and report. Do not review the Task yourself.
- The implementation agent reports a blocker. Move the Task to Blocked, record a progress note that names the blocker, and stop work on that Task.
- A Verdict request returns a conflict or a validation error. Stop, report the error code and reason, and do not resubmit until the cause is fixed.
- A third consecutive Rejected Verdict sets needsAttention. Stop and report it.

## Verification steps

1. Before dispatch, call `GET /api/tasks/:id`. Confirm the Task is Queued (or In Progress for a re-dispatch), needsAttention is false, and every prerequisite is Done.
2. After assignment, confirm assigneeId is the chosen agent. If the Task was reassigned, confirm one `handoff` event exists and its context lists the unmet prerequisites.
3. After the agent finishes, confirm the status is In Review, the phase is Reviewing, reviewerId is set, and reviewerId differs from assigneeId.
4. After each Verdict, confirm exactly one `verdict` event was recorded. An Approved Verdict moves the Task to Done with phase Completed and resets consecutiveRejections to 0. A Rejected Verdict moves the Task to In Progress with phase Executing and adds one to consecutiveRejections.
5. Confirm the orchestrator recorded no project file changes during the run. Its records are assignments, status moves, notes and handoff notes.

## Instructions

Mapping for this playbook:

- Task_Status: In Progress while the implementation agent works. In Review while the Task waits for the Review_Gate. Blocked when work cannot continue. Queued only through requeue. Done only through an Approved Verdict.
- Task_Phase: Executing while the agent works. Verifying before the Task moves to In Review, with a verification progress note. Recovering after a recovery record. Reviewing while the Task is In Review. Completed when the Task is Done.
- Activity_Event types: `assigned` and `handoff` for assignment, `status_changed` for each move, `progress_note` for agent notes, `verdict` for review decisions, and `phase_changed` for phase changes.
- Review_Gate: Only an Approved Verdict from a Reviewer who is not the assignee moves a Task from In Review to Done. A Rejected Verdict returns it to In Progress.

Steps:

1. Confirm the stop conditions do not apply to the Task.
2. Choose an implementation agent with status `online`. Assign it with `POST /api/tasks/:id/assignee` and body `{agentId}`. A first assignment needs no note. A reassignment or unassignment needs a note of 1 to 280 characters. That note is the handoff note.
3. Move the Task to In Progress with `POST /api/tasks/:id/status` and body `{status: "In Progress"}`.
4. Send the agent the Task title, description, and the Handoff_Context. The agent records progress with `POST /api/tasks/:id/notes`.
5. Before the Task leaves In Progress, the agent sets the phase to Verifying with `POST /api/tasks/:id/phase` and body `{phase: "Verifying"}`. The agent then records a verification progress note that lists the checks it ran.
6. When the agent finishes, move the Task to In Review with `POST /api/tasks/:id/status` and body `{status: "In Review", reviewerId}`. The reviewerId is a Reviewer who is a separate agent or the user. It must not be the assignee.
7. The Reviewer reads the Task and its notes, then submits the Verdict with `POST /api/tasks/:id/verdict` and body `{verdict, comment, reviewerId}`. Approved moves the Task to Done. Rejected needs a comment and returns the Task to In Progress.
8. After a Rejected Verdict, do not edit files. Send the Verdict comment to the implementation agent and repeat from step 4.
9. Never move a Task to Done with the status endpoint. The endpoint rejects that move, and only the Verdict endpoint can set Done.

Limits:

- The orchestrator never edits project files, and it never acts as the assignee's replacement on a Task it reviews.
- Do not enable automatic approval. Do not use any option that skips permission prompts.
- Do not run any Git command that changes repository state. Do not create Git worktrees. Do not delete files.
