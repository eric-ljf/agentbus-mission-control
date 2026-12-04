---
inclusion: always
---
# Structure

```
server/
  index.js            start(): bind 127.0.0.1, load the store, wire the app, start the simulator
  ai-executor.js      Run AI: OpenCode via WSL, per-task lock, timeout, process-tree kill
  simulator.js        timer that posts progress for busy agents (skips tasks with an AI run)
  domain/             pure rules: tasks, transitions, review, handoffs, dependencies, plan,
                      phase, recovery, worktree, git-status, skills, activity, validate
  http/               router.js, guard.js (local-only), errors.js, sse.js, routes/*.js
  store/              fileStore.js, migrate.js, seed.js, demo.js
src/
  App.jsx             layout, dialogs, callbacks
  api/client.js       fetch wrapper, ApiError
  hooks/              useLiveData (SSE + refetch), useCoordination (plan, git, skills), useAiRuns
  components/         board, cards, dialogs, detail, plan/team/skills views, HUD
  styles/             theme.css tokens plus one file per area
scripts/smoke.mjs     end-to-end HTTP check against a real server
.kiro/specs/          requirements, design, tasks for the project
.kiro/skills/         agent playbooks shown read-only in the Skills view
docs/                 review notes and screenshots
```

Tests sit next to the code they cover (`*.test.js`, `*.test.jsx`, `*.property.test.js`).
