---
inclusion: always
---
# Tech

- Node.js `^22.22.2 || ^24.15.0 || >=26` (see `engines` in package.json). ES modules throughout.
- Backend: Express 5, no database. `server/store/fileStore.js` serialises every mutation through one
  queue and writes the JSON file atomically (temp file, fsync, rename with retry).
- Frontend: React 19 + Vite 8, plain CSS with tokens in `src/styles/theme.css`, `@dnd-kit/core`
  for drag and drop (always paired with the keyboard Move menu).
- Live updates: one SSE stream (`/api/events/stream`) sends change signals (`tasks`, `activity`,
  `agents`, `simulator`); clients refetch. Signals in one event-loop turn are merged.
- Tests: Vitest 5 (`npm test`), Testing Library for components, supertest for the API, fast-check
  for property tests. `npm run smoke` starts the real server on a free port with a temp data file.
- Keep runtime dependencies to the current four. Pin exact versions.

## Conventions

- Domain functions in `server/domain/` are pure: `(state, ..., ctx) -> { state, events, result }`,
  work on a clone, and throw `DomainError` (`validation` | `not_found` | `conflict` with a `reason`).
- Routes call `store.run(op)` for every change and then `sse.broadcast(...)`.
- Every user-visible rule gets a test at the level it lives: domain unit or property test, API
  test for the error envelope, component test for the UI.
- Commands to run before finishing: `npm test`, `npm run build`, and `npm run smoke` for API changes.
