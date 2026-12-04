---
inclusion: always
---
# Product: AgentBus Mission Control

A single-user, local dashboard for coordinating a small team of AI agents: assign tasks, hand work
over with a note, plan dependent work in waves, record recovery for blocked work, and pass every
result through a human review gate.

## Rules that must not change

- **Review gate.** A task reaches `Done` only through an `Approved` verdict, given by a reviewer
  who is not the assignee. The status endpoint refuses `In Review -> Done`. Three rejections in a
  row set Needs Attention, which blocks verdicts until the user clears it.
- **Local only.** The API binds to 127.0.0.1 and rejects foreign Host and Origin headers. There is
  no login, so it must never listen on other interfaces or answer cross-site requests.
- **Explicit AI.** `Run AI` runs only when the user clicks it, one run per task, in OpenCode's
  read-only `plan` agent. Nothing runs a skill or the model automatically.
- **No destructive Git.** The app reads Git status from files; it never runs Git, never creates or
  deletes worktrees, and never changes repository configuration.
- **Data safety.** All state is one JSON file written atomically. A file that fails to load is
  never overwritten. Schema changes need a deterministic migration with a backup.

## Users and tone

One person at their own machine, often demoing to others. UI text is short, plain English.
