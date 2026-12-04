# AgentBus Mission Control

A single-user, local mission-control dashboard for a team of AI agents. Assign tasks, hand work over
with a context note, plan dependent work in parallel waves, record recovery for blocked work, and
pass every result through a review gate before it counts as done. No login; everything runs on your
machine.

![Board with the demo scenario and a task open in the inspector](docs/screenshots/board.png)

## What it does

- **Layout.** The Execution HUD and a strip of agents sit on top. The workspace switches between
  **Board**, **Plan**, **Team** and **Skills**; the inspector on the right shows the open **Task**
  or the **Activity** timeline, one tab apart.
- **Board and agents.** Five columns (Queued, In Progress, Blocked, In Review, Done), drag and drop
  or the keyboard **Move to** menu, **More** for Edit, Handoff and Delete, and four demo agents with
  online/busy/offline status.
- **Handoffs.** Reassigning a task needs a 1 to 280 character note. The note carries the task's
  dependency and recovery context to the next agent.
- **Review gate.** `In Review -> Done` happens only through an **Approved** verdict from a reviewer
  who is not the assignee. A rejection needs a comment and sends the task back. Three rejections in
  a row set **Needs Attention**, which blocks verdicts until you clear it.
- **Dependencies and waves.** Tasks can depend on other tasks; cycles are refused. The **Plan** view
  lays unfinished work out in waves, side by side: what can run in parallel now, what waits and why,
  plus a handoff and a checkpoint per wave. The **Execution HUD** summarises it.
- **Phases and recovery.** Each task has an execution phase (Planned, Executing, Verifying,
  Recovering, Reviewing, Completed) that refines its status. A blocked task gets a recovery record:
  what failed, what was tried, and the safe next step.
- **Team and Skills views.** Who is working on what, and a read-only list of the agent playbooks in
  `.kiro/skills/`.
- **Worktree metadata.** Record the path and branch an agent works in. Git is only read, never run.
- **Simulate.** Busy agents post progress every 3 to 8 seconds so the board looks alive.
- **Run AI (optional).** On an assigned In Progress task, one click runs the local OpenCode CLI in
  its read-only `plan` agent and posts the answer to the timeline. See [Real AI](#real-ai-run-ai).

| Plan view | Team view |
| --- | --- |
| ![Plan view](docs/screenshots/plan.png) | ![Team view](docs/screenshots/team.png) |

## Quick start

Requires Node.js `^22.22.2`, `^24.15.0` or `>=26` (the floor comes from the test tooling: jsdom,
vitest, concurrently, vite). Check with `node -v`.

```bash
npm install
npm run dev
```

Open http://localhost:5173. On an empty board, click **Load demo scenario** to get a small release
with three waves of dependencies, a task in review after a rejection, and a blocked task with a
recovery record.

The API runs on http://127.0.0.1:4000 and the frontend on port 5173. If a port is taken, the app
names the port and exits without touching your data.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | API and frontend together |
| `npm run dev:api` / `npm run dev:web` | One of them |
| `npm test` | All unit, property, API and component tests |
| `npm run build` | Production build of the frontend into `dist/` |
| `npm run smoke` | Starts the real API on a free port with a temporary data file and runs 65 HTTP checks |

For a fixed smoke port: `PORT=4917 npm run smoke` (PowerShell: `$env:PORT=4917; npm run smoke`).

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `AGENTBUS_API_PORT` (or `PORT`) | `4000` | API port. The Vite proxy reads the same variable. |
| `AGENTBUS_FRONTEND_PORT` | `5173` | Frontend port. |
| `AGENTBUS_DATA_FILE` | `data/agentbus.json` | Where all data is stored. |
| `AGENTBUS_AI_MODEL` | `opencode-go/beam-free` | Model for Run AI. |
| `AGENTBUS_AI_AGENT` | `plan` | OpenCode agent (read-only). |
| `AGENTBUS_AI_TIMEOUT_MS` | `120000` | Run AI time limit. |
| `AGENTBUS_AI_MAX_RUNS` | `1` | Run AI calls allowed at the same time. |
| `AGENTBUS_AI_OPENCODE_BIN` | `opencode` | OpenCode executable (inside WSL on Windows). |
| `AGENTBUS_AI_WSL_BIN` | `wsl.exe` | WSL launcher on Windows. |

## Data

Everything (agents, tasks, handoffs, verdicts, notes, dependencies, recoveries, events, the Simulate
setting) lives in one JSON file, `data/agentbus.json` by default, which is git-ignored and created
on first start. Every change is written atomically. If the file cannot be read, the API reports it
and leaves the file untouched. Older files are migrated once, with a backup next to them. To start
over, use **Reset** in the app or delete the file while the app is stopped.

## Security model

The app has no login, so it is built to be reachable only by you:

- The API listens on `127.0.0.1` only.
- Requests whose `Host` is not `localhost`/`127.0.0.1`/`[::1]` are refused (DNS rebinding), and so
  are requests with a foreign `Origin` or marked `Sec-Fetch-Site: cross-site`. That stops a web page
  from resetting your data or starting an AI run.
- Worktree paths must be local; network paths such as `\\server\share` are refused and never probed.
- The app never runs Git commands and never creates or deletes worktrees.

## Real AI (Run AI)

`Run AI` appears on an assigned task that is In Progress. It never runs by itself.

- The API starts OpenCode with the `plan` agent and passes the task as a single argument; no task
  text is parsed by a shell. On Windows it goes through WSL with a fixed login-shell script, so an
  `opencode` in `~/.local/bin` is found, and `timeout` bounds the Linux side.
- One run per task, `AGENTBUS_AI_MAX_RUNS` in total. A second click gets a clear "already running"
  message. The card shows elapsed seconds and a **Cancel** button, and the task's other actions are
  locked while the model works. Cancelling, timing out or stopping the server ends the whole
  process tree.
- The answer (up to 900 characters) is posted as a progress note, the task enters the **Verifying**
  phase, and it moves to In Review with an available reviewer other than the assignee. If no
  reviewer is available it stays In Progress.
- Read-only is enforced by OpenCode's `plan` agent and stated in the prompt. Check your OpenCode
  configuration if you changed what that agent may do.

Setup: install OpenCode (inside WSL on Windows) and sign in to a provider. If it is missing, the
card shows "Real AI execution failed" and the API log shows the reason.

## Demo script

1. `npm run dev`, open http://localhost:5173, click **Load demo scenario**.
2. Read the **Execution HUD**: current wave, ready, waiting, blocked and active counts.
3. Open **Plan**: *Design the release banner* is ready to run in parallel with the active work;
   *Update the client SDK* and *Write the migration guide* wait on *Draft the export API changes*;
   *Publish v1.1 release notes* waits on both. Each wave lists its handoff and checkpoint.
4. Open *Update the client SDK* (click its title, here or in the Plan): the inspector switches to
   the Task tab. Its handoff from Antigravity to Hermes carries a note and context. The Activity tab
   is one click (or one arrow key) away.
5. Open *Rotate staging credentials* (Blocked): read its recovery record (failure, attempt, safe
   next step).
6. On *Fix the flaky login test* (In Review, rejected once), choose **Approve**. It moves to Done.
   Try dragging another In Review card straight to Done: it snaps back and opens the verdict dialog.
7. Create a task with **New task**, add a dependency on an unfinished task from its detail view,
   and see the card say what it waits on. Try to add the reverse dependency: the cycle is refused.
8. Reassign a task with **More > Handoff**. An empty note is refused.
9. Reject a task three times in a row: it shows **Needs Attention** and blocks verdicts until
   **Clear**.
10. Turn on **Simulate** and watch progress notes arrive in the Activity timeline. Filter it by
    event type or agent, and click an event to open its task.
11. Open **Team** and **Skills**. Skills are documentation only; nothing there runs anything.

## How it was made: the Frankenstein parts

This is a Kiroween 2026 entry in the Frankenstein category. Four agent-workflow projects
contributed ideas (patterns only, no copied code or text):

| Source | Idea taken | Where it lives |
| --- | --- | --- |
| coordinate-agents | Assignment, handoff with context, recovery, a per-task coordination timeline | `server/domain/handoffs.js`, `recovery.js`, `activity.js`; skills `coordinate-*` |
| swarms | Dependency graph, cycle rejection, parallel waves with handoff and checkpoint | `server/domain/dependencies.js`, `plan.js`; `PlanView`; skills `swarm-planner`, `parallel-task` |
| oh-my-codex | Plan and Team entry points, execution HUD, phase model, worktree metadata | `phase.js`, `worktree.js`, `git-status.js`; `ExecutionHud`, `TeamView` |
| superpowers | Reusable playbooks mapped onto statuses, phases and the review gate | the five playbook skills; `SkillInventory` |

## Built with Kiro

- **Spec-driven.** `.kiro/specs/agentbus-mission-control/` holds the requirements (EARS style, with
  concrete limits), the design, and the task list Kiro executed. `tasks.meta.json` records the
  property-based test results per task.
- **Steering.** `.kiro/steering/` gives agents the product rules (review gate, local only, explicit
  AI), the tech conventions and the layout.
- **Hooks.** `.kiro/hooks/test-domain-on-save.json` runs the domain tests whenever a rule file is
  saved, and reminds the agent of the review gate before it finishes.
- **Skills.** Twelve playbooks in `.kiro/skills/` describe how an agent should coordinate work
  through this API. The project copies take precedence over globally installed skills with the same
  names (for example, the project `using-git-worktrees` only records metadata and never creates a
  worktree).

## Project structure

```
server/
  index.js            start: bind 127.0.0.1, load the store, start the simulator
  ai-executor.js      Run AI (OpenCode, per-task lock, timeout, process-tree kill)
  simulator.js        simulated progress for busy agents
  domain/             pure rules: tasks, transitions, review, handoffs, dependencies, plan,
                      phase, recovery, worktree, git-status, skills, activity, validate
  http/               router, local-only guard, errors, SSE hub, routes/
  store/              atomic JSON store, migration, seed, demo scenario
src/
  App.jsx             layout, dialogs, callbacks
  api/                API client
  hooks/              live data (SSE), coordination data, AI runs
  components/         board, cards, dialogs, detail, plan, team, skills, HUD
  styles/             theme tokens and per-area CSS
scripts/smoke.mjs     end-to-end HTTP check
docs/                 review notes and screenshots
```

Tests sit next to the code they cover.

## Troubleshooting

- **"API port 4000 is already in use"**: stop the other process or set `AGENTBUS_API_PORT`.
- **`npm install` warns about the engine**: upgrade Node to a version in the range above.
- **"Store could not be loaded"**: the data file is damaged. It was not changed; fix or move it
  away, then restart.
- **Run AI fails**: check the API console for `[ai] run failed:` and the reason. On Windows, run
  `wsl.exe -e sh -lc "opencode --version"` to confirm OpenCode is installed in WSL.

## License

MIT, see [LICENSE](LICENSE).
