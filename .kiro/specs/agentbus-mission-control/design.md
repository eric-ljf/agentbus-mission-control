# Design Document

## Overview

AgentBus Mission Control is a single-user, local web app. A React + Vite Frontend talks to a small Node API over HTTP/JSON and receives live updates over Server-Sent Events (SSE). All state lives in one local JSON file. `npm run dev` starts both processes.

Key design decisions and rationale:

| Decision | Choice | Rationale |
|---|---|---|
| Store | Single JSON file (`data/agentbus.json`), loaded into memory, written atomically (temp file + `fsync` + rename) before each success response | Meets Req 11 (single local file, write-before-ack, failure leaves old data intact). Avoids native modules such as `better-sqlite3`, which need a toolchain on Windows, and avoids the experimental `node:sqlite`. Up to 10,000 records loads well within 5 seconds. |
| API server | Node `http` + a tiny hand-rolled router, or Express if preferred | One runtime dependency at most. A route table of ~15 endpoints does not need a framework. This design assumes Express to keep the code conventional (see Dependencies). |
| Live updates | SSE (`GET /api/events/stream`) with polling fallback | Native in browsers, no dependency, one-way push fits the need. Satisfies the 1 to 2 second refresh targets (Req 2.6, 8.5, 9.8). |
| Drag and drop | `@dnd-kit/core` | Keyboard-capable, small, and allowed by Req 13.3. Keyboard move controls on each card are separate buttons/menu (Req 4.9). |
| Mutations | All writes go through a single serialized `Mutator` that clones state, applies a pure domain function, persists, then swaps in memory | Gives atomicity for Handoff + event (Req 5.3), and keeps memory consistent with disk on write failure (Req 11.5, 8.2). |
| Domain logic | Pure functions in `server/domain/` with no I/O | Easy to unit and property test. |
| Simulator | Runs in the API process, uses the same domain functions as user actions | Keeps events and validation identical; simple on/off with a timer. |

### Enhancement scope

The coordination enhancement (Requirements 14 to 29) extends this design without replacing it. It adds task dependencies with cycle rejection, handoff context, recovery records, a task-scoped coordination timeline, a computed dependency-aware execution plan (waves), an explicit Task_Phase model, optional worktree metadata with read-only Git detection, a read-only skill inventory, and project Skill files. Everything still runs in the existing Node process, persists to the same JSON file (schema version 2), and changes state only through the Mutator.

### Decisions

Each decision below was taken without a user answer. Each one can be revisited in a later review.

| # | Decision | Rationale |
|---|---|---|
| D1 | Dependencies are stored as edge records in a `dependencies` collection, not as a `dependsOn` array on Task. | Edges carry their own id, timestamp and sequence, so removal, persistence and timeline events stay simple. Each edge is checked for uniqueness on `(taskId, dependsOnTaskId)`. |
| D2 | The Execution_Plan is computed on each request and never stored. | Derived state cannot go stale. Output is deterministic for a given Store, so tests can assert it exactly. |
| D3 | The plan graph contains unfinished Tasks only. A prerequisite that is `Done` is treated as satisfied and removed from the graph. | Wave indexes stay stable while work moves from Queued to In Progress to In Review. A running task keeps its wave. |
| D4 | A Task is ready only when it is Queued, has Needs_Attention false, and every prerequisite is `Done`. Active tasks are never reported as ready. | Ready means "start this now". An active task is already started. |
| D5 | The status endpoint does not enforce dependency readiness. A move to In Progress with unfinished prerequisites succeeds and is flagged by the Execution_HUD as started before its dependencies completed. | Requirement 4 behavior must stay unchanged (Requirement 29.1). Enforcing readiness would change the Transition_Table. This is a known limitation: an agent can start a waiting task by hand. |
| D6 | Deleting a Task removes every Dependency that references it, in the same transition as `task_deleted`. Recovery records and handoffs of the deleted Task are kept, as verdicts and notes already are. | Dangling edges would break the plan. Keeping history matches the existing deletion rule (Requirement 3.9). |
| D7 | Cycle detection runs twice. Adding a Dependency checks the cycle inside the Mutator transition (400 `dependency_cycle`). Plan computation re-checks the stored graph and returns 409 `dependency_cycle` with no partial plan. | The write path prevents cycles. The read path still protects against corrupted or hand-edited data. |
| D8 | Five Coordination_Event_Types are added to the Activity_Event model: `dependency_added`, `dependency_removed`, `phase_changed`, `recovery_recorded`, `worktree_updated`. No separate audit log is created. | The brief asks for the existing activity model to be extended. Requirement 8.1 (one event per occurrence) still holds. |
| D9 | An automatic Task_Phase change caused by a Task_Status change records no separate `phase_changed` event. | The status event already describes the occurrence. A second event would duplicate it under Requirement 8.1. |
| D10 | Recording a recovery never changes Task_Status, assignee or Verdicts. The nextAction is advisory and is carried out through the existing status and assignment endpoints. | No hidden state transitions. Each change keeps its own audit trail. |
| D11 | Recovery is allowed only for In Progress and Blocked Tasks. Recording one on an In Progress Task sets Task_Phase to `Recovering`. | These are the states of blocked or interrupted work. Other states have no recovery to record. |
| D12 | Task_Phase is a refinement of Task_Status. The permitted phases per status are fixed (see the Execution phase model below). Only In Progress allows a manual phase change. | Keeps the status state machine authoritative and the phase model small. |
| D13 | Git detection uses read-only file checks only: walk up from the project directory looking for a `.git` entry, then read `HEAD` (or the `gitdir:` pointer in a `.git` file). No Git subprocess is started. | No command can mutate the repository, and no `git` binary is required. This project is not a Git repository today, so the default state is `unavailable` and is tested that way. |
| D14 | Worktree_Metadata is text only. It is never validated against the file system beyond a read-only `pathExists` flag. Worktrees are never created. | Satisfies the brief's "do not create worktrees automatically" rule. |
| D15 | The skill inventory is parsed from simple `key: value` frontmatter in each `.kiro/skills/<name>/SKILL.md`. The mapping lives in each Skill file, so the inventory has one source of truth. | The mapping stays next to the instructions it describes. No parser dependency is needed. |
| D16 | Migration is pure and deterministic. The original file is copied to `agentbus.json.v1.bak` (or the next free `.v1.bak.<N>`) before the migrated file is written. Migrated Handoffs get `context: null` and display "Context not recorded". | Backup-before-migrate follows the project guardrail. Null context avoids inventing history. |
| D17 | The Wave_Checkpoint and Wave_Handoff are computed, not stored. The checkpoint is `blocked` or `pending`. A checkpoint becomes satisfied when all Tasks of the Wave are Done, at which point the Wave leaves the plan. | Avoids stored gate state that could disagree with the Tasks. |
| D18 | Plan, HUD, Team and skill views add no new SSE kind. Dependency, recovery, phase and worktree changes send the existing `tasks` and `activity` signals. | Reuses the one-signal-path model and the existing live-update code. |
| D19 | The final verification gate (browser flow and HTTP smoke) stays in tasks.md because the enhancement brief requires it. The workflow rule that tasks should not run the application is overridden for this gate only. The gate is executed as scripted checks. If no browser runtime is available, the limitation is reported rather than skipped silently. | The user asked for these checks explicitly. Keeping them as a named gate keeps them visible. |
| D20 | The new test sub-tasks are required (no `*`). Property tests use the existing `fast-check` dependency, and each property runs at least 100 iterations. Deterministic unit tests cover the validation, cycle, readiness and wave rules required by the brief. | Matches the brief and the enhancement's requirement that `npm test` pass. |

### Dependencies

Runtime (`dependencies`): `express`, `react`, `react-dom`, `@dnd-kit/core`.
Dev only: `vite`, `@vitejs/plugin-react`, `concurrently`, `vitest`, `fast-check`, `@testing-library/react`, `jsdom`, `supertest`.
Versions are pinned exactly in `package.json`.

### Research notes

- SSE over `EventSource` reconnects automatically, which also helps the connection-lost banner (Req 12.6).
- Atomic JSON replacement via write-to-temp then `rename` is atomic on the same volume on POSIX and on Windows (Node uses `MoveFileEx` with replace), so a crash leaves either the old or new file.
- `concurrently` with `--kill-others-on-fail` and `--names API,Frontend` gives the component-identified failure output required by Req 13.7.
- Vite's `server.strictPort: true` makes a port conflict fail instead of silently choosing another port (Req 13.6). The API does the same by handling `EADDRINUSE`.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React App]
    SSE[EventSource client]
  end
  subgraph Node["Node API process"]
    R[HTTP Router + validation]
    D[Domain functions - pure]
    M[Mutator - serialized writes]
    S[(Store - in-memory state)]
    SIM[Simulator]
    BUS[Change broadcaster]
  end
  F[(data/agentbus.json)]
  UI -- REST JSON --> R
  R --> D
  D --> M
  M --> S
  M -- atomic write --> F
  M --> BUS
  BUS -- SSE --> SSE
  SIM --> D
  SIM --> M
  S -. load at startup .-> F
```

Write path for every mutation:

```mermaid
sequenceDiagram
  participant C as Client
  participant R as Router
  participant D as Domain
  participant M as Mutator
  participant F as JSON file
  C->>R: POST/PATCH/DELETE
  R->>R: parse and validate
  R->>M: run(op)
  M->>D: op(clone(state)) -> {state', events, result}
  alt domain error
    D-->>R: ValidationError / NotFound
    R-->>C: 4xx, store unchanged
  else ok
    M->>F: write temp, fsync, rename
    alt write fails
      M-->>R: StoreWriteError (memory unchanged)
      R-->>C: 500 data not saved
    else written
      M->>M: swap in-memory state
      M-->>R: result
      R-->>C: 2xx
      M-)C: SSE "changed" notification
    end
  end
```

Project layout:

```
/package.json
/README.md
/vite.config.js
/data/agentbus.json            (created at first start, git-ignored)
/server/
  index.js                     (bootstrap, port handling)
  http/router.js, routes/*.js, sse.js
  store/fileStore.js, seed.js
  domain/                      (pure)
    validate.js, transitions.js, tasks.js, handoffs.js, review.js,
    activity.js, simulator-rules.js
  simulator.js                 (timer + side effects)
/src/                          (React)
  App.jsx, api/client.js, hooks/useLiveData.js
  components/ AgentRegistry, TaskBoard, TaskCard, TaskDetail,
              ActivityTimeline, Dialogs, SimulateToggle, Banner
  styles/theme.css
/tests/
```

## Components and Interfaces

### REST API

All responses are JSON. Errors use `{ "error": { "code", "message", "field?" } }` with top-level codes `validation`, `not_found`, `conflict`, `store_write_failed`, `internal`. Conflict errors carry a specific reason via a `reason` sub-code: `review_gate_required`, `illegal_transition`, `not_in_review`, `needs_attention`. Validation errors for reviewer independence use `field: "reviewerId"` with reason `reviewer_is_assignee`.

| Method and path | Purpose | Req |
|---|---|---|
| `GET /api/agents` | List agents | 1.1 |
| `PATCH /api/agents/:id` `{status}` | Change Agent_Status | 1.3, 1.6 to 1.8 |
| `GET /api/tasks` | List tasks with latest verdict | 2, 6.9 |
| `POST /api/tasks` | Create task | 3.1, 3.2, 3.5 |
| `PATCH /api/tasks/:id` `{title?, description?, priority?}` | Edit | 3.3 |
| `DELETE /api/tasks/:id` | Delete | 3.4, 3.9 |
| `POST /api/tasks/:id/status` `{status, reviewerId?}` | Move column (legal-transition table) | 4 |
| `POST /api/tasks/:id/assignee` `{agentId \| null, note?}` | Assign, handoff, unassign | 5 |
| `POST /api/tasks/:id/verdict` `{verdict, comment?, reviewerId}` | Review gate (reviewer independence, loop cap) | 6, 7.1 to 7.3, 7.5 |
| `POST /api/tasks/:id/attention/clear` | Clear Needs_Attention, reset rejection count | 7.6 to 7.8 |
| `POST /api/tasks/:id/notes` `{text}` | Progress note | 9.7 to 9.9 |
| `GET /api/tasks/:id` | Task, handoffs, verdicts, history | 9 |
| `GET /api/activity?type=&agentId=&before=&limit=100` | Timeline page | 8 |
| `GET /api/simulator` / `PUT /api/simulator` `{enabled}` | Simulate toggle | 10 |
| `POST /api/reset` `{confirm:true}` | Reset store | 11.8 |
| `GET /api/events/stream` | SSE change signals | live updates |

SSE messages are small signals, for example `{"kind":"tasks"}`, `{"kind":"activity"}`, `{"kind":"agents"}`, `{"kind":"simulator"}`. A verdict, a status change, and `clearAttention` all emit a `tasks` signal (and an `activity` signal where an event was recorded) so the Needs_Attention badge, Clear control and column changes update live. The client refetches the relevant resource. This keeps one source of truth and avoids client-side merge bugs. A 25 second heartbeat comment keeps the connection alive.

### REST API additions (coordination enhancement)

Errors keep the envelope `{ "error": { "code", "message", "field?", "reason?", "cycle?" } }`. The `cycle` key holds the Task identifiers of a Dependency_Cycle, in path order with the first identifier repeated at the end. New reasons: `dependency_self`, `dependency_cycle`, `dependency_exists`, `task_done`, `not_recoverable`, `phase_status_mismatch`.

| Method and path | Purpose | Req |
|---|---|---|
| `POST /api/tasks/:id/dependencies` `{dependsOnTaskId}` | Add a Dependency (201 with the edge) | 14.1, 14.3 to 14.5, 15.1 to 15.3 |
| `DELETE /api/tasks/:id/dependencies/:dependsOnTaskId` | Remove a Dependency (204) | 14.2, 14.3, 15.5 |
| `GET /api/plan` | Execution_Plan: waves, readiness, reasons, Wave_Handoff, Wave_Checkpoint, HUD summary, Team grouping | 19, 20.1, 22, 21.3 |
| `GET /api/tasks/:id` | Task (with `phase`, `worktree`, `worktreeStatus`, `latestVerdict`), `prerequisites`, `dependents`, `recoveries`, `handoffs` (each with `context`), `verdicts`, `history` | 14, 16, 17, 23.7, 24.6 |
| `GET /api/tasks/:id/timeline` | Coordination_Timeline (ascending `(at, seq)`, `taskExists` flag, 404 when neither Task nor events exist) | 18.1 to 18.4 |
| `GET /api/activity?taskId=` | Existing timeline with an added `taskId` filter, ANDed with `type` and `agentId` | 18.3 |
| `POST /api/tasks/:id/recovery` `{failure, attempted, nextAction, safeNextAction}` | Record a Recovery_Record (201) | 17.1 to 17.5 |
| `POST /api/tasks/:id/phase` `{phase}` | Set Task_Phase within the permitted set for the current Task_Status | 23.4, 23.5 |
| `PUT /api/tasks/:id/worktree` `{path, branch}` | Set Worktree_Metadata | 24.1, 24.2 |
| `DELETE /api/tasks/:id/worktree` | Clear Worktree_Metadata to not configured (metadata only) | 24.3 |
| `GET /api/workspace/git` | Git_Status with repository root and branch, or `unavailable` with reason (200 in both cases) | 24.4, 24.5 |
| `GET /api/skills` | Skill_Inventory (`available`, `skills[]` with `valid` and reason) | 25.1 to 25.4 |

Every mutating route above runs through `store.run`, follows the same write-before-response rule, and then emits the `tasks` signal, plus `activity` when an event was recorded (Requirement 29.2, 29.3). Read routes (`plan`, `git`, `skills`, `timeline`) emit no signal.

### Domain module interfaces (pure)

Each function takes the current `State` and an input, and returns `{ state, events, result }` or throws a `DomainError`.

```ts
type DomainResult<T> = { state: State; events: ActivityEvent[]; result: T };

createTask(state, input, ctx): DomainResult<Task>
updateTask(state, id, patch, ctx): DomainResult<Task>
deleteTask(state, id, ctx): DomainResult<void>
changeStatus(state, id, to, opts, ctx): DomainResult<Task>   // consults legalTransitions table + Review gate
setAssignee(state, id, agentId | null, note, ctx): DomainResult<Task>
submitVerdict(state, id, input, ctx): DomainResult<Verdict>  // reviewer independence + loop cap
clearAttention(state, id, ctx): DomainResult<Task>           // clears Needs_Attention, resets counter
addProgressNote(state, id, text, author, ctx): DomainResult<ProgressNote>
setAgentStatus(state, id, status): DomainResult<Agent>
queryActivity(state, {type, agentId, before, limit}): ActivityPage
buildTaskHistory(state, taskId): HistoryEntry[]
columnsFor(tasks): Record<TaskStatus, Task[]>            // used by board and tests
canTransition(from, to): boolean                         // status-endpoint legal-transition check
```

`ctx` carries `now()` (ms epoch) and `newId()` so tests are deterministic. A monotonic `seq` counter in state orders events with identical timestamps by recording order (Req 8.3, 9.5).

`validate.js` exports `trimmedLength`, `validateTitle`, `validateDescription`, `validatePriority`, `validateStatus`, `validateHandoffNote`, `validateVerdictComment`, `validateProgressNote`. Lengths are measured after trimming where the requirements say so. Titles and notes are stored trimmed.

### Status transitions (state machine)

`domain/transitions.js` exports an explicit legal-transition table and a pure `canTransition(from, to)` helper. The table lists only the transitions the **status endpoint** may perform:

```js
// Status-endpoint legal transitions. In Review -> {Done, In Progress}
// are intentionally absent: those happen only through the Review_Gate.
const legalTransitions = {
  'Queued':      ['In Progress'],
  'In Progress': ['Blocked', 'In Review', 'Queued'],
  'Blocked':     ['In Progress', 'Queued'],
  'In Review':   ['Queued'],              // requeue only; Done / In Progress are gate-only
  'Done':        [],                      // no transition out of Done via status endpoint
};
// Requeue: any non-Done status -> Queued is allowed (covered by the rows above).
function canTransition(from, to) {
  return from !== to && (legalTransitions[from] ?? []).includes(to);
}
```

```mermaid
stateDiagram-v2
  [*] --> Queued
  Queued --> InProgress: status
  InProgress --> Blocked: status
  InProgress --> InReview: status
  Blocked --> InProgress: status
  InReview --> Done: Review_Gate approve
  InReview --> InProgress: Review_Gate reject
  InProgress --> Queued: requeue (status)
  Blocked --> Queued: requeue (status)
  InReview --> Queued: requeue (status)
```

`changeStatus` rules:
- Same status: no-op, no event (Req 4.4).
- Target is a legal status-endpoint transition (`canTransition(from, to)` true): set the status, record one `status_changed` event with previous and new status (Req 4.1, 4.3, 4.11).
- `In Review` to `Done` via the status endpoint: reject with `conflict` reason `review_gate_required`. The Frontend snaps the card back and opens the Verdict dialog (Req 4.7). This is consistent with the table, which omits that edge.
- Any other illegal transition — including `Queued → Done` and any transition whose source is `Done` — is rejected with `conflict` reason `illegal_transition`, naming the attempted source and target; state is unchanged and no event is recorded (Req 4.10, 4.12).
- Any move to `In Review` requires `reviewerId` (default Rumi in the dialog). The reviewer is stored on the task as `reviewerId` and used as the default for the verdict dialog.
- Verdict is the only way `In Review` leads to `Done` (approve) or `In Progress` (reject).

### Review gate behavior

`submitVerdict` rules, checked in order before any state change:
- **Task not In Review**: reject with `conflict` reason `not_in_review` (Req 6.6).
- **Needs_Attention set**: reject with `conflict` reason `needs_attention`; no verdict, no event (Req 7.5).
- **Reviewer independence**: if `reviewerId === task.assigneeId`, reject with `validation`, `field: "reviewerId"`, reason `reviewer_is_assignee`, for both `Approved` and `Rejected`; no verdict, no event (Req 6.10).
- **Rejected** requires a non-blank comment of 1 to 1000 chars; on success set status `In Progress`, store the verdict, and increment `consecutiveRejections`. When the incremented count reaches 3, set `needsAttention = true` (Req 6.4, 7.1, 7.3).
- **Approved** accepts an optional comment of 0 to 1000 chars; on success set status `Done`, store the verdict, and reset `consecutiveRejections` to 0, leaving `needsAttention` false (Req 6.3, 7.2).
- Either outcome records exactly one `verdict` event.

### Review loop cap

`clearAttention(state, id)` sets `needsAttention = false` and resets `consecutiveRejections` to 0, re-enabling verdicts subject to all other gate rules (Req 7.6, 7.7). A missing task id throws `not_found` (Req 7.8). Both fields persist across restart (Req 7.9). The operation emits a `tasks` SSE signal so the badge and Clear control update live.

### Simulator

`simulator.js` holds `enabled` and a `setTimeout` handle. On each tick (random integer 3000 to 8000 ms):
1. Call pure `pickSimulatedAction(state, rng)` from `simulator-rules.js`. It selects a `busy` agent with at least one In Progress task and returns `null` when none exist (Req 10.4).
2. If an action exists, re-check inside the Mutator that the task is still In Progress; otherwise skip (Req 10.10).
3. With probability 0.15 emit a `changeStatus` to `In Review` authored by the agent; otherwise `addProgressNote` with text from a fixed phrase list (1 to 280 chars). The `In Progress → In Review` move is a legal status-endpoint transition, so it passes `canTransition`.
4. Never emits verdicts or handoffs; author is always an agent (Req 10.6, 10.9).

Turning it off calls `clearTimeout`, and an `enabled` re-check inside the tick guarantees nothing fires after the toggle (Req 10.5). The state is persisted in `state.settings.simulatorEnabled` (Req 10.8). The Frontend shows a pulsing "SIMULATING" indicator while the API reports enabled (Req 10.7).

### Dependency domain (`server/domain/dependencies.js`)

```ts
addDependency(state, taskId, dependsOnTaskId, ctx): DomainResult<Dependency>
removeDependency(state, taskId, dependsOnTaskId, ctx): DomainResult<void>
findDependencyCycle(state): string[] | null      // closing path, or null
wouldCreateCycle(state, taskId, dependsOnTaskId): string[] | null
cycleError(state, cycle): DomainError            // code 'validation' or 'conflict' per caller
```

Checks in `addDependency`, in order, before any state change:
1. Missing dependent or prerequisite: `not_found` (Req 14.3).
2. `dependsOnTaskId === taskId`: `validation`, field `dependsOnTaskId`, reason `dependency_self` (Req 14.5).
3. Dependent Task_Status `Done`: `conflict`, reason `task_done` (Req 14.4).
4. Edge already stored: `conflict`, reason `dependency_exists` (Req 14.4).
5. `wouldCreateCycle`: `validation`, reason `dependency_cycle`, with `cycle` (Req 15.1).

`wouldCreateCycle` is a depth-first search from `dependsOnTaskId` over stored prerequisite edges. If it reaches `taskId`, the path `taskId -> dependsOnTaskId -> ... -> taskId` is returned. The error message joins the titles with " -> " (Req 15.2). Example: `Dependency cycle: Ship API -> Write tests -> Ship API`.

`findDependencyCycle` runs a deterministic three-colour DFS. Start nodes and neighbours are visited in `(createdAt, id)` order. The first back edge gives the cycle. Removal never calls it, so removal is always accepted (Req 15.5).

### Planning algorithm (`server/domain/plan.js`)

Inputs: `state`. Output: `buildExecutionPlan(state)`, a pure function returning the waves, per-task readiness, the Wave_Handoff and Wave_Checkpoint of each wave, and the HUD summary. It throws a `conflict` with reason `dependency_cycle` (Req 15.4) before doing anything else if `findDependencyCycle` returns a cycle.

```js
function buildExecutionPlan(state) {
  const cycle = findDependencyCycle(state);
  if (cycle) throw cycleConflict(state, cycle);                 // 409, no partial plan

  const byOrder = (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const open = state.tasks.filter(t => t.status !== 'Done').sort(byOrder);
  const openIds = new Set(open.map(t => t.id));

  // Prerequisites inside the open graph. Done prerequisites are satisfied and dropped (D3).
  const prereq = new Map(), dependents = new Map(), indeg = new Map();
  for (const t of open) { prereq.set(t.id, []); dependents.set(t.id, []); }
  for (const d of state.dependencies) {
    if (openIds.has(d.taskId) && openIds.has(d.dependsOnTaskId)) {
      prereq.get(d.taskId).push(d.dependsOnTaskId);
      dependents.get(d.dependsOnTaskId).push(d.taskId);
    }
  }
  for (const t of open) indeg.set(t.id, prereq.get(t.id).length);

  // Kahn layering: each frontier is one wave.
  const waveOf = new Map();
  let frontier = open.filter(t => indeg.get(t.id) === 0);
  for (let w = 0; frontier.length; w++) {
    const next = [];
    for (const t of frontier) {
      waveOf.set(t.id, w);
      for (const d of dependents.get(t.id)) {
        indeg.set(d, indeg.get(d) - 1);
        if (indeg.get(d) === 0) next.push(state.tasks.find(x => x.id === d));
      }
    }
    frontier = next.sort(byOrder);
  }
  // waveOf.size === open.length, because the cycle check passed.
  // Classify readiness per task (see the table below), group by wave, and build handoffs and checkpoints.
}
```

The `frontier` array is the Kahn layer. A Task enters the frontier when its last open prerequisite leaves it, so its layer is one more than the largest layer among its prerequisites. This gives the layering rule of Requirement 19.2. Two Tasks in one layer cannot have a Dependency between them, since the dependent would not have been released yet (Req 19.7). Sorting each frontier by `(createdAt, id)` gives the ordering rule of Req 19.3.

Readiness classification:

| Task_Status | Condition | readiness | reason |
|---|---|---|---|
| `Queued` | no unfinished prerequisite, Needs_Attention false | `ready` | none. Wave 0 ready Tasks form a parallel group (Req 19.6). |
| `Queued` | unfinished prerequisite exists | `waiting` | `waiting_on`, listing each unfinished prerequisite with its status |
| `Queued` | no unfinished prerequisite, Needs_Attention true | `waiting` | `needs_attention` |
| `In Progress`, `In Review` | any | `active` | the Task_Phase |
| `Blocked` | any | `blocked` | the Task_Phase |

Plan response, per wave: `{ index, tasks: [{id, title, status, phase, assigneeName, readiness, reason, prerequisites}], contextHandoff, checkpoint }`.
- `contextHandoff`: for each Task, its prerequisites, including those already `Done`, each with the `latestHandoffNote` (the most recent Handoff for that prerequisite by `(at, seq)`), or `null` (rendered as "no handoff note").
- `checkpoint`: `{ id: 'wave-<index>', status: 'blocked' | 'pending', requires: [...] }`. `blocked` when any Task in the Wave is Blocked or has Needs_Attention set. `requires` lists the three gate conditions: every Task Done through the Review_Gate, no Task needing attention, and each Wave_Handoff note read by the receiving agent.

HUD summary: `{ currentWave, counts: {ready, waiting, blocked, active, done}, ready[], waiting[{taskId, reason}], blocked[], active[{taskId, title, assigneeName, phase, startedBeforeDependencies}] }`. `currentWave` is the lowest wave index among open Tasks, or `null` when none are open. `startedBeforeDependencies` is true for an active Task that has an unfinished prerequisite (Req 22.3).

Team summary: `teamFor(state)` groups open Tasks by `assigneeId`. Each Agent gets its open Tasks with Task_Status and Task_Phase, and an empty list is rendered as "No open tasks" (Req 21.3).

### Execution phase model

Task_Phase is stored on each Task as `phase`. Status stays authoritative.

| Task_Status | Default phase (set on status change) | Permitted phases |
|---|---|---|
| Queued | Planned | Planned |
| In Progress | Executing | Executing, Verifying, Recovering |
| Blocked | Recovering | Recovering |
| In Review | Reviewing | Reviewing |
| Done | Completed | Completed |

Rules:
- `setPhase(state, taskId, phase, ctx)` (in `phase.js`): rejects a phase outside the permitted set with `conflict` reason `phase_status_mismatch` (Req 23.5). It is a no-op when the phase is unchanged. Otherwise it stores the phase and records one `phase_changed` event with `meta: {from, to}` (Req 23.4).
- `changeStatus`, `submitVerdict` and `recordRecovery` call `defaultPhaseFor(newStatus)` in the same transition. No event is recorded for this automatic change (D9).
- A Verdict on In Review sets `Completed` (Approved) or `Executing` (Rejected, moving to In Progress).
- Recording a recovery on In Progress sets `Recovering`, and the `recovery_recorded` event carries `meta: {from: previousPhase, to: 'Recovering'}`.
- The Transition_Table is not touched (Req 23.6).

### Recovery and handoff context (`server/domain/recovery.js`, `handoffs.js`)

`recordRecovery(state, taskId, input, ctx)`:
- Validates `failure` and `attempted` (1 to 500 characters after trimming), `safeNextAction` (1 to 280 characters) and `nextAction` (the five values). Validation errors name the field (Req 17.3).
- Rejects a Task that is not In Progress or Blocked with `conflict` reason `not_recoverable` (Req 17.4).
- Stores a `RecoveryRecord` with `seq` from `nextSeq`, sets the phase per the phase rules above, and records `recovery_recorded`. Status, assignee and Verdicts are not touched (Req 17.2).

`handoffContext(state, taskId)` is called inside `setAssignee` for a re-assignment or unassign, in the same transition as the Handoff:
- `unmetDependencies`: the prerequisites of the Task whose Task_Status is not `Done`, each as `{taskId, title, status}`, sorted by `(createdAt, id)`.
- `recovery`: `{id, failure, nextAction, safeNextAction}` of the most recent RecoveryRecord, or `null`.

The Handoff stores `context`. A first assignment has no Handoff and so no context. Migrated Handoffs have `context: null` (Req 16.6).

### Coordination timeline (`server/domain/activity.js`)

`coordinationTimeline(state, taskId)` returns the Activity_Events with `taskId` equal to the given id, sorted by `(at, seq)` ascending, with `taskExists` computed from `state.tasks`. It reads the existing `events` array and adds no separate log (Req 18.3). `queryActivity` gains a `taskId` filter, ANDed with `type` and `agentId`.

### Git detection and worktree metadata (`server/domain/git-status.js`, `worktree.js`)

`detectGitStatus(startDir)` uses only file checks:
1. Walk from `startDir` through each ancestor, using `fs.statSync` on `<dir>/.git`. The first match is the candidate root.
2. If `.git` is a directory, read `HEAD`. If it is a file, read its `gitdir: <path>` line and read `HEAD` in that directory.
3. `ref: refs/heads/<name>` gives `branch: <name>` and state `available`. A bare commit hash gives a detached head, with `branch: null` and state `available`.
4. No `.git` found gives `unavailable` with reason `no_git_directory`. An unreadable `HEAD` gives `unavailable` with reason `unreadable`.

No `git` executable is started (D13). `worktreeStatusFor(task, gitStatus)` returns `not_configured` when the worktree is null, `unavailable` when metadata exists and Git is unavailable, and `recorded` otherwise. The Frontend shows "Git unavailable" or "not configured" for the first two (Req 24.5, 24.6).

`setWorktree` validates `path` (1 to 260 characters, no control characters) and `branch` (1 to 120 characters from letters, digits, `.`, `_`, `/`, `-`; no `..`; no leading `-`). It records `worktree_updated`. `clearWorktree` sets `worktree` to null and records the same event.

### Skill inventory (`server/domain/skills.js`)

`scanSkills(rootDir)` lists `rootDir/.kiro/skills/*/SKILL.md` (one directory level only) and reads each file. It writes nothing (Req 25.2). Each file must begin with a frontmatter block delimited by `---` lines, containing `key: value` lines. Recognized keys:

```markdown
---
name: coordinate-task
description: Move one task through assignment, progress and review.
kind: coordinate            # coordinate | swarm | playbook
statuses: In Progress, In Review
phases: Executing, Verifying, Reviewing
activity: status_changed, progress_note, verdict
review_gate: Review_Gate verdict by a reviewer other than the assignee
---
```

Validation: a missing frontmatter block, or a `name` that differs from the folder name, sets `valid: false` with a reason (Req 25.3). A missing `.kiro/skills` directory returns `{available: false, skills: []}` (Req 25.4). Results are sorted by `name`. Each entry has `name`, `description`, `kind`, `statuses`, `phases`, `activity`, `reviewGate`, `path` (relative), `valid`, and `reason`. The Frontend shows these values read-only (Req 25.5).

### Frontend components

- `PlanView`: waves in index order. Wave 0 ready Tasks form a parallel group. Each wave shows its Tasks, waiting reasons, Wave_Handoff and Wave_Checkpoint (Req 20.2, 20.5). A cycle error is shown in place of waves (Req 20.7).
- `ExecutionHud`: header strip with current wave, counts, active list with assignee and phase, and a started-early flag (Req 22). It shows "No open work" when empty.
- `TeamView`: agents with their open Tasks, status and phase (Req 21.3).
- `SkillInventory`: read-only table with name, description, kind, mapping and validity. It has no run control (Req 25.5).
- `DependencyPanel` (in TaskDetail): prerequisites with status, add and remove controls, and cycle error text. TaskCard shows a "Waits on N" badge (Req 14.1, 15.2).
- `RecoveryForm` (in TaskDetail for In Progress and Blocked Tasks): five nextAction options, text fields, field errors next to inputs, prior records newest first (Req 17.6).
- `PhaseControl` (in TaskDetail): current phase label and the permitted options for the current status (Req 23.7).
- `WorktreePanel` (in TaskDetail): path and branch form, clear button, and the "Git unavailable" or "not configured" states (Req 24.5, 24.6).
- `TaskTimeline` (in TaskDetail): Coordination_Timeline, ascending (Req 18.1).
- `TaskCard`: "Recovering" label when Task_Phase is `Recovering` (Req 17.7).
- `App` (layout redesign 2026-12-04, see `docs/superpowers/specs/2026-12-04-layout-design.md`): header (Simulate, New task, Reset), the ExecutionHud strip, an agent strip, a workspace with the Views group Board / Plan / Team / Skills, and an inspector with the tabs Task and Activity (`role="tablist"`, arrow keys, roving tabindex). Plan, Team and Skills replace the board in the workspace (Req 21.4). Opening a task selects the Task tab; closing it returns to Activity, which stays mounted while hidden.



- `App`: grid areas `agents inspector` / `workspace inspector` with columns `minmax(0, 1fr) 360px` at 1280 px and above (420 px from 1600 px), stacked below 1280 px (Req 12.2). The inspector is sticky and scrolls on its own. Holds `useLiveData`.
- `useLiveData`: initial fetch, SSE subscription, refetch on signal, 5 second retry loop and `connectionLost` flag (Req 12.6). Previously loaded data is kept.
- `AgentRegistry`: list, status badge (color plus text label), status select, empty state.
- `TaskBoard`: five fixed columns, each a `useDroppable`; `TaskCard` uses `useDraggable`. Optimistic move with rollback within 500 ms on failure (Req 4.8). Load-error state keeps headers.
- `TaskCard`: title, truncated description (CSS line clamp with "…" indicator), assignee or "Unassigned", priority label, created time, last verdict, a "Move to" menu button (Tab, Enter, Space), Approve/Reject buttons only when In Review, and a Needs_Attention badge plus a Clear control shown only while `needsAttention` is true (Req 7.4, 7.6). The Move menu lists all five statuses; selecting an illegal target surfaces the conflict error and rolls the card back (Req 4.13).
- `TaskDetail`: fields with empty-value indicators, handoffs, verdicts newest first, history oldest first, note form that retains text on failure (Req 9.10). Shows the Needs_Attention indicator and a Clear control when `needsAttention` is true (Req 7.4, 7.6).
- `Dialogs`: TaskForm, ConfirmDelete, ReviewerPrompt, HandoffDialog, VerdictDialog. VerdictDialog surfaces the `reviewer_is_assignee` validation error on the reviewer field and the `needs_attention` conflict at the form top. Field-level errors rendered next to inputs via `error.field`; unmapped errors at form top (Req 12.7, 12.8).
- `ActivityTimeline`: type and agent filters, "Load more" (pages of 100), error with retry, unavailable-task message.
- Theme: CSS variables, background luminance below 0.10, text contrast at least 4.5:1, 2 px focus ring with at least 3:1 contrast, priority = label + distinct color.

### Local-only guard, Real AI and demo (review follow-up, Req 30 to 32)

- `server/http/guard.js` (`localOnly` middleware, first in the app): rejects non-loopback `Host`, non-loopback or opaque `Origin`, and `Sec-Fetch-Site: cross-site` with 403 `forbidden`. `server/index.js` binds `127.0.0.1`; the Vite proxy targets `127.0.0.1` because `localhost` may resolve to `::1`.
- `server/ai-executor.js`: a `Map<taskId, AbortController>` holds runs in flight (one per task, `maxRuns` in total). `runProcess` decodes UTF-8 streams, caps stdout and stderr, and on timeout, abort or shutdown calls `killTree` (`taskkill /T /F` on Windows, process-group kill elsewhere). On Windows the call is `wsl.exe -e sh -lc <fixed script> agentbus-ai <seconds> <bin> run ... <prompt>`; the script passes every value through `"$@"` and wraps the CLI in `timeout`. The route aborts the run when the response closes before it finished. After the model answers, inside `store.run`: progress note, `setPhase(Verifying)`, then `changeStatus(In Review)` with `chooseReviewer`.
- `createSimulator({ isTaskBusy })`: `pickSimulatedAction` skips tasks for which `isTaskBusy(id)` is true; `index.js` passes `aiExecutor.isRunning`.
- `server/http/sse.js`: signals queued in one event-loop turn are merged and flushed once (`setImmediate`), so the Store's notify and the route's broadcast for the same change cost one refetch.
- `server/store/demo.js` (`buildDemoState`) and `POST /api/demo` (Req 32).
- Frontend: `useAiRuns` keeps run state in `App` (survives card remounts); `useLiveData` keeps a request number per resource and drops late responses; `ActivityTimeline` merges new events over pages loaded with "Load more"; `ErrorBoundary` wraps `App`; `HandoffTarget` uses the shared `Modal`.
- Layout: superseded by the layout redesign (`App` entries above).

### Startup and process management

- Root `npm run dev` runs `concurrently --kill-others-on-fail --names API,Frontend "npm:dev:api" "npm:dev:web"`.
- `dev:api` starts `node server/index.js` on `127.0.0.1:4000` (override via `AGENTBUS_API_PORT`, then `PORT`; the Vite proxy reads the same variables). `dev:web` starts Vite on 5173 with `strictPort` and a proxy of `/api` to the API.
- API handles `EADDRINUSE` by printing `API port 4000 is already in use` and exiting with code 1 before touching the Store. The Store is opened only after the port is bound, so a port conflict can never modify the file (Req 13.6).
- Vite prints its URL; the API also prints `Frontend: http://localhost:<AGENTBUS_FRONTEND_PORT or 5173>`.

## Data Models

State persisted as one JSON document:

```ts
type State = {
  version: 1;
  seq: number;                       // monotonic recording counter
  settings: { simulatorEnabled: boolean };
  agents: Agent[];
  tasks: Task[];
  handoffs: Handoff[];
  verdicts: Verdict[];
  notes: ProgressNote[];
  events: ActivityEvent[];           // append-only, survive task deletion
};

type AgentStatus = 'online' | 'busy' | 'offline';
type TaskStatus  = 'Queued' | 'In Progress' | 'Blocked' | 'In Review' | 'Done';
type Priority    = 'Low' | 'Medium' | 'High' | 'Critical';

type Agent = { id: string; name: string; role: string; tags: string[]; status: AgentStatus };

type Task = {
  id: string; title: string; description: string;
  assigneeId: string | null; priority: Priority; status: TaskStatus;
  reviewerId: string | null; createdAt: number;   // epoch ms
  consecutiveRejections: number;                   // >= 0, reset on Approved / Clear_Attention
  needsAttention: boolean;                          // set true when count reaches 3
};

type Handoff = {
  id: string; taskId: string; fromAgentId: string | null; toAgentId: string | null;
  note: string; at: number; seq: number;
};

type Verdict = {
  id: string; taskId: string; verdict: 'Approved' | 'Rejected';
  comment: string; reviewerId: string; at: number; seq: number;
};

type ProgressNote = {
  id: string; taskId: string; text: string;
  authorAgentId: string | null;     // null means the user
  at: number; seq: number;
};

type ActivityEvent = {
  id: string; seq: number; at: number;  // ms precision
  type: 'task_created' | 'task_updated' | 'task_deleted' | 'assigned' |
        'handoff' | 'status_changed' | 'verdict' | 'progress_note';
  taskId: string | null; taskTitle: string;   // title snapshot, survives deletion
  agentId: string | null; summary: string;    // summary <= 200 chars
  meta?: { from?: TaskStatus; to?: TaskStatus };
};
```

Design notes:
- `taskTitle` is snapshotted on each event so the timeline shows a title after deletion; `taskExists` is computed at read time to drive Req 8.8 and 8.9.
- New tasks start with `consecutiveRejections: 0` and `needsAttention: false`. Both fields are plain scalars on the task, so they round-trip through the store automatically (Req 7.9, 11.10).
- Task history is derived at read time by merging `events` of types assigned, handoff, status_changed, verdict and progress_note for the task, sorted by `(at, seq)` ascending. Notes and handoffs and verdicts hold the detailed payload.
- Activity ordering is `(at desc, seq desc)`. Pagination uses a cursor `before = seq`.
- Seed: Rumi (coordinator, final reviewer, online), Hermes (verifier, online), Antigravity (builder, researcher, busy), Lin (scout, offline).
- Startup rules: file missing then create and seed with zero tasks (Req 11.6); file present and valid then load it as is and seed the Demo_Agents only when `agents.length === 0` (Req 1.2, 1.5); unreadable or invalid JSON then print `Store could not be loaded`, exit non-zero, never write (Req 11.7).
- Event summary is truncated to 200 characters on creation.

### Schema version 2 (coordination enhancement)

Changes from version 1. Existing fields, names and meanings are unchanged. Only additions and type unions change.

```ts
type State = {                       // version: 2
  version: 2;
  seq: number;
  settings: { simulatorEnabled: boolean };
  agents: Agent[];
  tasks: Task[];                     // gains phase, worktree
  handoffs: Handoff[];               // gains context
  verdicts: Verdict[];
  notes: ProgressNote[];
  events: ActivityEvent[];           // type union gains Coordination_Event_Types
  dependencies: Dependency[];        // new
  recoveries: RecoveryRecord[];      // new
};

type TaskPhase = 'Planned' | 'Executing' | 'Verifying' | 'Recovering' | 'Reviewing' | 'Completed';
type Worktree = { path: string; branch: string; updatedAt: number } | null;

// Task gains:  phase: TaskPhase;  worktree: Worktree;

type Dependency = {                  // unique on (taskId, dependsOnTaskId)
  id: string; taskId: string; dependsOnTaskId: string; at: number; seq: number;
};

type NextAction = 'retry' | 'reassign' | 'requeue' | 'await_dependency' | 'escalate';
type RecoveryRecord = {
  id: string; taskId: string;
  failure: string; attempted: string;     // 1..500 chars after trimming
  nextAction: NextAction;
  safeNextAction: string;                 // 1..280 chars after trimming
  at: number; seq: number;
};

type HandoffContext = {
  unmetDependencies: { taskId: string; title: string; status: TaskStatus }[];
  recovery: { id: string; failure: string; nextAction: NextAction; safeNextAction: string } | null;
} | null;                                 // null for migrated Handoffs

// Handoff gains:  context: HandoffContext;

type ActivityEvent = /* unchanged fields */ & {
  type: /* existing types */ | 'dependency_added' | 'dependency_removed'
      | 'phase_changed' | 'recovery_recorded' | 'worktree_updated';
  meta?: Record<string, string | null>;   // from/to for status and phase, dependsOnTaskId, branch
};
```

Design notes:
- Dependency records are edges, so `taskId` is the dependent and `dependsOnTaskId` is the prerequisite (D1).
- `Task.phase` and `Task.worktree` are plain fields. They round-trip through the Store like `consecutiveRejections`.
- The Store validator for version 2 checks: `dependencies` and `recoveries` are arrays; each Task has a `phase` in the six-value set and a `worktree` that is null or has string `path` and `branch`; each Handoff has `context` that is null or an object.

### Migration v1 to v2 (`server/store/migrate.js`)

`migrateStore(doc)` is pure. It has no clock, no randomness and no I/O.

| Input `version` | Result |
|---|---|
| `2` | Returns `{doc, migrated: false}` with the same object. Nothing changes (Req 28.4). |
| `1` | Returns `{doc: migrated, migrated: true}` (below). |
| anything else | Throws `StoreLoadError` (Req 28.7). |

For version 1, the function builds the new document with a fixed key order: `version: 2, seq, settings, agents, tasks, handoffs, verdicts, notes, events, dependencies, recoveries`.
- Each Task: copy of every existing key, plus `phase = defaultPhaseFor(task.status)` and `worktree = null`. An unknown `status` throws `StoreLoadError`.
- Each Handoff: copy of every existing key, plus `context = null`.
- `dependencies = []`, `recoveries = []`.
- Every other array keeps its existing order and content.

Determinism (Req 28.3): the same input gives the same JSON string, because the key order is fixed and nothing reads the clock.

`fileStore.load()` order:
1. Read and parse the file. A read or parse error is a `StoreLoadError` (unchanged behavior).
2. Call `migrateStore`. If `migrated` is true, choose the backup name: the first of `agentbus.json.v1.bak`, `agentbus.json.v1.bak.2`, and so on that does not exist. Write the original bytes there with an exclusive create. If that fails, throw `StoreLoadError` and do not write the migrated file (Req 28.6).
3. Write the migrated document atomically (temp file, fsync, rename). If that fails, throw `StoreLoadError` (Req 28.6).
4. Validate the version 2 structure. If it fails, throw `StoreLoadError`.
5. Seed the Demo_Agents only if `agents.length === 0` (unchanged).

Backups are never deleted (guardrail, Req 29.5). The migration runs once, because a version 2 file is never rewritten at load (Req 28.4).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These properties target the pure domain functions, the store, and pure view selectors. UI layout, timing and visual criteria are covered by example tests (see Testing Strategy).

### Property 1: Rejected operations change nothing

For any state and any domain operation given invalid input (agent status outside the allowed set, title empty after trimming or over 120 chars, description over 2000 chars, undefined priority, unknown task or agent id, handoff note empty/whitespace-only or over 280 chars after trimming, re-assignment to the current assignee, `In Review` to `Done` through the status operation, reject verdict with a blank comment, verdict comment over 1000 chars, verdict on a task not In Review, progress note empty or over 1000 chars after trimming), the operation throws a `DomainError` identifying the cause and the input state is deep-equal to the state afterwards, with no events recorded.

**Validates: Requirements 1.6, 1.8, 3.5, 3.8, 4.7, 5.4, 5.5, 5.6, 5.8, 6.5, 6.6, 6.7, 9.9**

### Property 2: Agent status change

For any state, any existing agent and any status in `online`, `busy`, `offline`, setting the status results in a state where that agent has exactly that status and all other agents are unchanged.

**Validates: Requirements 1.3**

### Property 3: Task creation

For any valid task input (title 1 to 120 chars after trimming, description 0 to 2000 chars, defined priority, optional existing assignee), creating a task adds exactly one task with status `Queued`, the trimmed title, a created time, and records exactly one `task_created` event referencing it.

**Validates: Requirements 3.1**

### Property 4: Task edit

For any state, existing task and valid patch, updating applies exactly the patched fields, leaves the other fields unchanged, and records exactly one `task_updated` event.

**Validates: Requirements 3.3**

### Property 5: Task deletion retains history

For any state and existing task, deleting it removes the task, records exactly one `task_deleted` event, and keeps every previously recorded event of that task.

**Validates: Requirements 3.4, 3.9**

### Property 6: Board partition

For any list of tasks, grouping into columns yields exactly the five columns in the order Queued, In Progress, Blocked, In Review, Done; each task appears in exactly one column, the one matching its status; and each column count equals its number of cards, with counts summing to the number of tasks.

**Validates: Requirements 2.1, 2.3, 2.4, 2.7**

### Property 7: Task card content

For any task and agent list, the card view model contains the title, description, priority, created time, and the assignee name or "Unassigned" when there is none.

**Validates: Requirements 2.2, 2.5**

### Property 8: Status change events

For any task and target status that differs from the current status (excluding the `In Review` to `Done` shortcut), changing status sets the new status and records exactly one `status_changed` event with the previous and new status. For any task, changing to its current status leaves the state and events unchanged.

**Validates: Requirements 4.1, 4.4**

### Property 9: First assignment

For any unassigned task and existing agent, assigning sets the assignee and records exactly one `assigned` event with a timestamp.

**Validates: Requirements 5.1**

### Property 10: Handoff atomicity

For any assigned task and either a different existing agent or removal of the assignee, together with a note of 1 to 280 chars after trimming, the operation sets the new assignee (or none), stores one handoff with previous assignee, new assignee (or none), trimmed note and timestamp, and records exactly one `handoff` event, in a single state transition.

**Validates: Requirements 5.2, 5.3, 5.7**

### Property 11: Verdict outcomes

For any task In Review, an `Approved` verdict with any comment of 0 to 1000 chars moves the task to `Done`; a `Rejected` verdict with a non-blank comment of at most 1000 chars moves it to `In Progress`. In both cases one verdict with the comment, reviewer and timestamp is stored and exactly one `verdict` event is recorded.

**Validates: Requirements 6.3, 6.4**

### Property 12: Review controls visibility

For any task, the Approve and Reject controls are visible if and only if its status is `In Review`.

**Validates: Requirements 6.1, 6.2**

### Property 13: Verdict ordering and latest verdict

For any set of verdicts of a task, the detail list is ordered newest first by `(at, seq)`, and the card's latest verdict is the first of that list, or none when the set is empty.

**Validates: Requirements 6.8, 6.9**

### Property 14: One well-formed event per occurrence

For any successful create, assign, handoff, status change, verdict or progress note operation, exactly one event is recorded, with the matching type, a summary of at most 200 chars, the related task id, the related agent id where an agent is involved, and a millisecond timestamp.

**Validates: Requirements 8.1**

### Property 15: Timeline ordering

For any set of events, the timeline query returns them ordered by timestamp descending, and events with equal timestamps by recording order descending.

**Validates: Requirements 8.3**

### Property 16: Timeline filtering

For any set of events and any combination of optional type and agent filters, the returned events are exactly those matching all provided filters.

**Validates: Requirements 8.6**

### Property 17: Timeline pagination

For any set of events, requesting pages of up to 100 using the cursor of the previous page yields pages of at most 100 entries whose concatenation equals the full ordered list with no duplicates and no omissions.

**Validates: Requirements 8.10**

### Property 18: Task history ordering

For any task with any mix of assignments, handoffs, status changes, verdicts and progress notes, the history contains exactly those entries of that task, ordered by creation time ascending with identical times ordered by recording order; handoffs are likewise listed ascending.

**Validates: Requirements 5.9, 9.4, 9.5**

### Property 19: Progress note recording

For any existing task and note of 1 to 1000 chars after trimming, adding it stores the trimmed note with its author and records exactly one `progress_note` event.

**Validates: Requirements 9.7**

### Property 20: Author display

For any history entry, the displayed author is the agent's name when an agent created it and "User" when the author is none.

**Validates: Requirements 9.11**

### Property 21: Simulator action selection

For any state and random source, the simulator selection returns either nothing, when no busy agent has an In Progress task, or an action by a busy agent on an In Progress task assigned to that agent; generated note text is 1 to 280 chars, and the author is always an agent.

**Validates: Requirements 10.2, 10.4, 10.6**

### Property 22: Simulator safety

For any state and any simulated action, applying the action yields only `progress_note` or `status_changed` events (never `verdict` or `handoff`), status changes go only from `In Progress` to `In Review`, and when the targeted task is no longer In Progress at application time the state is unchanged.

**Validates: Requirements 10.9, 10.10**

### Property 23: Persistence round trip

For any valid state (agents, tasks including their `consecutiveRejections` and `needsAttention` fields, handoffs, verdicts, notes, events and simulator setting), saving then loading yields a deep-equal state, with no records lost, altered or duplicated, and no seeding when agents exist.

**Validates: Requirements 1.5, 7.9, 10.8, 11.3, 11.10**

### Property 24: Failed write is atomic

For any state and any successful domain operation whose file write fails, the API reports a not-saved error, the file content is unchanged, and the in-memory state equals the previously persisted state.

**Validates: Requirements 8.2, 11.5**

### Property 25: Unreadable store is untouched

For any file content that is not a valid store document, startup reports a load error, does not seed, and leaves the file bytes unchanged.

**Validates: Requirements 11.7**

### Property 26: Legal transition acceptance

For any task and any status-endpoint transition that is legal per the transition table (Queued→In Progress, In Progress→Blocked, In Progress→In Review, Blocked→In Progress, and any non-Done status→Queued), `changeStatus` sets the task to the target status and records exactly one `status_changed` event carrying the previous and new status.

**Validates: Requirements 4.1, 4.3, 4.11**

### Property 27: Illegal transition rejection

For any task and any status-endpoint transition that is not legal per the transition table — including `Queued → Done`, any transition whose source is `Done`, and `In Review → Done` / `In Review → In Progress` submitted to the status endpoint — `changeStatus` throws a `conflict` `DomainError` naming the attempted source and target, the input state is deep-equal to the state afterwards, and no event is recorded.

**Validates: Requirements 4.7, 4.10, 4.12**

### Property 28: Review loop counter

For any task In Review whose `needsAttention` is false and whose proposed reviewer differs from the assignee, a `Rejected` verdict with a valid comment increments `consecutiveRejections` by exactly one, and an `Approved` verdict resets `consecutiveRejections` to zero; `needsAttention` becomes true exactly when the incremented count reaches 3 and otherwise stays false.

**Validates: Requirements 7.1, 7.2, 7.3**

### Property 29: Needs-attention blocks verdicts

For any task whose `needsAttention` is true, `submitVerdict` throws a `conflict` `DomainError` leaving the state deep-equal unchanged with no verdict and no event; and `clearAttention` on that task sets `needsAttention` to false, resets `consecutiveRejections` to zero, and leaves the task able to accept a subsequent valid verdict.

**Validates: Requirements 7.5, 7.6, 7.7**

### Property 30: Reviewer independence

For any task whose current assignee equals the proposed reviewer, `submitVerdict` throws a `validation` `DomainError` (field `reviewerId`) for both `Approved` and `Rejected` inputs, the input state is deep-equal to the state afterwards, and no verdict and no event are recorded.

**Validates: Requirements 6.10**

### Property 31: Cycle rejection matches reachability

For any Store state whose stored Dependencies contain no Dependency_Cycle, and any proposed Dependency from taskId to dependsOnTaskId where the two ids differ, `addDependency` throws a `validation` `DomainError` with reason `dependency_cycle` if and only if the dependent Task is reachable from the prerequisite through stored Dependencies. When it throws, the state is deep-equal to the input and no event is recorded. When it succeeds, the new edge is the only change.

**Validates: Requirements 14.1, 15.1, 15.3**

### Property 32: Wave layering

For any Store state whose stored Dependencies contain no Dependency_Cycle, `buildExecutionPlan` places every unfinished Task in exactly one Wave. For every unfinished Task, its Wave index is zero when none of its unfinished prerequisites exists, and otherwise one more than the largest Wave index among those prerequisites. No Wave contains two Tasks with a Dependency between them.

**Validates: Requirements 19.2, 19.7**

### Property 33: Deterministic plan ordering

For any Store state without a Dependency_Cycle, computing `buildExecutionPlan` twice gives identical output, and within every Wave the Tasks are ordered by ascending `createdAt`, then by ascending id.

**Validates: Requirements 19.1, 19.3**

### Property 34: Readiness rule

For any Store state without a Dependency_Cycle, a Task is classified `ready` if and only if its Task_Status is `Queued`, its Needs_Attention flag is false, and every prerequisite Dependency names a Task with Task_Status `Done`.

**Validates: Requirements 19.4, 19.5**

### Property 35: Migration preserves records and is deterministic

For any valid Schema_Version 1 document, `migrateStore` returns a Schema_Version 2 document in which every original Agent, Task, Handoff, Verdict, Progress_Note and ActivityEvent is present with its original identifier, timestamps, sequence number and fields, the added fields hold their defaults, and migrating the same input twice gives byte-identical JSON. For any Schema_Version 2 document, `migrateStore` returns it unchanged.

**Validates: Requirements 28.2, 28.3, 28.4, 28.8**

### Property 36: Phase compatibility invariant

For any Store state and any sequence of status changes, verdicts, recovery records, phase requests and task deletions, after each operation that succeeds every Task has a Task_Phase permitted for its Task_Status, and after each operation that is rejected the state is deep-equal to the state before it.

**Validates: Requirements 23.2, 23.3, 23.5**

## Error Handling

| Condition | Layer | Behavior |
|---|---|---|
| Validation failure | Domain, Router | `400` with `{code:'validation', field, message}`; state unchanged; no event |
| Reviewer equals assignee | Domain | `400` `validation`, `field:'reviewerId'`, reason `reviewer_is_assignee`; state unchanged; no verdict, no event (Req 6.10) |
| Unknown task/agent | Domain, Router | `404` `not_found` (includes Clear_Attention on a missing task, Req 7.8) |
| Review gate shortcut, verdict on non-review task | Domain | `409` `conflict` (`review_gate_required`, `not_in_review`); the Frontend snaps the card back and opens the Verdict dialog for the former |
| Illegal status-endpoint transition | Domain | `409` `conflict` reason `illegal_transition` naming source and target (includes `Queued → Done` and any source `Done`); state unchanged, no event (Req 4.10, 4.12); the Frontend rolls the card back within 500 ms (Req 4.13) |
| Verdict while Needs_Attention set | Domain | `409` `conflict` reason `needs_attention`; state unchanged, no verdict, no event (Req 7.5) |
| Store write fails | Mutator | `500` `store_write_failed` ("data was not saved"); temp file removed; in-memory state not swapped |
| Event cannot be recorded | Mutator | Entity change and event are one state transition; the whole transition is discarded (no partial event) |
| Store unreadable/corrupt at startup | Bootstrap | Print `Store could not be loaded: <reason>`, exit 1, no writes |
| Port in use | Bootstrap | Print `API port N is already in use`, exit 1 within 10 s before the Store opens; Vite uses `strictPort` |
| Other startup failure | `concurrently` | Process names `API` and `Frontend` in output; `--kill-others-on-fail` returns non-zero |
| API unreachable (client) | `useLiveData` | Banner within 5 s, retry every 5 s, keep data, remove banner within 5 s of success |
| Move fails (client) | `TaskBoard` | Roll card back within 500 ms and show an error toast |
| Field validation (client) | Forms | Message beside the input from `error.field`; unmapped errors at form top; entered values kept |
| Progress note request fails | `TaskDetail` | Error message; textarea content retained |
| Timeline load fails | `ActivityTimeline` | Error message, retain loaded entries, Retry button |
| Simulator tick error | `simulator.js` | Log, skip tick, schedule the next; never crash the API |
| Malformed JSON body | Router | `400` `validation` |
| Dependency to self | Domain | `400` `validation`, field `dependsOnTaskId`, reason `dependency_self`; no change |
| Dependency cycle on add | Domain | `400` `validation`, reason `dependency_cycle`, `cycle` ids; message names the titles; no change |
| Duplicate Dependency or dependent is Done | Domain | `409` `conflict`, reason `dependency_exists` or `task_done`; no change |
| Missing Dependency or Task on add or remove | Domain, Router | `404` `not_found`; no change |
| Cycle stored, plan requested | Domain | `409` `conflict`, reason `dependency_cycle`, `cycle`; no partial plan; Plan_View and HUD show the cycle |
| Recovery on Queued, In Review or Done | Domain | `409` `conflict`, reason `not_recoverable`; no change |
| Recovery text invalid or nextAction unknown | Domain | `400` `validation` naming the field; no change |
| Phase outside permitted set | Domain | `409` `conflict`, reason `phase_status_mismatch`; no change |
| Invalid worktree path or branch | Domain | `400` `validation` naming the field; no change |
| Git not found or HEAD unreadable | Git detection | Not an error: `GET /api/workspace/git` returns `unavailable` with a reason (200); Worktree shows "Git unavailable" |
| Git command would mutate repository | Design rule | Not allowed: detection uses file reads only (D13) |
| Skill file malformed or name mismatch | Skill scan | Listed with `valid: false` and reason; other Skills still returned (200) |
| `.kiro/skills` missing | Skill scan | `available: false`, empty list (200) |
| Migration backup or migrated write fails | Store load | `StoreLoadError`; original file untouched; server does not start |
| Store Schema_Version unknown | Store load | `StoreLoadError`; file untouched |
| Plan request fails (client) | PlanView, ExecutionHud | Error text in that panel; Board, Registry and Timeline stay usable |

Write serialization: the Mutator queues operations, so two concurrent requests cannot interleave a clone-modify-swap sequence.

## Testing Strategy

Property-based testing applies to the domain, store and view-selector layers, which are pure or nearly pure and have large input spaces. The legal-transition table (`canTransition`), the review loop cap and reviewer independence are all pure domain logic and are covered by Properties 26 through 30. It is not used for UI layout and styling, SSE timing, CSS truncation, focus rings, README content or process startup; those use example, snapshot and smoke tests.

Library: `fast-check` with `vitest`. Rules:
- Every correctness property is implemented by a single property-based test.
- Each runs at least 100 iterations (`numRuns: 100` or higher).
- Each test carries a tag comment in the format `Feature: agentbus-mission-control, Property {number}: {property_text}`.
- Generators: a `stateArb` producing consistent states (agents, tasks with valid assignees, events with increasing `seq`, optional equal timestamps), plus arbitraries for valid and invalid strings (whitespace-only, boundary lengths 0/1/120/121 and so on, Unicode).
- Domain tests inject `ctx.now` and `ctx.newId`. Store tests use a temp directory and an injectable `writeFile` to fail on demand.

Unit and example tests (kept few):
- Seeding of the four Demo_Agents and missing-file startup (1.2, 11.6); reset and cancel (11.8, 11.9).
- Simulator with fake timers: 15% threshold with injected rng, stop within 1 s, default off (10.1, 10.3, 10.5).
- Write-before-acknowledge ordering with a mocked file layer (11.2).
- API integration with `supertest` for status codes and error shapes across the routes, including the `attention/clear` endpoint and the `illegal_transition`, `needs_attention` and `reviewer_is_assignee` error shapes.
- React Testing Library: agent list and empty state, five columns, load-error headers, delete confirm and cancel, reviewer prompt and cancel, keyboard move menu, move-failure rollback (including illegal-transition conflict rollback, 4.13), Needs_Attention badge and Clear control on card and detail (7.4, 7.6), timeline empty/unavailable/retry states, detail empty states, note retained on failure, connection banner, validation error placement, simulate indicator.
- Theme checks: compute luminance and contrast of CSS token pairs (12.1, 12.3), and unique priority colors and labels (12.5).
- Smoke: `package.json` `dependencies` allow list (13.3), port-in-use and component-failure exit codes (13.6, 13.7).

Not automated: timing targets that depend on browser and SSE latency (2.6, 8.5, 9.8), 1280 px layout, and focus-ring appearance. These are verified manually with the README demo script.

### Enhancement testing additions

All new test sub-tasks are required. None is marked optional.

Deterministic unit tests (required, Requirements 14, 15, 16, 17, 18, 19, 22, 23, 24, 25):
- Dependency validation: self, missing dependent or prerequisite, Done dependent, duplicate, removal of a missing edge.
- Cycle detection: direct two-task cycle, indirect three-task cycle, diamond with no cycle (no false positive), message text containing titles, removal accepted while a cycle is stored.
- Readiness and waves: chain, diamond, independent Tasks, Done prerequisites removed from the graph, Needs_Attention waiting reason, active prerequisite reason, ties ordered by `createdAt` then id, empty plan, HUD counts and the started-early flag, cycle conflict with no partial plan.
- Phase: default mapping per status, `phase_status_mismatch`, no-op on unchanged phase, `phase_changed` meta.
- Recovery: validation per field, `not_recoverable`, status and assignee unchanged, phase set to Recovering on In Progress.
- Handoff context: unmet prerequisites only, recovery included when present, `context: null` for migrated Handoffs.
- Worktree: valid and invalid path and branch values, clear keeps Git untouched.
- Git detection with temporary directories: `.git` directory with `ref:` HEAD (available, branch name), detached HEAD, `.git` file with `gitdir:` pointer, no `.git` (unavailable, `no_git_directory`), and a check that no child process is started.
- Skill scan with temporary directories: valid skill, missing frontmatter, name mismatch, missing `.kiro/skills`, and a check that file contents and modification times are unchanged.
- Migration fixtures: a Schema_Version 1 document with tasks in every status migrates to the expected phases, backup written before migrated write (checked with an injected writer that records call order), backup failure leaves the file untouched, unknown version rejected.

Property tests (required, `fast-check`, at least 100 runs each, tagged `Feature: agentbus-mission-control, Property {n}`): Properties 31 to 36. Each property has one test file, so waves can run in parallel.

API tests (required, `supertest`): dependency add and remove with every error shape (400 with `cycle`, 404, 409), plan retrieval, 409 for a stored cycle, recovery recording and `not_recoverable`, phase `phase_status_mismatch`, worktree validation and clear, `GET /api/workspace/git` in a temporary directory, `GET /api/skills` with fixtures, the timeline with and without a deleted Task, the `taskId` activity filter, and `tasks` and `activity` SSE signals after each mutation. Rejected requests record no event.

Component tests (required, React Testing Library): dependency panel rendering and add and remove, cycle error at form top, Plan_View parallel group and waiting reasons, checkpoint and handoff display, ExecutionHud counts and started-early flag, "No open work", Team entry opens Team_View, recovery form options and field errors, recovery form hidden for Queued, In Review and Done, worktree "Git unavailable" and "not configured" states, phase options per status, and Skill_Inventory having no execute control.

Final verification (required gate, Requirement 29.1): `npm test`, `npm run build`, a real HTTP smoke test against running processes covering dependency creation, plan generation, handoff, recovery, review and SSE invalidation, and a browser-flow check of the main screen. Results and any limitation are reported.
