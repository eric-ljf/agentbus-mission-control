---
name: swarm-planner
description: Read the dependency-aware Execution_Plan from GET /api/plan and report its waves, ready Tasks, waiting reasons, Wave_Handoff and Wave_Checkpoint. Changes no Task_Status. Use when you need to know what can run now, what waits and why, before starting work.
kind: swarm
statuses: Queued, In Progress, Blocked, In Review, Done
phases: Planned, Executing, Verifying, Recovering, Reviewing, Completed
activity: dependency_added, dependency_removed
review_gate: Read-only planning. Planning never approves or rejects a Task. Done is reached only by an Approved Verdict from a Reviewer who is not the assignee, and Needs_Attention blocks further Verdicts until the user clears it.
---

# Swarm Planner

Use this Skill to turn the unfinished Tasks of Mission Control into waves that can be run in order. The plan is computed on each request and is never stored, so every reading reflects the current Store.

## Inputs

- The base URL of the running Mission Control API.
- `GET /api/plan`: the Execution_Plan. Read-only.
- `GET /api/tasks/:id`: the Task with its prerequisites, dependents and Handoffs. Read-only. Use it when a plan reading needs more detail.
- The user's request, when it names a Dependency to add or remove.

## Outputs

A plan summary that a coordinator can act on:

- Each wave in ascending index order. For each Task in the wave: title, Task_Status, Task_Phase, assignee name (or "Unassigned"), readiness and reason, in plan order.
- The ready Tasks of Wave 0, labelled as one group that can run in parallel.
- Each waiting Task with the unfinished prerequisites its reason names, with their Task_Status.
- The Wave_Handoff and Wave_Checkpoint of each wave.
- The HUD summary: current wave index, counts, active Tasks and any Task flagged as started before its dependencies completed.
- For any Dependency the user asked to change, the result and the Activity_Event it recorded (`dependency_added` or `dependency_removed`).

## Stop conditions

- `GET /api/plan` returns 409 with reason `dependency_cycle`. Stop. Report the error message and `error.cycle`, which lists the Task identifiers of the cycle in path order with the first identifier repeated at the end. Do not produce a partial plan, do not start any wave, and do not remove a Dependency to break the cycle. Removing a Dependency needs the user's decision.
- `GET /api/plan` returns any other error, or the body cannot be read. Stop and report the status code and the error envelope.
- A requested Dependency is rejected. Report the reason (`dependency_self`, `dependency_cycle`, `dependency_exists`, `task_done`, or not found) and leave the graph as it is.
- The plan looks wrong, but the user has not asked for a Dependency change. Report the concern and ask. Do not edit the graph.

## Verification steps

1. Each unfinished Task has a wave index of 0 when none of its prerequisites is unfinished. Otherwise its index is one more than the largest index among its unfinished prerequisites. Check every Task that has at least one prerequisite.
2. The Tasks in each wave are in ascending `createdAt` order, and Tasks with equal `createdAt` are in ascending identifier order.
3. No two Tasks in one wave have a Dependency between them.
4. A Task is ready only when its Task_Status is `Queued`, its Needs_Attention flag is false, and every prerequisite is `Done`. Any other Task is waiting, active or blocked, and its reason matches that state.
5. Each wave shows a Wave_Checkpoint with status `blocked` when a Task in the wave is `Blocked` or has Needs_Attention set, and `pending` otherwise. Each prerequisite with no Handoff shows the text "no handoff note".
6. After any Dependency change, read `GET /api/plan` again and repeat checks 1 to 5.

## Instructions

### 1. Read the plan

1. Call `GET /api/plan`. Stop on a cycle error, as described above.
2. Read the waves in ascending index order. A Task's wave index comes from the unfinished prerequisites only. A prerequisite that is `Done` drops out of the calculation.
3. Within a wave, the order is ascending `createdAt`, then ascending Task identifier. The same Store always gives the same order.

### 2. Understand readiness

- **Ready**: `Queued`, Needs_Attention false, every prerequisite `Done`. A ready Task always sits in Wave 0, because it has no unfinished prerequisite. Ready Tasks of Wave 0 can run in parallel with each other.
- **Waiting**: `Queued` with at least one unfinished prerequisite (reason `waiting_on`, listing each one with its Task_Status), or `Queued` with no unfinished prerequisite but Needs_Attention set (reason `needs_attention`).
- **Active**: `In Progress` or `In Review`. Report the assignee name and the Task_Phase.
- **Blocked**: `Blocked`. Report the Task_Phase, which is `Recovering`.
- A Task flagged `startedBeforeDependencies` is active while a prerequisite is still unfinished. Report it. The status endpoint does not enforce readiness, so that flag shows a start that already happened. It does not authorise a new start.

### 3. Read the handoff and checkpoint of each wave

- **Wave_Handoff**: for every Task in the wave, the latest Handoff_Note of each of its prerequisites, including prerequisites that are already `Done`. Progress_Notes do not appear here. A prerequisite without a Handoff shows "no handoff note".
- **Wave_Checkpoint**: an object with `id` (`wave-<index>`), `status` (`blocked` or `pending`), and `requires`. The `requires` list has three conditions: every Task of the wave is `Done` through the Review_Gate, no Task needs attention, and the receiving Agent has read each Wave_Handoff note. The API cannot observe reading, so record it: the receiving Agent posts a Progress_Note starting with `Read wave handoff:` on its Task. The API marks the checkpoint satisfied when every Task of the wave is `Done`. The wave then leaves the plan.

### 4. Change Dependencies only on request

Make a change only when the user asks for it, one edge at a time:

- Add: `POST /api/tasks/:id/dependencies` with body `{ "dependsOnTaskId": "<id>" }`. Returns 201 with the edge and records `dependency_added`.
- Remove: `DELETE /api/tasks/:id/dependencies/:dependsOnTaskId`, which removes the edge and deletes no file or task. Returns 204 and records `dependency_removed`.

Read `GET /api/plan` again after each change.

### 5. Keep the planner read-only in effect

- Planning does not change Task_Status, Task_Phase, assignee, Verdicts or Needs_Attention.
- Planning does not start a waiting Task. Starting ready Tasks belongs to the `parallel-task` Skill.
- Planning never supplies a Verdict. A Verdict's Reviewer must differ from the Task's assignee. The API rejects a same-Agent Verdict with `reviewer_is_assignee`.
- Never enable automatic approval or any permission-bypass mode.
- Do not run any Git command that changes repository state, create a worktree, or delete a file.
