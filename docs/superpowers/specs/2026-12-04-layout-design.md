# Layout redesign (2026-12-04)

## Why

At 1280 px the old three-pane grid (190 | board | 290) left about 140 px per board column. Each card
carried 4 to 7 buttons, and the 290 px side pane stacked the task detail, every coordination panel
and the whole activity timeline. Plan, Team and Skills were squeezed into the same 290 px. The user
asked for the full re-layout (review item 17) and accepted changing Requirements 12.2 and 21.4.

## Goals

- Board columns of about 170 px or more at 1280 px; readable card titles.
- Plan, Team and Skills get the full workspace width, so waves can sit side by side.
- Task detail is readable without scrolling past every panel.
- Keyboard and screen-reader behaviour stays as good as before (Move menu, focus handling, labels).

Non-goals: new features, a router, a design system, new dependencies.
Anti-goals: hiding the review gate or the board actions behind more clicks than before for the
common path (move, approve, reject, run AI).

## Approaches

1. **Workspace views + inspector (chosen).** Header, HUD, a compact agent strip, then a workspace
   with view buttons Board / Plan / Team / Skills, and a right inspector with two tabs, Task and
   Activity. Gives the board about 880 px at 1280 px and the views the full width. Cost: Plan/Team
   replace the board instead of sitting next to it, and the timeline is one tab away while a task is
   open (spec change).
2. **Keep three panes, compress.** Agents as a 56 px rail, overflow menus on cards, collapsible
   detail sections. Keeps the spec, but the side pane stays 290 px and Plan stays cramped.
3. **Detail as a slide-over drawer.** Board full width, detail and views as overlays. Most room for
   the board, but overlays hide the board while you work on a task and add focus-trap complexity.

## Design (builder's calls marked "call")

- **Grid at >= 1280 px:** areas `agents inspector` / `workspace inspector`; columns
  `minmax(0, 1fr) 360px` (420 px at >= 1600 px). Below 1280 px: agents, workspace, inspector stacked.
- **Agent strip:** the registry becomes a row of compact cards (name, status badge, role, tags,
  status select), wrapping on narrow screens. Same component, same labels and errors.
- **Workspace views:** a "Views" button group with Board, Plan, Team, Skills (`aria-pressed`).
  Clicking the open view again returns to Board (as before). The HUD stays above everything.
- **Plan in the workspace:** waves laid out as columns (`auto-fit, minmax(300px, 1fr)`), so wave 0,
  1, 2 read left to right (call).
- **Team in the workspace:** one card per agent in a grid (call).
- **Inspector:** tabs Task and Activity (`role="tablist"`). Opening a task selects Task; closing the
  task returns to Activity. With no task selected, the Task tab is disabled and Activity shows.
- **Task detail:** summary fields, review/attention actions and the note form stay on top.
  Coordination panels (Phase, Dependencies, Worktree, Recovery) and records (Handoffs, Verdicts,
  History, Coordination timeline) become `<details>` sections. Dependencies and Verdicts open by
  default; Recovery opens by default when the task is Blocked (call).
- **Card:** keeps Move to, Approve/Reject, Run AI, Clear. Edit, Handoff and Delete move into a
  "More" menu (same keyboard behaviour as Move: Escape closes, outside click closes). Created time
  is shown in a short format (call).
- **Spec:** Requirement 12.2 becomes "Agent_Registry and Task_Board visible together; the
  Activity_Timeline is visible or one tab away in the side pane". Requirement 21.4 becomes "Plan and
  Team open in the workspace in place of the board; the HUD and the agents stay visible; returning to
  Board restores it". 21.5 unchanged.

## Left to the builder

Exact spacing, the order of sections inside the detail, and responsive breakpoints below 1280 px.
