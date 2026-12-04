# AgentBus Multi-Agent Enhancement Brief

## Objective

Implement the four enhancement areas below in the existing AgentBus Mission
Control project. This is an implementation request, not a request for another
plan-only response.

Read `requirements.md`, `design.md`, `tasks.md`, and the current implementation
before editing. Update those spec files first so they describe the new behavior,
data model, API surface, and tests. Then implement the code.

## Non-negotiable guardrails

- Preserve all existing agent, task, handoff, review-gate, activity, simulator,
  persistence, SSE, and responsive UI behavior.
- Do not copy source code from third-party repositories. Use their workflow
  patterns only and write original implementation and documentation.
- Do not delete project files or generated build output. If a deletion is truly
  required, stop and ask the user first.
- Do not enable automatic approvals or use
  `--dangerously-skip-permissions`.
- Keep the app local-only and dependency-light. Do not add an external service,
  database, or agent runtime.
- Preserve backward compatibility with existing `data/agentbus.json` files by
  implementing a deterministic state migration if the schema changes.
- Use the existing serialized mutation/persistence path and SSE invalidation
  model for every state change.

## 1. Coordinate-agents-inspired workflows

Create these project-scoped skills under `.kiro/skills/<skill-name>/SKILL.md`:

- `coordinate-agents`
- `coordinate-task`
- `coordinate-review`
- `coordinate-recover`
- `coordinate-setup`

Each skill must contain concrete instructions, inputs, outputs, stop conditions,
and verification steps that an agent can follow without inventing hidden state.
Keep the earlier coordinate workflow; do not replace it with the five generic
playbooks in section 4.

Add an AgentBus coordination layer that supports:

- Persistent task dependencies, including dependency removal and cycle
  rejection.
- Handoff notes that carry the current dependency and recovery context.
- A recovery workflow for blocked or interrupted work that records what failed,
  what was attempted, and the safe next action.
- A task-scoped coordination timeline that includes dependencies, handoffs,
  recovery actions, execution phases, and review decisions.

Prefer extending the existing task history and activity model instead of
creating a parallel audit log.

## 2. Swarms-inspired planning and parallel execution

Create these project-scoped skills:

- `.kiro/skills/swarm-planner/SKILL.md`
- `.kiro/skills/parallel-task/SKILL.md`

Add dependency-aware planning to the application:

- Compute a deterministic execution plan that groups ready tasks into waves.
- A task is ready only when it is eligible to run and every dependency is
  complete.
- Detect and reject dependency cycles with a useful validation error.
- Expose the plan through the API and a visible Mission Control view.
- Show which tasks can run in parallel, which are waiting, and why.
- Include a context handoff and verification checkpoint for each wave.

Keep the implementation in-process. Do not add a queue service or worker
runtime.

## 3. oh-my-codex-inspired workflow layer

Add a compact workflow layer rather than importing the full framework:

- Add visible Plan and Team entry points in the application.
- Add an execution HUD that summarizes active waves, ready tasks, blocked
  tasks, assigned agents, and the current execution phase.
- Add an explicit task execution phase model that is compatible with the
  existing task status state machine.
- Represent optional agent worktree metadata such as path and branch.
- Detect whether the project is inside a Git repository. When Git or worktree
  data is unavailable, degrade gracefully to an "unavailable/not configured"
  state and keep the rest of the workflow usable.

Do not execute destructive Git commands, create worktrees automatically, or
change repository configuration as part of this task.

## 4. Superpowers-inspired reusable playbooks

Add these five original project-scoped skill templates:

- `.kiro/skills/dispatching-parallel-agents/SKILL.md`
- `.kiro/skills/subagent-driven-development/SKILL.md`
- `.kiro/skills/using-git-worktrees/SKILL.md`
- `.kiro/skills/executing-plans/SKILL.md`
- `.kiro/skills/verification-before-completion/SKILL.md`

These five templates must coexist with the coordinate and swarm workflows from
sections 1 and 2. Map each template to the relevant task status, task execution
phase, activity events, and review gate.

Expose a read-only skill inventory in the application so the user can see the
available playbooks and their intended use. Do not provide a control that
silently executes a skill with elevated permissions.

## Required tests and verification

- Add deterministic unit tests for dependency validation, cycle detection,
  readiness rules, and parallel wave generation.
- Add API tests for dependency add/remove, plan retrieval, recovery recording,
  and skill inventory.
- Add component tests for dependency display, plan/HUD rendering, recovery
  controls, and graceful worktree-unavailable behavior.
- Keep all existing tests passing and add enough coverage that `npm test`
  exits successfully.
- Run `npm run build`.
- Start the processes and perform a real HTTP smoke test covering dependency
  creation, plan generation, handoff, recovery, review, and SSE invalidation.
- Verify the main browser flow after the API checks.

## Final response requirements

Report:

- Files added or changed.
- The exact test and smoke-test commands run and their outcomes.
- Any remaining limitations, especially Git/worktree behavior.
- Confirmation that no file was deleted and no unsafe permission mode was
  enabled.
