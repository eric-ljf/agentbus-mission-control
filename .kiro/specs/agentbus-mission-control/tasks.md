# Implementation Plan: AgentBus Mission Control

## Overview

Implementation language is JavaScript (ES modules), matching the design: a Node + Express API with pure domain functions, a single-file JSON Store with atomic writes, SSE for live updates, and a React + Vite Frontend. The plan builds bottom-up: scaffolding, pure domain logic, Store, API and Simulator, then the Frontend, and finally the README. Each step is wired into the previous ones. Property tests use `fast-check` with `vitest` (at least 100 runs each, tagged `Feature: agentbus-mission-control, Property N: ...`).

## Tasks

- [x] 1. Set up project structure and tooling
  - [x] 1.1 Create project scaffolding
    - Create `package.json` with exact-pinned versions; `dependencies`: `express`, `react`, `react-dom`, `@dnd-kit/core`; dev: `vite`, `@vitejs/plugin-react`, `concurrently`, `vitest`, `fast-check`, `@testing-library/react`, `jsdom`, `supertest`
    - Add scripts: `dev` (`concurrently --kill-others-on-fail --names API,Frontend "npm:dev:api" "npm:dev:web"`), `dev:api`, `dev:web`, `test` (`vitest --run`)
    - Create `vite.config.js` with React plugin, port 5173, `strictPort: true`, and `/api` proxy to port 4000
    - Create `.gitignore` (including `data/`), folder skeleton from the design layout, `index.html`, and vitest config (node env for server tests, jsdom for `src` tests)
    - _Requirements: 13.1, 13.2, 13.3_

- [x] 2. Implement pure domain layer
  - [x] 2.1 Implement validation helpers and shared domain primitives
    - Create `server/domain/validate.js`: `trimmedLength`, `validateTitle`, `validateDescription`, `validatePriority`, `validateStatus`, `validateHandoffNote`, `validateVerdictComment`, `validateProgressNote`
    - Create `server/domain/errors.js` (`DomainError` with `code`, `field`, `reason`, `message`) and `server/domain/common.js` (state clone, `ctx` with `now`/`newId`, event builder with 200-char summary truncation and `seq` increment)
    - _Requirements: 3.5, 5.4, 5.5, 6.5, 6.7, 9.9_

  - [x] 2.2 Implement status transitions table in `server/domain/transitions.js`
    - Define the `legalTransitions` table for the status endpoint (Queued→In Progress; In Progress→Blocked/In Review; Blocked→In Progress; In Review→Queued requeue; any non-Done status→Queued) and a pure `canTransition(from, to)` helper that returns true only for a legal, differing target; `In Review → Done` and `In Review → In Progress` are intentionally absent (gate-only), and `Done` is a terminal source with no legal targets
    - _Requirements: 4.1, 4.3, 4.10, 4.11, 4.12_

  - [x] 2.3 Implement task and agent operations in `server/domain/tasks.js`
    - `createTask` (new tasks start with `consecutiveRejections: 0` and `needsAttention: false`), `updateTask`, `deleteTask` (retain prior events, snapshot `taskTitle`), `setAgentStatus`
    - `changeStatus` consults `canTransition` from `transitions.js`: a legal status-endpoint move sets the status and records exactly one `status_changed` event (with `meta.from`/`meta.to`); same status is a no-op with no event; `In Review → Done` via the status endpoint is rejected with `conflict` reason `review_gate_required`; any other illegal move (including `Queued → Done` and any source `Done`) throws a `conflict` `DomainError` reason `illegal_transition` naming the attempted source and target, leaving state unchanged and recording no event; requeue (any non-Done → Queued) succeeds; moving to `In Review` requires `reviewerId`
    - Record `task_created`, `task_updated`, `task_deleted`, `status_changed` events
    - _Requirements: 1.3, 1.6, 1.8, 3.1, 3.3, 3.4, 3.5, 3.8, 3.9, 4.1, 4.3, 4.4, 4.5, 4.7, 4.10, 4.11, 4.12_

  - [x] 2.4 Implement assignment and handoff logic in `server/domain/handoffs.js`
    - `setAssignee(state, id, agentId | null, note, ctx)`: first assignment emits `assigned`; re-assignment and unassign require a trimmed note of 1 to 280 chars and atomically store a Handoff and a `handoff` event; reject same-agent and not-found cases
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8_

  - [x] 2.5 Implement review gate, review loop cap and progress notes in `server/domain/review.js`
    - `submitVerdict`, checked in order before any state change: reject when not `In Review` (`conflict` reason `not_in_review`); reject when `needsAttention` is true (`conflict` reason `needs_attention`); reject when `reviewerId` equals the task's `assigneeId` (`validation`, field `reviewerId`, reason `reviewer_is_assignee`) for both `Approved` and `Rejected`; Approved moves to `Done` (comment optional, up to 1000) and resets `consecutiveRejections` to 0; Rejected moves to `In Progress` (comment required, up to 1000), increments `consecutiveRejections` by one, and sets `needsAttention = true` when the incremented count reaches 3; store the Verdict and record exactly one `verdict` event
    - `clearAttention(state, id, ctx)`: set `needsAttention = false`, reset `consecutiveRejections` to 0, throw `not_found` for a missing task
    - `addProgressNote(state, id, text, author, ctx)` storing trimmed text and recording a `progress_note` event
    - _Requirements: 6.3, 6.4, 6.5, 6.6, 6.7, 6.10, 7.1, 7.2, 7.3, 7.5, 7.6, 7.7, 7.8, 9.7, 9.9_

  - [x] 2.6 Implement activity queries and view selectors in `server/domain/activity.js`
    - `queryActivity` (type and agent filters, order by `(at, seq)` descending, cursor `before = seq`, page size 100, `taskExists` flag), `buildTaskHistory` (ascending `(at, seq)`), `columnsFor` (five fixed columns with counts), latest-verdict and verdict-list ordering helpers, author-name helper ("User" when none), and card view-model builder ("Unassigned" fallback)
    - _Requirements: 2.1, 2.3, 2.4, 2.5, 2.7, 5.9, 6.8, 6.9, 8.4, 8.5, 8.10, 9.4, 9.5, 9.11_

  - [x] 2.7 Implement simulator rules in `server/domain/simulator-rules.js`
    - `pickSimulatedAction(state, rng)`: choose a `busy` agent with an In Progress task assigned to it, or return `null`; 15% chance of `In Review` transition, otherwise a note from a fixed phrase list (1 to 280 chars); apply function that skips when the task is no longer In Progress and never emits verdict or handoff
    - _Requirements: 10.2, 10.3, 10.4, 10.6, 10.9, 10.10_

  - [ ]* 2.8 Write property tests for tasks, agents and transitions
    - **Property 2: Agent status change**
    - **Property 3: Task creation**
    - **Property 4: Task edit**
    - **Property 5: Task deletion retains history**
    - **Property 8: Status change events**
    - **Property 26: Legal transition acceptance**
    - **Property 27: Illegal transition rejection**
    - **Validates: Requirements 1.3, 3.1, 3.3, 3.4, 3.9, 4.1, 4.3, 4.4, 4.7, 4.10, 4.11, 4.12**

  - [ ]* 2.9 Write property tests for handoffs
    - **Property 9: First assignment**
    - **Property 10: Handoff atomicity**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.7**

  - [ ]* 2.10 Write property tests for review, loop cap and notes
    - **Property 11: Verdict outcomes**
    - **Property 19: Progress note recording**
    - **Property 28: Review loop counter**
    - **Property 29: Needs-attention blocks verdicts**
    - **Property 30: Reviewer independence**
    - **Validates: Requirements 6.3, 6.4, 6.10, 7.1, 7.2, 7.3, 7.5, 7.6, 7.7, 9.7**

  - [ ]* 2.11 Write property tests for activity and selectors
    - **Property 6: Board partition**
    - **Property 7: Task card content**
    - **Property 13: Verdict ordering and latest verdict**
    - **Property 15: Timeline ordering**
    - **Property 16: Timeline filtering**
    - **Property 17: Timeline pagination**
    - **Property 18: Task history ordering**
    - **Property 20: Author display**
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.7, 5.9, 6.8, 6.9, 8.3, 8.4, 8.6, 8.10, 9.4, 9.5, 9.11**

  - [ ]* 2.12 Write property tests for simulator rules
    - **Property 21: Simulator action selection**
    - **Property 22: Simulator safety**
    - **Validates: Requirements 10.2, 10.4, 10.6, 10.9, 10.10**

  - [ ]* 2.13 Write cross-operation property tests for rejections and events
    - **Property 1: Rejected operations change nothing**
    - **Property 14: One well-formed event per occurrence**
    - **Validates: Requirements 1.6, 1.8, 3.5, 3.8, 4.7, 5.4, 5.5, 5.6, 5.8, 6.5, 6.6, 6.7, 8.1, 9.9**

- [x] 3. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 4. Implement the Store
  - [x] 4.1 Implement file store, seeding and Mutator
    - `server/store/seed.js`: four Demo_Agents (Rumi online, Hermes online, Antigravity busy, Lin offline), `settings.simulatorEnabled = false`
    - Persist the Task data model including the `consecutiveRejections` (non-negative integer) and `needsAttention` (boolean) fields so both round-trip through the Store; new seeded state has zero tasks
    - `server/store/fileStore.js`: load (missing file creates and seeds; invalid or unreadable file reports `Store could not be loaded`, never writes; seed only when `agents.length === 0`), atomic save (temp file, fsync, rename; temp removed on failure), injectable `writeFile`, reset to seed
    - Serialized `Mutator.run(op)`: clone state, apply domain op, persist, then swap memory; on write failure throw `StoreWriteError` and leave memory unchanged; notify a change broadcaster after success
    - _Requirements: 1.2, 1.5, 7.9, 8.2, 10.1, 10.8, 11.1, 11.2, 11.3, 11.5, 11.6, 11.7, 11.8, 11.9, 11.10_

  - [ ]* 4.2 Write tests for the Store
    - **Property 23: Persistence round trip** (includes `consecutiveRejections` and `needsAttention` round-trip)
    - **Property 24: Failed write is atomic**
    - **Property 25: Unreadable store is untouched**
    - Unit tests: seeding, missing-file startup, reset and cancel, write-before-acknowledge ordering
    - **Validates: Requirements 1.2, 1.5, 7.9, 8.2, 10.8, 11.2, 11.3, 11.5, 11.6, 11.7, 11.8, 11.9, 11.10**

- [x] 5. Implement API and Simulator
  - [x] 5.1 Implement router, routes and SSE
    - `server/http/router.js` and `routes/*.js` for all endpoints in the design (agents, tasks, status, assignee, verdict, `POST /api/tasks/:id/attention/clear`, notes, task detail, activity, simulator, reset, events stream); JSON error shape `{error:{code,message,field?,reason?}}` mapping `validation` 400, `not_found` 404, `conflict` 409 (reasons `review_gate_required`, `illegal_transition`, `not_in_review`, `needs_attention`), `store_write_failed` 500, malformed JSON 400
    - `server/http/sse.js`: signal messages (`tasks`, `activity`, `agents`, `simulator`) and 25 second heartbeat; verdict, status change and `clearAttention` all emit a `tasks` signal
    - `GET /api/tasks` includes latest verdict; `GET /api/tasks/:id` returns task, handoffs, verdicts, history
    - _Requirements: 1.1, 1.3, 1.6, 1.7, 1.8, 2.6, 3.1, 3.3, 3.4, 3.5, 3.8, 4.1, 4.3, 4.7, 4.8, 4.10, 5.1, 5.3, 6.3, 6.4, 6.10, 7.5, 7.6, 7.7, 7.8, 8.5, 8.8, 10.2, 10.5, 10.8_

  - [x] 5.2 Implement `server/simulator.js`
    - Timer with random 3000 to 8000 ms interval, uses `pickSimulatedAction` and Mutator, re-checks `enabled` inside the tick and task state inside the Mutator, stops within 1 second of turning off, logs and survives tick errors, persists `simulatorEnabled`
    - Wire `GET/PUT /api/simulator` to it
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10_

  - [x] 5.3 Implement bootstrap in `server/index.js`
    - Bind port (default 4000, `PORT` override) first; on `EADDRINUSE` print `API port N is already in use` and exit 1 before opening the Store; then load Store (exit 1 with load error on corruption), start Simulator if persisted enabled, print API and `Frontend: http://localhost:5173` URLs
    - _Requirements: 11.6, 11.7, 13.1, 13.6, 13.7_

  - [x]* 5.4 Write API integration tests with supertest
    - Status codes and error shapes across routes, review gate conflict, `illegal_transition`, `needs_attention` and `reviewer_is_assignee` error shapes, the `attention/clear` endpoint, no event on rejected requests, SSE signal on change
    - _Requirements: 1.6, 1.7, 1.8, 3.5, 3.8, 4.7, 4.10, 5.4, 6.5, 6.6, 6.10, 7.5, 7.6, 7.8, 9.9_

  - [x]* 5.5 Write Simulator unit tests with fake timers
    - Default off, 15% threshold with injected rng, stop within 1 second, skip when task moved
    - _Requirements: 10.1, 10.3, 10.5, 10.10_

- [x] 6. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Implement the Frontend
  - [x] 7.1 Implement foundation: theme, API client, live data hook
    - `src/styles/theme.css`: dark CSS variables (page background luminance at most 0.10, text contrast at least 4.5:1), 2 px focus ring with at least 3:1 contrast, distinct priority and status colors with text labels
    - `src/api/client.js` with error parsing into `{code, field, reason, message}`
    - `src/hooks/useLiveData.js`: initial fetch, `EventSource` subscription, refetch on signal, 5 second retry loop, `connectionLost` flag, keep loaded data
    - Pure selectors in `src/lib/selectors.js` (reviewer controls visibility, author display, card view model) reusing domain helpers
    - _Requirements: 1.4, 2.6, 8.8, 11.1, 11.3, 11.4, 12.1, 12.2, 12.3, 12.6_

  - [x] 7.2 Implement `AgentRegistry`
    - Name, role, tag chips, status badge (color plus text), status select, empty state, error message with previous status retained on failure
    - _Requirements: 1.1, 1.3, 1.4, 1.6, 1.7_

  - [x] 7.3 Implement `TaskBoard` and `TaskCard`
    - Five fixed droppable columns with counts using `@dnd-kit/core`; card shows title, truncated description with indicator, assignee or "Unassigned", priority label, created time, latest verdict; "Move to" menu (Tab, Enter, Space) listing five statuses with current marked
    - Moves to `In Review` open reviewer prompt (Rumi default; dismissing cancels); `In Review` to `Done` snaps back and opens Verdict dialog; failed move rolls back within 500 ms with error toast (including illegal-transition conflict rollback); Approve/Reject only when `In Review`; a Needs_Attention badge and a Clear control (wired to `POST /api/tasks/:id/attention/clear`) shown only while `needsAttention` is true; load-error state keeps headers
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.7, 2.8, 2.9, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.13, 6.1, 6.2, 6.9, 7.4, 7.6_

  - [x] 7.4 Implement dialogs in `src/components/Dialogs.jsx`
    - `TaskForm` (create and edit: title, description, priority, optional assignee), `ConfirmDelete` (cancel sends no request), `ReviewerPrompt`, `HandoffDialog` (note required, 280 limit), `VerdictDialog` (comment required for reject, 1000 limit)
    - `VerdictDialog` surfaces the `reviewer_is_assignee` validation error on the reviewer field and the `needs_attention` conflict at the form top
    - Field-level errors beside inputs from `error.field`, unmapped errors at form top, entered values preserved
    - _Requirements: 3.2, 3.6, 3.7, 4.5, 4.6, 5.2, 5.4, 5.5, 5.7, 6.3, 6.4, 6.5, 6.7, 6.10, 7.5, 12.7, 12.8_

  - [x] 7.5 Implement `TaskDetail`
    - Fields with empty-value indicators, handoffs ascending with empty state, verdicts newest first, history oldest first with author or "User", empty history message, progress note form that retains text on failure, Approve/Reject controls when `In Review`, a Needs_Attention indicator and Clear control shown while `needsAttention` is true; opens within 500 ms
    - _Requirements: 5.9, 5.10, 6.1, 6.2, 6.8, 7.4, 7.6, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.10, 9.11_

  - [x] 7.6 Implement `ActivityTimeline`
    - Reverse chronological list showing type, summary, task title, agent name and timestamp; type and agent filters; empty state; "Load more" in pages of 100; error with retry retaining entries; click opens detail or shows "Task unavailable" message
    - _Requirements: 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.10, 8.11_

  - [x] 7.7 Implement `SimulateToggle`, `Banner` and wire `App`
    - Simulate toggle bound to `/api/simulator` with pulsing "SIMULATING" indicator, connection-lost banner, reset control with confirmation
    - `App.jsx`: three-pane layout at 1280 px and above (stacked below), integrate registry, board, timeline, detail view and dialogs; `src/main.jsx` entry
    - _Requirements: 10.1, 10.7, 10.8, 11.8, 11.9, 12.2, 12.6_

  - [ ]* 7.8 Write property tests for view selectors
    - **Property 12: Review controls visibility**
    - **Property 7: Task card content** (view-model level)
    - **Property 20: Author display** (view-model level)
    - **Validates: Requirements 2.2, 2.5, 6.1, 6.2, 9.11**

  - [ ]* 7.9 Write React Testing Library component tests
    - Agent list and empty state, five columns, load-error headers, delete confirm and cancel, reviewer prompt and cancel, keyboard move menu, move-failure rollback (including illegal-transition conflict rollback toast), Needs_Attention badge and Clear control on card and detail, timeline empty/unavailable/retry, detail empty states, note retained on failure, connection banner, validation error placement, simulate indicator
    - _Requirements: 1.1, 2.1, 2.9, 3.6, 3.7, 4.6, 4.8, 4.9, 4.13, 7.4, 7.6, 8.7, 8.9, 8.11, 9.7, 12.6, 12.7_

  - [ ]* 7.10 Write theme tests
    - Compute luminance and contrast of CSS token pairs; verify unique priority colors with labels and distinct status colors
    - _Requirements: 1.4, 12.1, 12.3, 12.5_

- [x] 8. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. Documentation and packaging checks
  - [x] 9.1 Write `README.md`
    - Prerequisites with required Node.js version, install steps, `npm run dev`, project structure, Store file location (`data/agentbus.json`), and a numbered demo script (1 to 10 steps) covering registry, task creation, assignment, handoff, approve and reject, timeline and Simulate toggle
    - _Requirements: 13.4, 13.5_

  - [ ]* 9.2 Write smoke tests
    - `package.json` `dependencies` allow list; port-in-use exits non-zero naming the port without modifying the Store file; component-identified failure output
    - _Requirements: 13.3, 13.6, 13.7_

- [x] 10. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Enhancement Tasks (Coordination, Planning and Workflow Layer)

These tasks implement Requirements 14 to 29 and Design sections "Enhancement scope", "Decisions", "REST API additions", "Schema version 2", "Migration v1 to v2", "Planning algorithm", "Execution phase model", "Recovery and handoff context", "Coordination timeline", "Git detection", "Skill inventory" and "Enhancement testing additions". Every test sub-task in this section is REQUIRED and carries no `*`. The existing tasks 1 to 10 are unchanged.

- [x] 11. Schema version 2 migration and store extensions
  - [x] 11.1 Create the phase constants and the pure migration module
    - Create `server/domain/phase.js` with the six `TASK_PHASES`, `defaultPhaseFor(status)` and `permittedPhasesFor(status)` from the Execution phase model
    - Create `server/store/migrate.js` with `migrateStore(doc)`: version 2 returns unchanged; version 1 adds `phase` (from `defaultPhaseFor`), `worktree: null`, `context: null` on each Handoff, and empty `dependencies` and `recoveries`, using the fixed key order from the design; any other version throws `StoreLoadError`
    - _Requirements: 23.1, 23.2, 28.2, 28.3, 28.4, 28.7_

  - [x] 11.2 Extend the file store for schema version 2
    - Update `server/store/fileStore.js`: call `migrateStore` on load; when migrated, write the original bytes to the first free `agentbus.json.v1.bak[.N]` with an exclusive create, then write the migrated document atomically; a failure of either write raises `StoreLoadError` and leaves the original file unmodified
    - Extend `isValidState` for version 2 (`dependencies`, `recoveries`, Task `phase` and `worktree`, Handoff `context`)
    - Update `server/store/seed.js` so new documents have `version: 2` and empty `dependencies` and `recoveries`
    - _Requirements: 11.1, 11.3, 11.7, 14.7, 28.1, 28.5, 28.6, 28.8_

  - [x] 11.3 Write deterministic migration and store-load tests
    - Fixture Schema_Version 1 document with tasks in every status: check phases, `worktree`, Handoff `context`, and that existing records are unchanged
    - Check that the backup is written before the migrated file, using an injected writer that records call order
    - Check that a backup failure leaves the original file bytes unchanged, and that an unknown version is rejected without writing
    - Check that a Schema_Version 2 file is loaded without a rewrite
    - _Requirements: 28.1 to 28.8_

  - [x] 11.4 Write property test for migration (Property 35)
    - **Property 35: Migration preserves records and is deterministic**
    - **Validates: Requirements 28.2, 28.3, 28.4, 28.8**

- [x] 12. Dependency domain
  - [x] 12.1 Implement dependency add and remove
    - Create `server/domain/dependencies.js` with `addDependency` and `removeDependency`, in the check order from the design: not-found, `dependency_self`, `task_done`, `dependency_exists`
    - Record `dependency_added` and `dependency_removed` events with `meta.dependsOnTaskId`
    - _Requirements: 14.1 to 14.5_

  - [x] 12.2 Implement cycle detection and the cycle error
    - Add `findDependencyCycle(state)` (deterministic three-colour DFS in `(createdAt, id)` order) and `wouldCreateCycle(state, taskId, dependsOnTaskId)` to `dependencies.js`
    - Build the `dependency_cycle` error with the `cycle` id list and the message `Dependency cycle: A -> B -> A` using Task titles
    - _Requirements: 15.1, 15.2, 15.4, 15.5_

  - [x] 12.3 Remove dependencies on task deletion
    - Update `deleteTask` in `server/domain/tasks.js` to remove every Dependency that references the deleted Task in the same transition as `task_deleted`
    - _Requirements: 14.6_

  - [x] 12.4 Write deterministic unit tests for dependency validation and cycles
    - Self, missing dependent or prerequisite, Done dependent, duplicate, removal of a missing edge
    - Direct cycle, indirect three-task cycle, diamond with no cycle, message text, removal accepted while a cycle is stored, deletion cleanup
    - _Requirements: 14.1 to 14.6, 15.1, 15.2, 15.5_

  - [x] 12.5 Write property test for cycle rejection (Property 31)
    - **Property 31: Cycle rejection matches reachability**
    - **Validates: Requirements 14.1, 15.1, 15.3**

- [x] 13. Execution plan and waves
  - [x] 13.1 Implement Kahn-style wave generation and readiness
    - Create `server/domain/plan.js` with `buildExecutionPlan(state)`: cycle check first (throws `conflict` `dependency_cycle`), unfinished-Task graph with Done prerequisites removed, Kahn frontiers as waves, frontiers sorted by `(createdAt, id)`, readiness classification (`ready`, `waiting`, `active`, `blocked`) with reasons
    - _Requirements: 15.4, 19.1 to 19.8_

  - [x] 13.2 Add per-wave handoff, checkpoint, HUD and team summaries
    - Add to `plan.js`: `contextHandoff` per wave (latest Handoff_Note of each prerequisite, Done ones included, `null` shown as "no handoff note"), `checkpoint` (`blocked` or `pending`, with the `requires` list), `hudFor(plan, state)` (`currentWave`, counts, ready, waiting, blocked, active with `startedBeforeDependencies`), and `teamFor(state)`
    - _Requirements: 20.1, 20.3, 20.4, 21.3, 22.1 to 22.4_

  - [x] 13.3 Write deterministic unit tests for plan and waves
    - Chain, diamond, independent Tasks, Done prerequisites removed from the graph, `needs_attention` waiting, active prerequisite reason, ties by `createdAt` then id, empty plan, HUD counts, started-early flag, cycle conflict with no partial plan
    - _Requirements: 19.1 to 19.8, 20.3, 20.4, 22.3, 22.4_

  - [x] 13.4 Write property test for wave layering (Property 32)
    - **Property 32: Wave layering**
    - **Validates: Requirements 19.2, 19.7**

  - [x] 13.5 Write property test for deterministic plan ordering (Property 33)
    - **Property 33: Deterministic plan ordering**
    - **Validates: Requirements 19.1, 19.3**

  - [x] 13.6 Write property test for the readiness rule (Property 34)
    - **Property 34: Readiness rule**
    - **Validates: Requirements 19.4, 19.5**

- [x] 14. Phase model, recovery, handoff context, worktree, Git detection and timeline
  - [x] 14.1 Implement phase changes and status sync
    - Extend `server/domain/phase.js` with `setPhase(state, taskId, phase, ctx)`: `phase_status_mismatch` check, no-op when unchanged, `phase_changed` event with `meta: {from, to}`
    - Update `changeStatus` in `server/domain/tasks.js` and `submitVerdict` in `server/domain/review.js` to set the default phase for the new status in the same transition, with no extra event
    - _Requirements: 23.2 to 23.6_

  - [x] 14.2 Implement recovery records and handoff context
    - Create `server/domain/recovery.js` with `recordRecovery(state, taskId, input, ctx)`: field validation, `not_recoverable` for states other than In Progress and Blocked, `recovery_recorded` event, Recovering phase on In Progress, status and assignee untouched
    - Add `handoffContext(state, taskId)` and update `setAssignee` in `server/domain/handoffs.js` to store `context` in the same transition as the Handoff
    - _Requirements: 16.1 to 16.3, 17.1 to 17.5_

  - [x] 14.3 Implement worktree metadata and read-only Git detection
    - Create `server/domain/worktree.js` with `setWorktree` and `clearWorktree` (validation and `worktree_updated` event; clear sets the worktree to null and deletes nothing)
    - Create `server/domain/git-status.js` with `detectGitStatus(startDir)` (walk up for `.git` with `fs.statSync`, read `HEAD` or the `gitdir:` pointer, never start a process) and `worktreeStatusFor(task, gitStatus)`
    - _Requirements: 24.1 to 24.4, 24.6, 24.7_

  - [x] 14.4 Implement the coordination timeline
    - Add `coordinationTimeline(state, taskId)` to `server/domain/activity.js` (ascending `(at, seq)`, `taskExists` flag) and a `taskId` filter in `queryActivity`
    - _Requirements: 18.1 to 18.4_

  - [x] 14.5 Write deterministic unit tests for the coordination domain
    - Phase mapping and permitted sets, `phase_status_mismatch`, no-op phase change, `phase_changed` meta
    - Recovery validation per field, `not_recoverable`, status and assignee unchanged
    - Handoff context contents and `null` context for migrated Handoffs
    - Worktree valid and invalid values, clear leaves Git untouched
    - Git detection with temporary directories: `ref:` HEAD, detached HEAD, `gitdir:` file, no `.git`, unreadable HEAD
    - Timeline ordering and `taskExists`
    - _Requirements: 16.1 to 16.6, 17.1 to 17.5, 18.1 to 18.4, 23.1 to 23.6, 24.1 to 24.4_

  - [x] 14.6 Write property test for the phase compatibility invariant (Property 36)
    - **Property 36: Phase compatibility invariant**
    - **Validates: Requirements 23.2, 23.3, 23.5**

- [x] 15. Skill inventory domain
  - [x] 15.1 Implement the read-only skill scan
    - Create `server/domain/skills.js` with `scanSkills(rootDir)`: one directory level under `.kiro/skills`, only `SKILL.md` files, frontmatter parsed from `key: value` lines, `valid` and `reason` per Skill, `available: false` when the directory is missing, sorted by `name`, no writes
    - _Requirements: 25.1 to 25.4_

  - [x] 15.2 Write deterministic unit tests for the skill scan
    - Valid Skill, missing frontmatter, name mismatch, missing directory, file contents and modification times unchanged after the scan
    - _Requirements: 25.1 to 25.4_

- [x] 16. Coordination API routes
  - [x] 16.1 Add dependency, plan and timeline routes
    - Create `server/http/routes/dependencies.js` (`POST` and `DELETE /api/tasks/:id/dependencies...`) and `server/http/routes/plan.js` (`GET /api/plan`); register both in `server/http/router.js`
    - Extend `GET /api/tasks/:id` in `routes/tasks.js` with `phase`, `worktree`, `worktreeStatus`, `prerequisites`, `dependents`, `recoveries` and `context` on handoffs; add `GET /api/tasks/:id/timeline`; add the `taskId` filter to `routes/activity.js`
    - Map `validation` errors with `cycle` to 400, and send `tasks` and `activity` signals after each successful mutation
    - _Requirements: 14.1 to 14.5, 15.1, 15.4, 18.3, 18.4, 19.1, 20.1, 29.2, 29.3_

  - [x] 16.2 Add recovery, phase, worktree, Git and skill routes
    - Create `server/http/routes/workflow.js` with `POST /api/tasks/:id/recovery`, `POST /api/tasks/:id/phase`, `PUT` and `DELETE /api/tasks/:id/worktree`, `GET /api/workspace/git` and `GET /api/skills`; register it in `router.js`
    - _Requirements: 17.1, 23.4, 23.5, 24.1, 24.3, 24.4, 25.1_

  - [x] 16.3 Write API tests with supertest
    - Dependency add and remove with every error shape (400 with `cycle`, 404, 409), and no event on rejection
    - Plan retrieval, 409 for a stored cycle with no partial plan
    - Recovery recording and `not_recoverable`, phase `phase_status_mismatch`
    - Worktree invalid values and clear, `GET /api/workspace/git` in a temporary directory, `GET /api/skills` with fixtures
    - Timeline with a deleted Task, `taskId` activity filter, `tasks` and `activity` SSE signals after each mutation
    - _Requirements: 14.1 to 14.5, 15.1, 15.4, 17.1, 17.4, 18.3, 18.4, 20.1, 23.5, 24.1 to 24.4, 25.1, 25.3, 29.2, 29.3_

- [x] 17. Frontend coordination foundation
  - [x] 17.1 Extend the API client and view selectors
    - Add dependency, plan, recovery, phase, worktree, timeline, Git status and skill methods to `src/api/client.js`
    - Add `planViewModel`, `hudViewModel`, `teamViewModel`, `phaseOptions(status)` and `worktreeLabel(worktreeStatus)` to `src/lib/selectors.js`, reusing the pure functions from `server/domain/plan.js`
    - _Requirements: 20.1, 21.3, 22.1, 23.7, 24.5_

  - [x] 17.2 Add the coordination data hook
    - Create `src/hooks/useCoordination.js` that loads `/api/plan` and `/api/workspace/git`, refetches the plan on the `tasks` signal, and keeps the last good plan on error
    - _Requirements: 20.8, 22.6, 22.5_

- [x] 18. Dependency display, Plan view and Execution HUD
  - [x] 18.1 Show dependency state on task cards
    - Update `TaskCard.jsx` with the "Waits on N" badge and the "Recovering" label
    - Create `src/components/DependencyPanel.jsx` (prerequisite list with status, add and remove controls, cycle error text)
    - _Requirements: 14.1, 14.2, 15.2, 17.7_

  - [x] 18.2 Build the Plan view
    - Create `src/components/PlanView.jsx`: waves in index order, Wave 0 ready Tasks as a parallel group, waiting reasons, Wave_Handoff and Wave_Checkpoint beside each wave, empty state, cycle error with no waves
    - _Requirements: 20.2 to 20.7_

  - [x] 18.3 Build the Execution HUD
    - Create `src/components/ExecutionHud.jsx`: current wave, Ready, waiting, blocked and active counts, active list with assignee and phase, started-early flag, "No open work", cycle error state
    - _Requirements: 22.1 to 22.5_

- [x] 19. Coordination panels and entry points
  - [x] 19.1 Create the recovery, phase, worktree and timeline components
    - Create `src/components/RecoveryForm.jsx` (five next actions, field errors next to inputs, values kept on failure, prior records newest first), `PhaseControl.jsx` (label and permitted options), `WorktreePanel.jsx` (path and branch form, clear, "Git unavailable" and "not configured" states), and `TaskTimeline.jsx` (ascending Coordination_Timeline, `taskExists` handling)
    - _Requirements: 17.1, 17.3, 17.6, 18.1, 18.2, 23.7, 24.5, 24.6_

  - [x] 19.2 Create the Team view and Skill inventory components
    - Create `src/components/TeamView.jsx` (agents with open Tasks, status and phase, "No open tasks") and `src/components/SkillInventory.jsx` (read-only list with name, description, kind, mapping and invalid reason, no execute control)
    - _Requirements: 21.3, 25.5_

  - [x] 19.3 Integrate the panels into the task detail view
    - Update `TaskDetail.jsx` to show `DependencyPanel`, `RecoveryForm` (for In Progress and Blocked Tasks), `PhaseControl`, `WorktreePanel`, `TaskTimeline`, and the Handoff_Context of each handoff (with "Context not recorded" for migrated handoffs)
    - _Requirements: 16.5, 16.6, 17.6, 18.1, 23.7, 24.6_

  - [x] 19.4 Wire the entry points into the app
    - Update `App.jsx`: Plan, Team and Skills buttons in the header, `ExecutionHud` strip, side-pane switch between `PlanView`, `TeamView`, `SkillInventory` and the existing panels; closing a panel restores the previous content without changing any Task
    - _Requirements: 21.1, 21.2, 21.4, 21.5, 22.1_

- [x] 20. Component tests (required)
  - [x] 20.1 Test dependency display, Plan view, HUD and entry points
    - Dependency panel add and remove, cycle error at form top, Plan view parallel group, waiting reasons, handoff and checkpoint display, empty plan state
    - HUD counts, started-early flag, "No open work", Team entry opens Team view
    - _Requirements: 14.4, 15.2, 20.2 to 20.7, 21.2, 21.3, 22.1 to 22.4_

  - [x] 20.2 Test recovery controls, worktree state, phase options and skill inventory
    - Recovery form options and field errors, recovery form hidden for Queued, In Review and Done
    - Worktree "Git unavailable" and "not configured" states
    - Phase options per status, Skill inventory with no execute control, Handoff_Context "Context not recorded"
    - _Requirements: 16.5, 16.6, 17.1, 17.6, 23.7, 24.5, 24.6, 25.5_

- [x] 21. Coordinate and swarm skill files
  - [x] 21.1 Write the five coordinate Skill files
    - Create `.kiro/skills/coordinate-agents/SKILL.md`, `coordinate-task/SKILL.md`, `coordinate-review/SKILL.md`, `coordinate-recover/SKILL.md` and `coordinate-setup/SKILL.md`
    - Each file has frontmatter (`name`, `description`, `kind: coordinate`, `statuses`, `phases`, `activity`, `review_gate`) and the headed sections Inputs, Outputs, Stop conditions, Verification steps and Instructions, all written as original text
    - _Requirements: 26.1, 26.3, 26.4_

  - [x] 21.2 Write the swarm Skill files
    - Create `.kiro/skills/swarm-planner/SKILL.md` and `.kiro/skills/parallel-task/SKILL.md` with the same frontmatter and sections, `kind: swarm`
    - _Requirements: 26.2, 26.3, 26.4_

- [x] 22. Playbook Skill files
  - [x] 22.1 Write three playbook Skill files
    - Create `.kiro/skills/dispatching-parallel-agents/SKILL.md`, `subagent-driven-development/SKILL.md` and `executing-plans/SKILL.md` with frontmatter `kind: playbook` and the sections from task 21.1, each mapped to Task_Status, Task_Phase, Activity_Event types and Review_Gate
    - _Requirements: 27.1, 27.2, 27.3_

  - [x] 22.2 Write two more playbook Skill files
    - Create `.kiro/skills/using-git-worktrees/SKILL.md` (read-only Git check first, no worktree creation by the Skill) and `.kiro/skills/verification-before-completion/SKILL.md` (Task_Phase `Verifying` and a verification Progress_Note required before `In Review`)
    - _Requirements: 27.1, 27.3, 27.4, 24.7_

- [x] 23. Skill inventory verification (required)
  - [x] 23.1 Test that all Skill files are valid and inventoried
    - Check that all 12 Skill files pass `scanSkills` as valid, that each maps to known Task_Statuses, Task_Phases and Activity_Event types, and that no Skill file contains permission-bypass or automatic-approval instructions
    - _Requirements: 25.1, 26.1 to 26.4, 27.1 to 27.4, 29.6_

- [x] 24. Checkpoint - Enhancement domain and API
  - Ensure all tests pass, ask the user if questions arise.

- [x] 25. Final verification of the coordination enhancement
  - [x] 25.1 Run the automated test and build commands
    - Run `npm test` and `npm run build`, fix any failure in the new or existing code, and record the outcomes
    - _Requirements: 29.1_

  - [x] 25.2 Write and run the HTTP smoke script
    - Create `scripts/smoke.mjs`: start the API on a temporary port with a temporary data file, then over HTTP create tasks, add a dependency, fetch `GET /api/plan`, assign and hand off with a note, record a recovery, move to In Review and submit a verdict, and check that an SSE `tasks` signal arrives after each mutation
    - _Requirements: 14.1, 19.1, 16.1, 17.1, 6.3, 29.3_

  - [x] 25.3 Run the browser-flow check
    - Build and serve the app, then check the main screen at 1280 px: Plan, Team and Skills entry points, dependency display, Execution HUD, recovery form, worktree "Git unavailable" state, and read-only Skill inventory. If no browser runtime is available, record that limitation instead of skipping silently
    - _Requirements: 21.1, 21.2, 12.2, 22.1, 24.5, 25.5_

- [x] 26. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation
- Property tests validate the universal correctness properties from the design (Properties 1 to 30), including the status-transition table (26, 27), the review loop cap (28, 29) and reviewer independence (30)
- Timing targets (2.6, 8.5, 9.8), the 1280 px layout and focus-ring appearance are verified manually with the README demo script

## Review Follow-up Tasks (2026-12-04)

See `docs/review-2026-12-04.md`.

- [x] 30. Local-only API (Req 30)
  - `server/http/guard.js`, bind `127.0.0.1`, network worktree paths refused; tests in `server/http/guard.test.js`, `server/domain/worktree.network.test.js`
- [x] 31. Real AI run safety (Req 31)
  - Per-task lock and total cap, cancel on disconnect and shutdown, process-tree kill, WSL login shell with `timeout`, Verifying phase, available reviewer only, note within limit, simulator skip; tests in `server/ai-executor.test.js`, `server/simulator.test.js`, `src/hooks/useAiRuns.test.jsx`, `src/components/TaskCard.ai.test.jsx`
- [x] 32. Demo scenario (Req 32)
  - `server/store/demo.js`, `POST /api/demo`, empty-board prompt; tests in `server/store/demo.test.js`, `src/App.demo.test.jsx`
- [x] 33. Core rule tests (covers 5.4 and 5.5)
  - `server/http/core.api.test.js`: transitions, Review Gate, reviewer independence on the status and verdict endpoints, three-rejection cap and Clear, handoff note, progress note
  - `server/simulator.test.js`: off by default, resume, one timer, stop and stale timer, rollback on failed save, skip moved task, reviewer never the assignee
- [x] 34. Frontend fixes
  - Reviewer selects exclude the assignee; Reset focuses Cancel; focus after move, delete and open; stronger control borders; ordered live data; activity paging merge; skills error; error boundary
- [x] 36. Layout redesign (Req 12.2 and 21.4 changed)
  - Workspace views Board / Plan / Team / Skills, inspector tabs Task / Activity, agent strip, single-row HUD, waves side by side, team cards, card More menu, collapsible detail sections; tests in `src/App.layout.test.jsx`
- [ ]* 35. Remaining optional tests
  - Property tests 2.8 to 2.13 and 7.8 (Properties 1 to 30), Store round-trip properties (4.2), the full component list of 7.9, theme contrast tests (7.10), dependency allow-list smoke test (9.2)

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1", "2.2"] },
    { "id": 2, "tasks": ["2.3", "2.4", "2.5", "2.6"] },
    { "id": 3, "tasks": ["2.7", "2.8", "2.9", "2.10", "2.11", "4.1"] },
    { "id": 4, "tasks": ["2.12", "2.13", "4.2", "5.1", "7.1"] },
    { "id": 5, "tasks": ["5.2", "7.2", "7.3", "7.4", "7.5", "7.6"] },
    { "id": 6, "tasks": ["5.3", "5.5", "7.7", "7.8"] },
    { "id": 7, "tasks": ["5.4", "7.9", "7.10", "9.1"] },
    { "id": 8, "tasks": ["9.2"] },
    { "id": 9, "tasks": ["11.1", "12.1", "14.3", "14.4", "15.1", "17.1", "21.1", "21.2", "22.1", "22.2"] },
    { "id": 10, "tasks": ["11.2", "12.2", "14.1", "15.2", "17.2"] },
    { "id": 11, "tasks": ["11.3", "11.4", "12.3", "12.5", "13.1", "14.2", "18.1"] },
    { "id": 12, "tasks": ["12.4", "13.2", "14.5", "14.6", "18.2", "18.3", "19.1", "19.2"] },
    { "id": 13, "tasks": ["13.3", "13.4", "13.5", "13.6", "16.1", "19.3"] },
    { "id": 14, "tasks": ["16.2", "19.4"] },
    { "id": 15, "tasks": ["16.3", "20.1", "20.2", "23.1"] },
    { "id": 16, "tasks": ["25.1", "25.2"] },
    { "id": 17, "tasks": ["25.3"] }
  ]
}
```
