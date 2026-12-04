# AgentBus Mission Control

A single-user, local mission-control dashboard for a team of AI agents. Manage agents, create and assign tasks, hand work off with a context note, review it with approve or reject verdicts, and follow everything on an activity timeline. A Simulate toggle makes busy agents post progress so the board looks alive. Assigned In Progress tasks also have an explicit **Run AI** action that calls the local OpenCode CLI in read-only mode. No login is required.

## Prerequisites

- Node.js 22.22.2 or newer on the 22.x line, 24.15.0 or newer on the 24.x line, or 26+. This floor comes from the installed dev tooling (`jsdom` requires `^22.22.2 || ^24.15.0 || >=26`, `vitest` requires `^22.12.0 || ^24.0.0 || >=26`, `concurrently` requires `>=22`, `vite` requires `^20.19.0 || >=22.12.0`). Node 20 and earlier are not supported.
- npm (bundled with Node.js).
- Free local ports: 4000 (API) and 5173 (Frontend).

Check your version with `node -v`.

## Install

```bash
npm install
```

## Run

```bash
npm run dev
```

This starts the API and the Frontend together. The console prints:

- API: http://localhost:4000
- Frontend: http://localhost:5173

Open http://localhost:5173 in a browser. If port 4000 or 5173 is already in use, the app prints an error naming the port and exits with a non-zero code without touching the Store file. The API port can be overridden with the `PORT` environment variable.

Other scripts:

- `npm run dev:api` starts only the API.
- `npm run dev:web` starts only the Frontend (Vite).
- `npm test` runs the test suite once.
- `npm run build` builds the Frontend.

## Store file location

All data (agents, tasks, handoffs, verdicts, progress notes, activity events and the Simulate setting) is saved in a single JSON file:

```
data/agentbus.json
```

The path is relative to the project root. The file is created and seeded on first start (four demo agents, zero tasks). The `data/` folder is git-ignored. Set `AGENTBUS_DATA_FILE` to use a different file. If the file exists but cannot be read or is corrupted, the API reports that the Store could not be loaded and leaves the file untouched. To start fresh, use the Reset control in the app (with confirmation) or delete the file while the app is stopped.

## Real AI execution

`Run AI` appears only on an assigned task in `In Progress`. It deliberately does not run
automatically. The API starts the local OpenCode CLI with the `plan` agent, so the model can read
the project but cannot edit files or run mutating commands. The response is written to the task's
activity timeline and, when another agent is available, the task moves to `In Review`.

The default configuration uses the free `opencode-go/beam-free` model. Override it with:

```text
AGENTBUS_AI_MODEL
AGENTBUS_AI_AGENT
AGENTBUS_AI_TIMEOUT_MS
AGENTBUS_AI_OPENCODE_BIN
AGENTBUS_AI_WSL_BIN
```

On Windows, OpenCode is launched through WSL without a shell. The default executable is
`/home/achil/.local/bin/opencode`; set `AGENTBUS_AI_OPENCODE_BIN` when it lives elsewhere.

## Project structure

```
index.html            Vite entry page
vite.config.js        Vite config (port 5173, /api proxy to port 4000)
vitest.config.js      Test config (node env for server, jsdom for src)
server/
  index.js            API bootstrap (bind port, load Store, start Simulator)
  simulator.js        Simulated agent activity timer
  domain/             Pure domain logic: validation, transitions, tasks,
                      handoffs, review gate, activity queries, simulator rules
  http/               Express router, error mapping, SSE live updates
    routes/           agents, tasks, activity, system (simulator, reset)
  store/              seed data and the atomic JSON file store
src/
  main.jsx, App.jsx   Frontend entry and three-pane layout
  api/                API client
  hooks/              Live data hook (fetch plus SSE)
  components/         AgentRegistry, TaskBoard, TaskCard, TaskDetail,
                      ActivityTimeline, Dialogs, SimulateToggle, Banner,
                      ResetControl
  styles/theme.css    Dark theme tokens
tests/                Test files
data/                 Created at runtime; holds agentbus.json
```

## Demo script

1. Start the app with `npm run dev` and open http://localhost:5173. The Agent Registry lists Rumi (online), Hermes (online), Antigravity (busy) and Lin (offline), each with role, tags and a status badge. The board shows five empty columns.
2. In the Agent Registry, change Lin's status to `online` using the status select. The badge updates immediately.
3. Create a task: choose New Task, enter a title such as "Summarize release notes", add a description, pick a priority and optionally an assignee, then save. It appears in Queued and the timeline shows a `task_created` event.
4. Assign the task to Antigravity (via the task's assignee control or the edit form). The card shows the assignee and the timeline records an `assigned` event.
5. Hand off the task: re-assign it to Hermes. A handoff note (1 to 280 characters) is required. Try submitting an empty note to see the validation error, then enter a note and confirm. Open the task detail to see the handoff listed.
6. Move the task to In Progress with the card's "Move to" menu (keyboard: Tab, then Enter or Space) or by dragging. Then move it to In Review. A reviewer prompt appears with Rumi preselected; confirm it.
7. Approve: on the In Review card, choose Approve (optional comment). The task moves to Done and the card shows the Approved verdict. Note that dragging an In Review task straight to Done snaps back and opens the verdict dialog instead.
8. Reject: create a second task, assign it, move it to In Progress then In Review, and choose Reject. A comment is required. The task returns to In Progress. After three rejections in a row the task shows a Needs Attention badge and blocks further verdicts until you use Clear.
9. Click an activity event in the Activity Timeline to open the task detail with its full history (assignments, handoffs, status changes, verdicts, notes). Filter the timeline by event type and by agent, and post a progress note from the detail view.
10. Turn on the Simulate toggle. A pulsing "SIMULATING" indicator appears, and every 3 to 8 seconds a busy agent with an In Progress task posts a progress note, occasionally moving the task to In Review. Watch the board and timeline update live, then turn Simulate off to stop it. The toggle state is saved and restored after a restart.
