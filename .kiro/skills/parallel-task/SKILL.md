---
name: parallel-task
description: Dispatch the ready Tasks of one wave to their assigned Agents in parallel, record the wave context handoff, and gate the next wave on verification. Starts only ready Tasks. Use when the ready, already-assigned tasks of one wave should start together.
kind: swarm
statuses: Queued, In Progress, Blocked, In Review, Done
phases: Executing, Verifying, Recovering, Reviewing, Completed
activity: status_changed, handoff, progress_note, phase_changed, verdict, recovery_recorded
review_gate: Dispatch never approves work. A Task reaches In Review by status change and reaches Done only through an Approved Verdict from a Reviewer who is not the assignee. Needs_Attention stops dispatch until the user clears it.
---

# Parallel Task

Use this Skill to run one wave of the Execution_Plan. It starts only ready Tasks, works one wave at a time, and checks each wave before the next wave starts.

## Inputs

- `GET /api/plan`, read at the start of the run and again before each dispatch.
- The ready Tasks of the lowest open wave: readiness `ready`, Task_Status `Queued`, Needs_Attention false.
- The assignee of each ready Task. An Agent must already be assigned.
- The file paths each ready Task is expected to change, taken from its description.
- For each Task that reaches In Review, a Reviewer chosen by the user whose Agent differs from the assignee.

## Outputs

- For each dispatched Task: Task_Status `In Progress`, Task_Phase `Executing`, and the assignee name.
- The wave context handoff: a Handoff_Note for each Task whose next step belongs to a different Agent, and a Progress_Note on each Task that records its result and the verification run.
- The wave checkpoint result, `pending` or `blocked`, with the reasons.
- A run report that lists the Tasks dispatched, in review, Done, blocked, and the next wave's ready Tasks.

## Stop conditions

- A Task in the wave becomes `Blocked` or gets Needs_Attention. Stop dispatching the wave. Record a Recovery_Record for that Task, then report. The user decides the next step.
- Any status, phase, assignee, note or verdict request returns an error. Stop and report the status code and error envelope. Do not retry a conflict with a different status.
- `GET /api/plan` returns 409 with reason `dependency_cycle`. Stop without dispatching anything.
- A ready Task has no assignee. Do not dispatch it. Assign it first with `dispatching-parallel-agents` (first assignment, no note) or `coordinate-agents`, or ask the user.
- Two ready Tasks in the same wave name a shared file, or a ready Task names a file that another Task in this run already changes. Do not run them in parallel. Ask the user which Task goes first.
- A Verdict is `Rejected`. Stop and report the Verdict_Comment. The Task returns to `In Progress` with phase `Executing`. Resume it only when the user says so.
- The plan shows a waiting Task you were about to start. Never move a waiting Task to `In Progress` by hand. Its readiness is the only permission to start it.
- The Wave_Checkpoint is `blocked`. Do not start the next wave.

## Verification steps

1. Before dispatch, `GET /api/plan` shows the Task as `ready`, with Task_Status `Queued`, Needs_Attention false and an assignee.
2. After dispatch, `GET /api/tasks/:id` shows Task_Status `In Progress` and Task_Phase `Executing`.
3. Before a Task moves to `In Review`, its Task_Phase is `Verifying` and a verification Progress_Note is recorded. This is the rule in the `verification-before-completion` Skill.
4. The Reviewer named in the In Review move and in the Verdict is not the assignee. The Task is `Done` only after an `Approved` Verdict.
5. The Wave_Checkpoint for the wave is `pending` while Tasks are still open, and it is satisfied only when every Task of the wave is `Done` through the Review_Gate, no Task needs attention, and each Wave_Handoff note has been read by the receiving Agent. Then `GET /api/plan` no longer lists that wave.

## Instructions

### 1. Select the wave

1. Call `GET /api/plan`. Stop on a cycle error.
2. Work the lowest open wave first. Ready Tasks always sit in Wave 0, so the first dispatch comes from Wave 0's ready group. A Task in a later wave becomes ready only after all its prerequisites are `Done`.
3. Take only the Tasks whose readiness is `ready`. Ignore waiting, active and blocked Tasks for dispatch.

### 2. Check for shared files

1. For each ready Task, list the file paths its description names.
2. Two Tasks share a file when they name the same path. A Task also conflicts when it names a file that a Task already dispatched in this run is changing.
3. Dispatch only the Tasks that share no file with another Task in the run. For the others, stop and ask the user for the order. Do not separate them with a Git worktree. This Skill never creates worktrees.

### 3. Dispatch in parallel

1. For each non-conflicting ready Task, call `POST /api/tasks/:id/status` with body `{ "status": "In Progress" }`. The phase moves to `Executing` in the same change, so no separate phase event is recorded.
2. Give each Agent its Task, the file list it may change, and the Wave_Handoff text for that Task from the plan.
3. Each Agent works only on the files of its own Task. Agents do not edit files that another dispatched Task names.
4. The status endpoint does not check readiness. The readiness check in step 1 is this Skill's responsibility.

### 4. Record the wave context handoff

1. When a completed Task's next step belongs to a different Agent, reassign it with `POST /api/tasks/:id/assignee` and body `{ "agentId": "<id>", "note": "<context>" }`. The note is 1 to 280 characters after trimming. This records a handoff and feeds the Wave_Handoff of the next wave.
2. For every Task in the wave, post a Progress_Note with `POST /api/tasks/:id/notes` and body `{ "text": "<result and verification run>" }`. Progress_Notes are kept in the Task history. They do not feed the Wave_Handoff, which reads Handoff_Notes only. A wave whose Tasks keep the same Agent therefore shows "no handoff note" for those prerequisites.

### 5. Verify before review

1. While the Task is `In Progress`, call `POST /api/tasks/:id/phase` with body `{ "phase": "Verifying" }`.
2. Run the Task's checks and record the outcome in a verification Progress_Note.
3. Move the Task to review with `POST /api/tasks/:id/status` and body `{ "status": "In Review", "reviewerId": "<id>" }`. The Reviewer must differ from the assignee. The phase becomes `Reviewing`.

### 6. Review

1. The chosen Reviewer submits `POST /api/tasks/:id/verdict` with body `{ "verdict": "Approved" | "Rejected", "comment": "...", "reviewerId": "<id>" }`. A `Rejected` verdict needs a comment.
2. `Approved` moves the Task to `Done`. `Rejected` moves it to `In Progress`, and the run stops for that Task as described above.
3. This Skill never submits a Verdict on work it dispatched, and never names the assignee as Reviewer.

### 7. Check the checkpoint and start the next wave

1. Call `GET /api/plan` again. Read the Wave_Checkpoint for the wave.
2. `blocked`: stop, and report the blocked Tasks and their reasons.
3. `pending`: wait. Some Tasks are still open.
4. Satisfied: the wave has left the plan. Return to step 1 for the new lowest open wave.

### 8. Safety limits

- Never enable automatic approval or any permission-bypass mode. Never approve a Task without a Reviewer's Verdict.
- Do not run any Git command that changes repository state, create a worktree, or delete a file.
- Do not clear Needs_Attention. Only the user clears it, with the attention clear action.
