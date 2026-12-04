---
name: coordinate-setup
description: Prepare the project for coordination by checking the API, agents, skill inventory, Git status and plan, and by adding dependencies or worktree metadata only when asked. Use when starting coordination on a project or checking that the API and agents are ready.
kind: coordinate
statuses: Queued, In Progress, Blocked, In Review
phases: Planned, Executing, Recovering, Reviewing
activity: dependency_added, dependency_removed, worktree_updated
review_gate: None. Setup gives no Verdict and never moves a task to In Review or Done.
---

# Coordinate Setup

This skill checks that the coordination layer is ready to use. It reads state, reports it, and makes two kinds of change only when the user asks: task dependencies and worktree metadata. Worktree metadata is text. This skill never creates a worktree.

Base URL: `http://localhost:4000/api`. Every request and response body is JSON. Errors use the envelope `{"error": {"code", "message", "field", "reason", "cycle"}}`.

## Inputs

- The API base URL above. The API must already be running.
- `GET /api/agents`, `GET /api/skills`, `GET /api/workspace/git` and `GET /api/plan`: read-only checks.
- Optional, only when the user asks for it:
  - Dependency edges: a dependent task id and a prerequisite task id.
  - Worktree metadata: `path` (1 to 260 characters, no control characters) and `branch` (1 to 120 characters from letters, digits, `.`, `_`, `/` and `-`, with no `..` and no leading `-`).

## Outputs

- A setup report with these parts: API reachable, number of agents, skill inventory result (`available`, and `valid` per skill), Git status (`available` with the branch, or `unavailable` with the reason), and plan result (waves, or a cycle error).
- For each dependency added: the edge returned with status 201.
- For each worktree change: the task's `worktree` value as returned by `GET /api/tasks/:id`.

## Stop conditions

- `GET /api/agents` fails to connect. Stop and ask the user to run `npm run dev`. Do not start a server from this skill.
- `GET /api/plan` returns `conflict` with reason `dependency_cycle`. Stop and report the `cycle` list. Do not add any dependency until the cycle is resolved.
- The skill inventory is unavailable, or one of the five coordinate skills reports `valid: false`. Report it. Do not edit Skill files without the user's approval.
- Git status is `unavailable`. This is a normal result and not a failure. Report the reason and continue with the rest of the setup.
- A dependency request returns `validation` with reason `dependency_cycle`, `dependency_self` or `dependency_exists`, or `conflict` with reason `task_done`. Report it and do not retry that edge.
- A worktree value fails validation. Report the field. Ask the user for a corrected value.
- The step would create a worktree, run a Git command that changes repository state, or change Git configuration. Stop. These actions are not allowed.

## Verification steps

1. `GET /api/agents` returns a list. An empty list means the store has no agents. Report that.
2. `GET /api/skills` returns `available: true`, and each of `coordinate-agents`, `coordinate-task`, `coordinate-review`, `coordinate-recover` and `coordinate-setup` is listed with `valid: true`.
3. `GET /api/workspace/git` returns status 200 with `state` set to `available` or `unavailable`.
4. `GET /api/plan` returns status 200 with waves and no `dependency_cycle` error.
5. For each dependency added, `GET /api/tasks/:id` lists the prerequisite under `prerequisites`.
6. For each worktree change, `GET /api/tasks/:id` shows the `worktree` value and its `worktreeStatus`. Clearing with `DELETE /api/tasks/:id/worktree` returns the task to not configured.

## Instructions

1. Call `GET /api/agents`. If it fails, follow the stop condition for an unreachable API.
2. Call `GET /api/skills`, `GET /api/workspace/git` and `GET /api/plan`. Record each result.
3. Check the skill inventory. Report any skill that is invalid, with its reason. Do not change those files.
4. Git status: if `available`, report the branch. If `unavailable`, report the reason and carry on. Do not run any Git command to fix it.
5. Dependencies, only when the user has named them. Add one edge at a time:
   - `POST /api/tasks/:id/dependencies` with `{"dependsOnTaskId": "<prerequisite task id>"}`.
   - On success the edge is returned with status 201.
   - On `dependency_cycle`, report the `cycle` path. Do not work around it.
6. Worktree metadata, only when the user has named it: `PUT /api/tasks/:id/worktree` with `{"path": "<path>", "branch": "<branch>"}`. This stores text only. To clear it, use `DELETE /api/tasks/:id/worktree`, which clears the metadata and does not touch any directory or Git data.
7. Run the verification steps and write the setup report.
8. Guardrails. Never create a worktree. Never run a Git command that changes repository state. Never change Git configuration. Never delete a file or a task. Never use a permission-bypass option. Never enable automatic approval. Never give a verdict.
