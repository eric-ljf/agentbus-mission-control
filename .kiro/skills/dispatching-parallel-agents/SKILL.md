---
name: dispatching-parallel-agents
description: Start several independent Tasks of one Wave together, one agent per Task, then collect and record each result. Use when a wave has two or more ready tasks with no shared files.
kind: playbook
statuses: Queued, In Progress, Blocked, In Review
phases: Planned, Executing, Recovering, Reviewing
activity: assigned, status_changed, progress_note, handoff, verdict
review_gate: A dispatched Task reaches Done only through an Approved Verdict from a Reviewer who is not the assignee. This playbook never records a Verdict.
---

# Dispatching Parallel Agents

Use this playbook when a Wave of the Execution_Plan holds two or more ready Tasks. The Tasks must have no Dependency between them and must not touch the same files. Each Task goes to its own agent, so the agents work at the same time.

## Inputs

- The Execution_Plan from `GET /api/plan`. Use the Wave whose Tasks are classified as ready.
- For each candidate Task, from `GET /api/tasks/:id`: id, title, description, priority, status, phase, assigneeId, reviewerId, needsAttention, and the prerequisites list.
- The Agent roster from `GET /api/agents`. Only Agents with status `online` are free for a new Task.
- The Wave_Handoff of the Wave, taken from the plan response.
- The file scope of each Task, as written in its description. If the description does not name files, the scope is unknown.

## Outputs

- A dispatch table with one row per Task: Task id, agent id, and the Task_Status the Task reached.
- One `status_changed` Activity_Event per Task moved from Queued to In Progress.
- One `assigned` Activity_Event per Task that received its first assignee.
- A progress note on each Task with the agent's result summary.
- A list of Tasks that were not dispatched, each with the reason.

## Stop conditions

- Two candidate Tasks share a file or have a Dependency between them. Keep one of them out of this run and report the pair.
- No online Agent is free for a candidate Task. Leave that Task in Queued and report it.
- A Task already has an assignee. Keep that assignee: this playbook never reassigns. If that agent is online, dispatch the Task to it as in `parallel-task`; otherwise leave the Task in Queued and report it.
- Any request in the dispatch or collection steps fails. Stop starting new Tasks. Leave the Tasks already in progress in their current status. Report the Task id, the step, and the error code.
- A candidate Task is no longer Queued or has needsAttention set when its turn comes. Skip it and report the reason.

## Verification steps

1. Before dispatch, call `GET /api/plan` and confirm each Task in the group is still classified as ready.
2. After each assignment, call `GET /api/tasks/:id` and confirm assigneeId is the chosen agent.
3. After each move to In Progress, confirm the status is In Progress and the phase is Executing.
4. Call `GET /api/tasks/:id/timeline` for each Task. Confirm exactly one `status_changed` event from Queued to In Progress, and one `assigned` event on the first assignment.
5. After collection, confirm each Task is In Progress, Blocked or In Review. Confirm no `verdict` event was recorded during this run.

## Instructions

Mapping for this playbook:

- Task_Status: Queued before dispatch, In Progress when an agent is working, Blocked when an agent cannot continue, In Review when the agent has finished and the Task waits for the Review_Gate.
- Task_Phase: Planned (default for Queued), Executing (default for In Progress), Recovering (default for Blocked), Reviewing (default for In Review).
- Activity_Event types: `assigned`, `status_changed`, `progress_note`, `handoff` and `verdict`. The `verdict` type appears only when the Review_Gate records one. This playbook does not record it.
- Review_Gate: Any Task that reaches In Review waits for a Verdict. A Reviewer who is not the assignee gives the Verdict. Set reviewerId to a Reviewer other than the assignee, and the API rejects a Verdict from the assignee.

Steps:

1. Build the group. Take the ready Tasks of the Wave. Drop any Task that shares a file or a Dependency with another Task in the group. Record each dropped Task with its reason.
2. Pick one agent per Task. Give each agent at most one Task in this run. Prefer an agent whose role fits the Task. Skip agents that are busy or offline.
3. Assign each Task with `POST /api/tasks/:id/assignee` and body `{agentId}`. A first assignment needs no note.
4. Move each Task to In Progress with `POST /api/tasks/:id/status` and body `{status: "In Progress"}`.
5. Give each agent its brief: the Task title, the description, the Wave_Handoff, and the file scope. Agents write progress with `POST /api/tasks/:id/notes`. An agent changes only files inside its scope.
6. Collect results. Read each Task with `GET /api/tasks/:id`.
   - If the agent reports completion, post a progress note with the result summary. Move the Task to In Review with `POST /api/tasks/:id/status` and body `{status: "In Review", reviewerId}`. Choose a reviewerId that is not the assignee.
   - If the agent reports a blocker, post a progress note that names it, then move the Task to Blocked.
7. Write the result table. Do not move any Task to Done. Only an Approved Verdict sets Done.

Limits:

- Do not enable automatic approval. Do not use any option that skips permission prompts.
- Do not record a Verdict in this playbook. A Reviewer who is not the assignee records it.
- Do not run any Git command that changes repository state. Do not create Git worktrees. Do not delete files.
