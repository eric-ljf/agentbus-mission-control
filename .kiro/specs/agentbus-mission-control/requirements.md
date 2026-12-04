# Requirements Document

## Introduction

AgentBus Mission Control is a single-user, local web application that presents a team of independent AI agents in one dark-themed mission-control dashboard. A user manages agents, creates tasks, assigns them, hands them off between agents with a context note, reviews finished work with an approve or reject verdict, and follows everything on an activity timeline. A simulation mode makes busy agents post progress and submit work for review so the board looks alive during demos. State persists in a local database and the app starts with one command.

## Glossary

- **Mission_Control**: The AgentBus Mission Control web application as a whole (frontend and local API).
- **Frontend**: The browser-based user interface of Mission_Control.
- **API**: The local Node-based HTTP service that Frontend uses to read and write data.
- **Store**: The local persistent data store (SQLite database or JSON file) managed by API.
- **Agent**: An AI team member with a name, role, capability tags and status.
- **Agent_Status**: One of `online`, `busy` or `offline`.
- **Agent_Registry**: The Frontend view and API resource that lists Agents.
- **Task**: A unit of work with a title, description, assignee, priority, status and created time.
- **Task_Status**: One of `Queued`, `In Progress`, `Blocked`, `In Review`, `Done`.
- **Status_Transition**: A change of a Task from a source Task_Status to a different target Task_Status.
- **Legal_Transition**: A Status_Transition permitted by the Transition_Table. Every Status_Transition that is not a Legal_Transition is an illegal transition.
- **Transition_Table**: The fixed set of permitted Status_Transitions defined in Requirement 4, listing for each source Task_Status the target Task_Status values to which a Task may move and the mechanism (status endpoint or Review_Gate) permitted for each.
- **Priority**: One of `Low`, `Medium`, `High`, `Critical`.
- **Task_Board**: The Frontend view showing Tasks grouped in columns by Task_Status.
- **Task_Card**: The visual representation of one Task on Task_Board.
- **Handoff**: A re-assignment of a Task from one Agent to a different Agent, accompanied by a Handoff_Note.
- **Handoff_Note**: A short text, 1 to 280 characters after trimming, describing context for the receiving Agent.
- **Reviewer**: The Agent named by the user to give a Verdict on a Task In Review. The seeded final reviewer is Rumi.
- **Verdict**: A review decision of `Approved` or `Rejected` with a Verdict_Comment.
- **Verdict_Comment**: Text attached to a Verdict. Required for `Rejected`, optional for `Approved`.
- **Review_Gate**: The Mission_Control behavior governing Verdicts on Tasks In Review.
- **Consecutive_Rejection_Count**: A per-Task non-negative integer counter that increments by one each time a `Rejected` Verdict is stored for the Task and resets to zero each time an `Approved` Verdict is stored for the Task or when Needs_Attention is cleared.
- **Needs_Attention**: A per-Task boolean flag set when the Task's Consecutive_Rejection_Count reaches 3. While set, the flag blocks further Verdicts on the Task until the user clears it.
- **Clear_Attention**: The user action that clears a Task's Needs_Attention flag, resets the Task's Consecutive_Rejection_Count to zero, and re-enables Verdicts on the Task.
- **Activity_Event**: A recorded entry with type, timestamp, related Task (if any), related Agent (if any) and summary. Types: `task_created`, `task_updated`, `task_deleted`, `assigned`, `handoff`, `status_changed`, `verdict`, `progress_note`.
- **Activity_Timeline**: The Frontend chronological feed of Activity_Events.
- **Task_History**: The ordered list of Activity_Events and comments belonging to one Task.
- **Task_Detail_View**: The Frontend view showing a Task and its Task_History.
- **Progress_Note**: A text comment posted to a Task by an Agent or the user.
- **Simulator**: The component that generates automated Agent activity.
- **Simulate_Toggle**: The Frontend control that turns Simulator on or off.
- **Demo_Agents**: The four seeded Agents: Rumi, Hermes, Antigravity and Lin.
- **Dependency**: A persisted edge recording that a Task (the dependent) must wait until another Task (the prerequisite) has Task_Status `Done`.
- **Dependency_Cycle**: A closed chain of Dependencies in which a Task waits, directly or indirectly, for itself.
- **Eligible_Task**: A Task whose Task_Status is `Queued` and whose Needs_Attention flag is false.
- **Ready_Task**: An Eligible_Task whose prerequisite Dependencies all name Tasks with Task_Status `Done`.
- **Execution_Plan**: A read-only grouping of all unfinished Tasks (Task_Status other than `Done`) into Waves, with readiness and reasons. It is computed on request and never stored.
- **Wave**: The unfinished Tasks of an Execution_Plan that share one wave index. The index is zero when a Task has no unfinished prerequisite, and otherwise one more than the largest index among its unfinished prerequisites. No two Tasks in one Wave have a Dependency between them.
- **Wave_Checkpoint**: The verification gate of a Wave. It is satisfied only when every Task in the Wave has Task_Status `Done`.
- **Wave_Handoff**: The context of a Wave, made of the latest Handoff_Note of each prerequisite of the Wave's Tasks.
- **Execution_HUD**: The header strip summarizing the current Wave, Ready_Tasks, waiting Tasks, blocked Tasks and active Tasks.
- **Plan_View**: The Frontend view that renders the Execution_Plan.
- **Team_View**: The Frontend view that groups unfinished Tasks by assigned Agent.
- **Task_Phase**: The execution phase of a Task, one of `Planned`, `Executing`, `Verifying`, `Recovering`, `Reviewing` or `Completed`. It refines Task_Status and never replaces the Transition_Table.
- **Recovery_Record**: A stored entry for a Task describing the failure, the attempted action, the nextAction and the safe next action.
- **Handoff_Context**: A snapshot stored with a Handoff that lists the unmet prerequisite Dependencies and the latest Recovery_Record of the Task at handoff time.
- **Coordination_Timeline**: The Task-scoped list of Activity_Events for one Task.
- **Coordination_Event_Type**: An additional Activity_Event type introduced by this enhancement: `dependency_added`, `dependency_removed`, `phase_changed`, `recovery_recorded` or `worktree_updated`.
- **Worktree_Metadata**: Optional text `path` and `branch` values recorded on a Task to describe a Git worktree. Recording it never changes Git.
- **Git_Status**: The read-only result of checking whether the project lies inside a Git repository, with state `available` or `unavailable`.
- **Skill**: A project-scoped playbook file at `.kiro/skills/<skill-name>/SKILL.md`.
- **Skill_Inventory**: The read-only list of Skills shown in the Frontend.
- **Schema_Version**: The integer `version` field of the Store document.
- **Migration**: The deterministic conversion of a Store document from Schema_Version 1 to Schema_Version 2.
- **Mutator**: The serialized Store mutation path that clones state, applies a domain function, persists the result and then swaps the in-memory state.


## Requirements

### Requirement 1: Agent Registry

**User Story:** As a user, I want to see all my agents with their roles and live status, so that I know who is available to take work.

#### Acceptance Criteria

1. WHEN the user opens the agent list, THE Frontend SHALL display, for each Agent, the name, role, capability tags and Agent_Status, and SHALL display an empty-state message indicating that no Agents exist if Store contains zero Agents.
2. WHEN Mission_Control starts and Store contains no Agents, THE Mission_Control SHALL seed Store with exactly four Demo_Agents: Rumi (coordinator and final reviewer, `online`), Hermes (verifier, `online`), Antigravity (builder and researcher, `busy`) and Lin (scout, `offline`).
3. WHEN the user changes the Agent_Status of an Agent to `online`, `busy` or `offline`, THE API SHALL persist the new Agent_Status before returning a success response, and THE Frontend SHALL display the new Agent_Status within 1 second of the user's change.
4. THE Frontend SHALL render each of the three Agent_Status values (`online`, `busy`, `offline`) with a distinct color and a distinct text label.
5. WHEN Mission_Control restarts and Store contains one or more Agents, THE Mission_Control SHALL retain all existing Agents with their stored Agent_Status values and SHALL NOT seed Demo_Agents.
6. IF an Agent_Status value outside `online`, `busy` and `offline` is submitted, THEN THE API SHALL reject the request with an error response indicating that the Agent_Status is invalid, leave the stored Agent_Status unchanged, and THE Frontend SHALL continue to display the previous Agent_Status.
7. IF persisting an Agent_Status change fails, THEN THE API SHALL return an error response indicating that the change was not saved, leave the stored Agent_Status unchanged, and THE Frontend SHALL display an error message and continue to display the previous Agent_Status.
8. IF the user changes the Agent_Status of an Agent that does not exist in Store, THEN THE API SHALL reject the request with an error response indicating that the Agent was not found and leave Store unchanged.

### Requirement 2: Task Board Display

**User Story:** As a user, I want a board of task columns, so that I can see the state of all work at a glance.

#### Acceptance Criteria

1. THE Task_Board SHALL display exactly five columns, ordered left to right as: Queued, In Progress, Blocked, In Review, Done.
2. THE Task_Card SHALL display the title, description, assignee name, Priority and created time of its Task.
3. THE Task_Board SHALL place each Task in the single column matching its Task_Status.
4. THE Task_Board SHALL display the count of Tasks in the header of each column as a non-negative integer equal to the number of Task_Cards in that column.
5. IF a Task has no assignee, THEN THE Task_Card SHALL display the label "Unassigned" in place of the assignee name.
6. WHEN a Task is created, updated, moved or deleted, THE Task_Board SHALL reflect the change, including the affected column's Task count, within 1 second without a manual page reload.
7. IF a column contains no Tasks, THEN THE Task_Board SHALL display the column with a count of 0 and no Task_Cards.
8. IF a Task's description exceeds the space available on its Task_Card, THEN THE Task_Card SHALL truncate the displayed description and indicate that it is truncated, without altering the stored description.
9. IF the Task_Board fails to load Tasks, THEN THE Task_Board SHALL display an error indication stating that loading failed and SHALL retain the five column headers.

### Requirement 3: Task Create, Edit and Delete

**User Story:** As a user, I want to create, edit and delete tasks, so that I can keep the board accurate.

#### Acceptance Criteria

1. WHEN the user submits a new Task with a title of 1 to 120 characters after trimming leading and trailing whitespace, THE API SHALL create the Task with Task_Status `Queued`, record the created time, record a `task_created` Activity_Event, and return the created Task to the caller within 500 milliseconds.
2. THE Frontend SHALL allow the user to set a description (0 to 2000 characters), a Priority and an optional initial assignee when creating a Task.
3. WHEN the user submits edits to the title, description or Priority of an existing Task and the edited values are valid, THE API SHALL persist the changes, record a `task_updated` Activity_Event, and return the updated Task within 500 milliseconds.
4. WHEN the user confirms deletion of an existing Task, THE API SHALL remove the Task from the Store, record a `task_deleted` Activity_Event, and return a success response within 500 milliseconds.
5. IF a Task is submitted for creation or edit with a title that is empty after trimming, a title longer than 120 characters, a description longer than 2000 characters, or a Priority that is not a defined Priority value, THEN THE API SHALL reject the request with a validation error identifying the invalid field, leave the Store unchanged, and record no Activity_Event.
6. WHEN the user selects delete on a Task, THE Frontend SHALL display a confirmation prompt and send no delete request until the user confirms.
7. WHEN the user cancels the delete confirmation prompt, THE Frontend SHALL close the prompt, send no delete request, and leave the Task displayed unchanged.
8. IF an edit or delete request references a Task that does not exist in the Store, THEN THE API SHALL reject the request with a not-found error, leave the Store unchanged, and record no Activity_Event.
9. WHEN a Task is deleted, THE Mission_Control SHALL retain all Activity_Events of that Task, including the `task_deleted` Activity_Event, in the Activity_Timeline.

### Requirement 4: Moving Tasks Between Columns

**User Story:** As a user, I want to drag tasks or use a menu to change their column, so that I can update progress quickly.

#### Transition Table

The status endpoint SHALL permit only the following Legal_Transitions. Every Status_Transition not listed below is an illegal transition and SHALL be rejected by the status endpoint with a conflict error.

| Source Task_Status | Permitted target Task_Status | Mechanism permitted |
| --- | --- | --- |
| Queued | In Progress | status endpoint |
| In Progress | Blocked | status endpoint |
| In Progress | In Review | status endpoint |
| Blocked | In Progress | status endpoint |
| In Review | Done | Review_Gate approve Verdict only (never the status endpoint) |
| In Review | In Progress | Review_Gate reject Verdict only (never the status endpoint) |
| Queued, In Progress, Blocked, In Review (any non-Done Task_Status) | Queued (requeue) | status endpoint |

Notes: `Queued → Done` is an illegal transition and SHALL be rejected with a conflict error. `In Review → Done` and `In Review → In Progress` submitted to the status endpoint remain rejected as specified in Acceptance Criterion 7 (Review_Gate required); this is consistent with the Transition_Table, which permits those two transitions only through the Review_Gate.

#### Acceptance Criteria

1. WHEN the user drops a Task_Card onto a column whose Task_Status differs from the Task's current Task_Status and the Status_Transition from the current Task_Status to that column's Task_Status is a Legal_Transition permitted via the status endpoint in the Transition_Table, THE API SHALL set the Task_Status to that column's value, persist the change, and record exactly one `status_changed` Activity_Event containing the previous and new Task_Status.
2. WHEN the user opens the menu on a Task_Card, THE Frontend SHALL list exactly the five Task_Status values and mark the current Task_Status as selected.
3. WHEN the user selects a Task_Status from the Task_Card menu that differs from the current Task_Status and the Status_Transition to that Task_Status is a Legal_Transition permitted via the status endpoint in the Transition_Table, THE API SHALL apply the same change, including the same Activity_Event, as a drag to that column.
4. WHEN the user drops a Task_Card onto its current column, or selects the current Task_Status from the menu, THE Frontend SHALL leave the Task_Status unchanged and THE API SHALL record no Activity_Event.
5. WHEN a Task is moved to `In Review`, THE Frontend SHALL prompt the user to select a Reviewer, with Rumi preselected as the default.
6. IF the user dismisses the Reviewer prompt without confirming, THEN THE Frontend SHALL cancel the move and keep the Task in its original column with its Task_Status unchanged.
7. IF the user moves a Task from `In Review` directly to `Done` using drag or menu, THEN THE Mission_Control SHALL NOT change the Task_Status, SHALL return the Task_Card to `In Review`, and SHALL present the Review_Gate requiring a Verdict.
8. IF a status change request fails, THEN THE Frontend SHALL return the Task_Card to its original column within 500 ms of receiving the failure, display an error message indicating the move failed, and THE API SHALL record no `status_changed` Activity_Event and leave the persisted Task_Status unchanged.
9. THE Task_Card SHALL provide keyboard-operable controls, reachable with the Tab key and activated with Enter or Space, that allow moving a Task to any of the five Task_Status values without a pointer device.
10. IF a status endpoint request submits a Status_Transition that is not a Legal_Transition permitted via the status endpoint in the Transition_Table, including `Queued → Done`, THEN THE API SHALL reject the request with a conflict error identifying the attempted source and target Task_Status, leave the persisted Task_Status unchanged, and record no `status_changed` Activity_Event.
11. WHEN a status endpoint request submits a requeue Status_Transition from any non-Done Task_Status to `Queued`, THE API SHALL set the Task_Status to `Queued`, persist the change, and record exactly one `status_changed` Activity_Event containing the previous and new Task_Status.
12. IF a status endpoint request submits a Status_Transition whose source Task_Status is `Done`, THEN THE API SHALL reject the request with a conflict error, leave the persisted Task_Status unchanged, and record no `status_changed` Activity_Event.
13. WHEN the status endpoint rejects an illegal transition with a conflict error, THE Frontend SHALL return the Task_Card to its original column within 500 milliseconds and display an error message indicating that the transition is not allowed.

### Requirement 5: Assignment and Handoffs

**User Story:** As a user, I want to assign tasks and hand them off with a context note, so that the next agent understands the situation.

#### Acceptance Criteria

1. WHEN the user assigns an unassigned Task to an existing Agent, THE API SHALL persist the assignee, record an `assigned` Activity_Event with timestamp, and return the updated Task.
2. WHEN the user re-assigns a Task from one Agent to a different Agent, THE API SHALL treat the change as a Handoff and require a Handoff_Note.
3. WHEN a Handoff is submitted with a valid Handoff_Note (1 to 280 characters after trimming leading and trailing whitespace), THE API SHALL atomically persist the new assignee, store the Handoff_Note with the previous assignee, new assignee and timestamp, and record a `handoff` Activity_Event.
4. IF a re-assignment is submitted with a missing or whitespace-only Handoff_Note, THEN THE API SHALL reject the request with a validation error indicating the Handoff_Note is required, leave the assignee unchanged, and store no Handoff or Activity_Event.
5. IF a Handoff_Note exceeds 280 characters after trimming leading and trailing whitespace, THEN THE API SHALL reject the request with a validation error indicating the length limit, leave the assignee unchanged, and store no Handoff or Activity_Event.
6. IF an assignment or re-assignment targets the Agent already assigned, THEN THE API SHALL reject the request with a validation error indicating the Agent is already assigned, leave the assignee unchanged, and store no Handoff or Activity_Event.
7. WHEN the user removes the assignee of a Task, THE API SHALL require a Handoff_Note (1 to 280 characters after trimming), set the Task to unassigned, store the Handoff_Note with the previous assignee and timestamp, and record a `handoff` Activity_Event with no receiving Agent.
8. IF an assignment, re-assignment or assignee removal targets a Task or Agent that does not exist, THEN THE API SHALL reject the request with a not-found error and leave all Tasks unchanged.
9. WHEN the Task_Detail_View is displayed, THE Task_Detail_View SHALL list every Handoff of the Task in ascending timestamp order, each showing previous assignee, new assignee (or an indication of no receiving Agent), Handoff_Note and timestamp.
10. WHEN the Task has no Handoffs, THE Task_Detail_View SHALL display an empty-state indication in place of the Handoff list.

### Requirement 6: Review Gate

**User Story:** As a reviewer, I want to approve or reject finished work with a comment, so that quality is checked before a task is done.

#### Acceptance Criteria

1. WHILE a Task has Task_Status `In Review`, THE Frontend SHALL display Approve and Reject controls on its Task_Card and Task_Detail_View.
2. WHILE a Task has a Task_Status other than `In Review`, THE Frontend SHALL hide the Approve and Reject controls on its Task_Card and Task_Detail_View.
3. WHEN a Reviewer approves a Task In Review, THE API SHALL set the Task_Status to `Done`, store the Verdict `Approved` with the optional Verdict_Comment (0 to 1000 characters), Reviewer and timestamp, and record a `verdict` Activity_Event, within 2 seconds.
4. WHEN a Reviewer rejects a Task In Review with a Verdict_Comment of 1 to 1000 characters containing at least one non-whitespace character, THE API SHALL set the Task_Status to `In Progress`, store the Verdict `Rejected` with the Verdict_Comment, Reviewer and timestamp, and record a `verdict` Activity_Event, within 2 seconds.
5. IF a rejection is submitted with an empty or whitespace-only Verdict_Comment, THEN THE API SHALL reject the request with a validation error indicating that a comment is required, leave the Task_Status unchanged, and store no Verdict and no Activity_Event.
6. IF a Verdict is submitted for a Task whose Task_Status is not `In Review`, THEN THE API SHALL reject the request with a validation error indicating that the Task is not In Review, leave the Task_Status unchanged, and store no Verdict and no Activity_Event.
7. IF a Verdict_Comment longer than 1000 characters is submitted, THEN THE API SHALL reject the request with a validation error indicating the maximum length, leave the Task_Status unchanged, and store no Verdict and no Activity_Event.
8. THE Task_Detail_View SHALL display all Verdicts of the Task in order of timestamp, newest first, each with Verdict, Verdict_Comment, Reviewer and timestamp.
9. THE Task_Card SHALL display the most recent Verdict of its Task, or no Verdict indicator if the Task has no Verdicts.
10. IF a Verdict is submitted whose Reviewer is the current assignee of the Task, THEN THE API SHALL reject the request with a validation error indicating that an Agent cannot review its own Task, leave the Task_Status unchanged, and store no Verdict and no Activity_Event, for both `Approved` and `Rejected` Verdicts.

### Requirement 7: Review Loop Cap

**User Story:** As a user, I want a task that keeps getting rejected to be flagged and paused, so that repeated failed reviews get my attention instead of looping forever.

#### Acceptance Criteria

1. WHEN the API stores a `Rejected` Verdict for a Task, THE API SHALL increment that Task's Consecutive_Rejection_Count by one and persist the new value before returning a success response.
2. WHEN the API stores an `Approved` Verdict for a Task, THE API SHALL reset that Task's Consecutive_Rejection_Count to zero and persist the reset value before returning a success response.
3. WHEN storing a `Rejected` Verdict causes a Task's Consecutive_Rejection_Count to reach 3 with no `Approved` Verdict recorded since the count was last zero, THE API SHALL set that Task's Needs_Attention flag to true and persist the flag before returning a success response.
4. WHILE a Task's Needs_Attention flag is true, THE Frontend SHALL display a Needs_Attention indicator on the Task's Task_Card and on the Task's Task_Detail_View.
5. IF a Verdict is submitted for a Task whose Needs_Attention flag is true, THEN THE API SHALL reject the request with a conflict error indicating that the Task needs attention, leave the Task_Status unchanged, and store no Verdict and no Activity_Event.
6. WHILE a Task's Needs_Attention flag is true, THE Frontend SHALL provide a Clear_Attention control on the Task's Task_Card or Task_Detail_View.
7. WHEN the user performs Clear_Attention on a Task, THE API SHALL set that Task's Needs_Attention flag to false, reset that Task's Consecutive_Rejection_Count to zero, persist both changes before returning a success response, and thereafter accept Verdicts on that Task subject to all other Review_Gate rules.
8. IF a Clear_Attention request references a Task that does not exist in the Store, THEN THE API SHALL reject the request with a not-found error and leave the Store unchanged.
9. THE Store SHALL persist each Task's Consecutive_Rejection_Count and Needs_Attention flag so that both values are restored to their last persisted values after a restart.

### Requirement 8: Activity Timeline

**User Story:** As a user, I want a chronological feed of everything that happens, so that I can audit what the team did.

#### Acceptance Criteria

1. WHEN a Task is created, a Task is assigned, a Handoff occurs, a Task_Status changes, or a Verdict is given, THE API SHALL record exactly one Activity_Event per occurrence, containing the event type, a summary of at most 200 characters, the related Task identifier, the related Agent identifier (where an Agent is involved), and a timestamp with millisecond precision.
2. IF recording an Activity_Event fails, THEN THE API SHALL return an error response indicating the event was not recorded, and SHALL leave no partial Activity_Event stored.
3. THE Activity_Timeline SHALL list Activity_Events in reverse chronological order by timestamp, with the newest first, and SHALL order Activity_Events with identical timestamps by recording order, with the most recently recorded first.
4. THE Activity_Timeline SHALL display for each Activity_Event the type, summary, related Task title, related Agent name and timestamp.
5. WHEN a new Activity_Event is recorded, THE Activity_Timeline SHALL display it at the top of the list within 2 seconds of recording, without a manual page reload, provided the active filters match the event.
6. THE Activity_Timeline SHALL allow filtering by Activity_Event type and by Agent, and WHERE both filters are applied, THE Activity_Timeline SHALL display only Activity_Events matching both.
7. IF no Activity_Events exist or none match the active filters, THEN THE Activity_Timeline SHALL display an empty-state message indicating that no events were found.
8. WHEN the user selects an Activity_Event whose related Task still exists, THE Frontend SHALL open the Task_Detail_View for that Task.
9. IF the user selects an Activity_Event whose related Task no longer exists, THEN THE Frontend SHALL remain on the Activity_Timeline and display a message indicating the Task is unavailable.
10. WHEN the Activity_Timeline contains more than 100 Activity_Events, THE Activity_Timeline SHALL initially load the 100 newest and SHALL load the next 100 older entries each time the user requests more, until all entries are loaded.
11. IF loading Activity_Events fails, THEN THE Activity_Timeline SHALL display an error message indicating the load failed, retain the entries already displayed, and offer a retry action.

### Requirement 9: Task Detail View and History

**User Story:** As a user, I want the full history of a task in one place, so that I can understand how it got to its current state.

#### Acceptance Criteria

1. WHEN the user selects a Task_Card, THE Frontend SHALL open the Task_Detail_View for that Task within 500 milliseconds.
2. THE Task_Detail_View SHALL display the title, description, assignee, Priority, Task_Status and created time of the Task.
3. IF the Task has no assignee or no description, THEN THE Task_Detail_View SHALL display an empty-value indicator in place of the missing field and SHALL continue to display all other fields.
4. THE Task_Detail_View SHALL display Task_History entries for assignments, Handoffs, status changes, Verdicts and Progress_Notes in ascending order of creation time, with the oldest entry first.
5. IF two Task_History entries have identical creation times, THEN THE Task_Detail_View SHALL order them by the order in which they were recorded.
6. IF the Task has no Task_History entries, THEN THE Task_Detail_View SHALL display a message indicating that no history exists.
7. WHEN the user submits a Progress_Note of 1 to 1000 characters after trimming leading and trailing whitespace, THE API SHALL attach it to the Task, record a `progress_note` Activity_Event, and return a success response.
8. WHEN a Progress_Note is successfully recorded, THE Task_Detail_View SHALL show the new entry in Task_History within 2 seconds without requiring the user to reload the page.
9. IF a Progress_Note is empty after trimming or longer than 1000 characters after trimming, THEN THE API SHALL reject the request with a validation error indicating the length constraint, and SHALL NOT attach the note or record an Activity_Event.
10. IF the Progress_Note request fails for a reason other than validation, THEN THE Task_Detail_View SHALL display an error message and SHALL retain the text the user entered.
11. THE Task_Detail_View SHALL display the author of each Task_History entry as the Agent name when an Agent created the entry, and as "User" when the user created it.

### Requirement 10: Simulated Agent Activity

**User Story:** As a presenter, I want a simulate toggle, so that the board feels alive during a demo.

#### Acceptance Criteria

1. THE Frontend SHALL provide a Simulate_Toggle that defaults to off at first startup when no persisted Simulate_Toggle state exists.
2. WHILE Simulate_Toggle is on, THE Simulator SHALL, at an interval randomly chosen between 3 and 8 seconds inclusive, select one Agent with Agent_Status `busy` that has at least one Task In Progress and post exactly one Progress_Note, between 1 and 280 characters in length, to one of that Agent's In Progress Tasks per interval.
3. WHILE Simulate_Toggle is on, THE Simulator SHALL move a selected busy Agent's In Progress Task to `In Review` with a probability of 15 percent per generated activity, and record exactly one `status_changed` Activity_Event per such transition.
4. WHILE Simulate_Toggle is on and no Agent with Agent_Status `busy` has a Task In Progress, THE Simulator SHALL generate no Progress_Note and perform no status change until the next interval.
5. WHEN Simulate_Toggle is turned off, THE Simulator SHALL stop generating any new Progress_Note or status change within 1 second.
6. THE Simulator SHALL author every generated Progress_Note and status change with the acting Agent as the author and SHALL NOT attribute any generated activity to "User".
7. WHILE the Simulator is running, THE Frontend SHALL display a visible indicator that remains shown until the Simulator stops.
8. WHEN the Simulate_Toggle state changes, THE Mission_Control SHALL persist the new Simulate_Toggle state so that the toggle is restored to its last persisted value after a restart.
9. THE Simulator SHALL NOT issue Verdicts or Handoffs.
10. IF a selected Agent's targeted Task is no longer In Progress at the moment of posting, THEN THE Simulator SHALL skip that activity, generate no Progress_Note or status change for it, and leave all Task states unchanged.

### Requirement 11: Local Persistence

**User Story:** As a user, I want my data to survive restarts, so that I do not lose my board.

#### Acceptance Criteria

1. THE Store SHALL persist Agents, Tasks (including each Task's Consecutive_Rejection_Count and Needs_Attention flag), Handoffs, Verdicts, Progress_Notes, Activity_Events and Simulate_Toggle state in a single local SQLite database file or a single local JSON file located within the project directory.
2. WHEN a create, update or delete operation on any persisted entity completes successfully, THE Store SHALL have written the change to the local file before THE API returns a success response.
3. WHEN Mission_Control restarts, THE Mission_Control SHALL restore all persisted Agents, Tasks, Handoffs, Verdicts, Progress_Notes, Activity_Events and Simulate_Toggle state with zero records lost, zero records altered and zero records duplicated, within 5 seconds of process start for a Store containing up to 10,000 records.
4. THE Mission_Control SHALL operate without login, account creation or network access to external services.
5. IF a write to Store fails, THEN THE API SHALL return an error response indicating that the data was not saved, leave all previously persisted data unchanged, and leave the in-memory state consistent with the persisted data.
6. IF the Store file is missing at startup, THEN THE Mission_Control SHALL create a new Store, seed the Demo_Agents, and start with zero Tasks.
7. IF the Store file exists at startup but cannot be read or is corrupted, THEN THE Mission_Control SHALL report an error indicating the Store could not be loaded, leave the existing file unmodified, and not seed or overwrite data.
8. WHERE a reset option is provided, WHEN the user confirms the reset, THE Mission_Control SHALL restore Store to the seeded Demo_Agents with zero Tasks, Handoffs, Verdicts, Progress_Notes and Activity_Events.
9. WHERE a reset option is provided, IF the user cancels the confirmation, THEN THE Mission_Control SHALL leave all persisted data unchanged.
10. FOR ALL Tasks written to Store, reading the Task back after a restart SHALL produce a Task whose every field value is equal to the value written (round-trip property).

### Requirement 12: User Interface

**User Story:** As a user, I want a clean dark mission-control look, so that the dashboard is comfortable and readable.

#### Acceptance Criteria

1. THE Frontend SHALL render every view with a dark color theme in which the page background has a relative luminance of at most 0.10 (WCAG definition) and no view uses a white or light-gray (relative luminance above 0.50) page background.
2. WHILE the viewport width is 1280 pixels or greater, THE Frontend SHALL show Agent_Registry and Task_Board simultaneously on the main screen without page navigation or horizontal scrolling, and SHALL show the Activity_Timeline in the side pane, either visible or one tab away (the side pane's Activity tab) while a Task_Detail_View is open. (Changed 2026-12-04, layout redesign.)
3. THE Frontend SHALL maintain a contrast ratio of at least 4.5:1 between body text (text smaller than 18 pixels regular or 14 pixels bold) and its background, and at least 3:1 for larger text.
4. WHEN an interactive control (button, link, input, select or other focusable element) receives keyboard focus, THE Frontend SHALL display a focus indicator of at least 2 pixels in thickness with a contrast ratio of at least 3:1 against adjacent colors.
5. THE Frontend SHALL display each Priority value as a text label together with a color that is distinct from the colors of every other Priority value, so that Priority is identifiable without relying on color alone.
6. IF the API is unreachable, THEN THE Frontend SHALL display a connection-lost banner within 5 seconds of detecting the failure, retry the connection every 5 seconds, keep previously loaded data visible, and remove the banner within 5 seconds after a retry succeeds.
7. IF an API request returns a validation error, THEN THE Frontend SHALL display the error message adjacent to the related input, preserve the values the user entered, and keep the error visible until the user edits that input or resubmits.
8. IF a validation error cannot be mapped to a specific input, THEN THE Frontend SHALL display the error message at the top of the form and preserve the values the user entered.

### Requirement 13: Run, Packaging and Documentation

**User Story:** As a developer, I want to run the app with one command and follow a README, so that I can demo it quickly.

#### Acceptance Criteria

1. WHEN the user runs `npm install` followed by `npm run dev` in the project root, THE Mission_Control SHALL start both the API and the Frontend within 30 seconds and print the Frontend URL to the console.
2. THE Mission_Control SHALL use React with Vite for the Frontend and Node.js for the API.
3. THE Mission_Control SHALL limit direct runtime dependencies (the `dependencies` entries in package.json, excluding development-only tooling) to packages required for the API server, the Store, the Frontend framework and drag-and-drop.
4. THE Mission_Control SHALL include a README that documents prerequisites (including the required Node.js version), install steps, the `npm run dev` command, the project structure and the Store file location.
5. THE Mission_Control SHALL include in the README a demo script of 1 to 10 numbered steps covering Agent_Registry, task creation, assignment, Handoff, review Approve and Reject, Activity_Timeline and Simulate_Toggle.
6. IF the default port of the API or the Frontend is already in use, THEN THE Mission_Control SHALL print an error message naming the port in use, exit with a non-zero exit code within 10 seconds, and leave the existing Store file contents unchanged.
7. IF `npm run dev` fails to start the API or the Frontend for a reason other than a port conflict, THEN THE Mission_Control SHALL print an error message identifying the failed component (API or Frontend) and exit with a non-zero exit code.

### Requirement 14: Task Dependencies

**User Story:** As a user, I want to declare that one task waits for another, so that agents do not start work before its prerequisites are finished.

#### Acceptance Criteria

1. WHEN the user adds a Dependency from a Task to a different existing Task, THE API SHALL persist the Dependency, record a `dependency_added` Activity_Event, and return the Dependency within 500 milliseconds.
2. WHEN the user removes an existing Dependency, THE API SHALL delete that Dependency from Store, record a `dependency_removed` Activity_Event, and return a success response within 500 milliseconds.
3. IF a Dependency request names a Task or a Dependency that does not exist in Store, THEN THE API SHALL reject the request with a not-found error, leave Store unchanged, and record no Activity_Event.
4. IF a Dependency is requested for a Task whose Task_Status is `Done`, or for a prerequisite that the Task already has, THEN THE API SHALL reject the request with a conflict error with reason `task_done` or `dependency_exists` respectively, leave Store unchanged, and record no Activity_Event.
5. IF a Dependency is requested from a Task to itself, THEN THE API SHALL reject the request with a validation error identifying the field `dependsOnTaskId` and reason `dependency_self`, leave Store unchanged, and record no Activity_Event.
6. WHEN a Task is deleted, THE API SHALL remove every Dependency that references the deleted Task in the same state transition that records the `task_deleted` Activity_Event.
7. THE Store SHALL persist each Dependency with its dependent Task identifier, prerequisite Task identifier, timestamp and sequence number, so that every Dependency is restored unchanged after a restart.

### Requirement 15: Dependency Cycle Rejection

**User Story:** As a user, I want circular dependencies rejected with a clear message, so that no group of tasks waits forever on itself.

#### Acceptance Criteria

1. IF a Dependency would create a Dependency_Cycle, THEN THE API SHALL reject the request with a validation error with reason `dependency_cycle` and a `cycle` list of Task identifiers in path order, leave Store unchanged, and record no Activity_Event.
2. THE API SHALL include in every `dependency_cycle` error message the titles of the Tasks in the cycle joined by " -> " and ending with the first title, so that the user can identify the loop.
3. WHEN a Dependency is added, THE API SHALL check for a Dependency_Cycle against the stored Dependencies inside the same Mutator transition that persists the Dependency.
4. IF the stored Dependencies contain a Dependency_Cycle when the Execution_Plan is requested, THEN THE API SHALL return a conflict error with reason `dependency_cycle` and the `cycle` list, and SHALL NOT return a partial Execution_Plan.
5. WHEN the user removes a Dependency, THE API SHALL accept the removal even when the stored Dependencies contain a Dependency_Cycle, so that the user can break the cycle.

### Requirement 16: Handoff Context

**User Story:** As a receiving agent, I want each handoff to carry the dependency and recovery context of the task, so that I can continue the work without rediscovering the situation.

#### Acceptance Criteria

1. WHEN a Handoff is recorded, THE API SHALL store with the Handoff a Handoff_Context that lists each unmet prerequisite Dependency of the Task with its identifier, title and Task_Status, in the same atomic transition as the Handoff.
2. WHEN a Handoff is recorded and the Task has at least one Recovery_Record, THE API SHALL include the failure, nextAction and safeNextAction of the most recent Recovery_Record in the Handoff_Context.
3. WHEN a Handoff is recorded for a Task with no unmet prerequisite Dependency and no Recovery_Record, THE API SHALL store a Handoff_Context with an empty prerequisite list and a null recovery value.
4. THE Handoff_Note SHALL remain required and limited to 1 to 280 characters after trimming, as stated in Requirement 5, and THE Handoff_Context SHALL NOT replace it.
5. WHEN the Task_Detail_View lists a Handoff, THE Task_Detail_View SHALL display the Handoff_Context of that Handoff, showing the unmet prerequisite titles and the recovery safe next action, or "No dependency or recovery context" when both are empty.
6. WHERE a Handoff was stored before this enhancement and has no Handoff_Context, THE Task_Detail_View SHALL display "Context not recorded" in place of the Handoff_Context.

### Requirement 17: Recovery Workflow

**User Story:** As a user, I want to record what failed, what was tried and the safe next step for blocked or interrupted work, so that the recovery is auditable and the next agent knows what to do.

#### Acceptance Criteria

1. WHEN the user records a Recovery_Record for a Task whose Task_Status is `In Progress` or `Blocked`, THE API SHALL store the Recovery_Record with a failure description (1 to 500 characters after trimming), an attempted action (1 to 500 characters after trimming), a nextAction of `retry`, `reassign`, `requeue`, `await_dependency` or `escalate`, and a safeNextAction (1 to 280 characters after trimming), record a `recovery_recorded` Activity_Event, and return the Recovery_Record.
2. THE API SHALL leave the Task_Status, the assignee and every Verdict unchanged when it stores a Recovery_Record.
3. IF a Recovery_Record request has an empty or over-length text field, or a nextAction outside the five listed values, THEN THE API SHALL reject the request with a validation error naming the invalid field, leave Store unchanged, and record no Activity_Event.
4. IF a Recovery_Record is requested for a Task whose Task_Status is `Queued`, `In Review` or `Done`, THEN THE API SHALL reject the request with a conflict error with reason `not_recoverable`, leave Store unchanged, and record no Activity_Event.
5. WHEN a Recovery_Record is stored for a Task with Task_Status `In Progress`, THE API SHALL set the Task_Phase to `Recovering` in the same transition, and the `recovery_recorded` Activity_Event SHALL carry the previous and new Task_Phase in its meta.
6. WHEN the Task_Detail_View is displayed for a Task with Task_Status `In Progress` or `Blocked`, THE Task_Detail_View SHALL show a recovery form offering the five nextAction values and a list of prior Recovery_Records, newest first.
7. WHILE a Task has Task_Phase `Recovering`, THE Task_Card SHALL display a "Recovering" label.

### Requirement 18: Task Coordination Timeline

**User Story:** As a user, I want one timeline per task that shows dependencies, handoffs, recovery, phases and review decisions, so that I can audit the full coordination history of that task.

#### Acceptance Criteria

1. WHEN the Task_Detail_View is displayed, THE Task_Detail_View SHALL show the Coordination_Timeline of that Task, listing its Activity_Events in ascending timestamp order, with identical timestamps ordered by recording order.
2. THE Coordination_Timeline SHALL include the event types `task_created`, `task_updated`, `assigned`, `handoff`, `status_changed`, `verdict` and `progress_note`, and the Coordination_Event_Types `dependency_added`, `dependency_removed`, `phase_changed`, `recovery_recorded` and `worktree_updated`.
3. THE API SHALL serve the Coordination_Timeline from `GET /api/tasks/:id/timeline` by reading the Activity_Events stored in Store, and THE API SHALL NOT maintain a separate audit log.
4. IF `GET /api/tasks/:id/timeline` names a Task that no longer exists and no Activity_Event references it, THEN THE API SHALL return a not-found error. IF the Task no longer exists but Activity_Events reference it, THEN THE API SHALL return those events with `taskExists` set to false.
5. THE API SHALL record exactly one Activity_Event for each occurrence of a Coordination_Event_Type, under the same rules as Requirement 8.1.
6. WHEN a Coordination_Event_Type is recorded for the Task shown in the Task_Detail_View, THE Task_Detail_View SHALL show the new entry in the Coordination_Timeline within 2 seconds without a page reload.

### Requirement 19: Dependency-Aware Execution Plan

**User Story:** As a coordinator, I want a deterministic plan that groups unfinished tasks into waves of parallel work, so that I know what can start now and what is waiting.

#### Acceptance Criteria

1. THE API SHALL compute the Execution_Plan from the current Store contents on each request and SHALL NOT persist the Execution_Plan.
2. WHEN the Execution_Plan is computed, THE API SHALL assign each unfinished Task a Wave index of zero when all of its prerequisite Dependencies name Tasks with Task_Status `Done`, and otherwise one more than the largest Wave index among its unfinished prerequisites.
3. WHEN the Execution_Plan is computed, THE API SHALL order the Tasks of each Wave by ascending `createdAt` and then by ascending Task identifier, so that the same Store contents always produce the same plan.
4. THE API SHALL classify a Task as ready if and only if the Task is an Eligible_Task and every prerequisite Dependency names a Task with Task_Status `Done`.
5. WHILE a Task is not a Ready_Task and has Task_Status `Queued`, THE API SHALL classify the Task as waiting and report a reason that names each unfinished prerequisite Task with its Task_Status, or the reason `needs_attention` when the Task has no unfinished prerequisite and its Needs_Attention flag is true.
6. THE API SHALL report every ready Task of Wave 0 as able to run in parallel with the other ready Tasks of Wave 0.
7. WHEN the Execution_Plan is computed, THE API SHALL place no two Tasks with a Dependency between them in the same Wave.
8. THE API SHALL classify each Task with Task_Status `In Progress` or `In Review` as active, each Task with Task_Status `Blocked` as blocked, and report each active Task with its assignee name and Task_Phase.

### Requirement 20: Plan API and Plan View

**User Story:** As a coordinator, I want the plan visible in Mission Control, with the reason for every waiting task and the handoff and checkpoint for every wave, so that I can run the work wave by wave.

#### Acceptance Criteria

1. THE API SHALL serve the Execution_Plan from `GET /api/plan`, with for each Wave its Tasks, their readiness classification, reasons, assignee names and Task_Phase.
2. THE Plan_View SHALL display the Waves in ascending index order, show the ready Tasks of Wave 0 as one parallel group, and show each waiting Task with its reason.
3. THE API SHALL include in each Wave a Wave_Handoff built from the latest Handoff_Note of each prerequisite of the Tasks in that Wave, and SHALL state "no handoff note" for a prerequisite that has no Handoff.
4. THE API SHALL include in each Wave a Wave_Checkpoint with status `blocked` while any Task in the Wave has Task_Status `Blocked` or has its Needs_Attention flag set, and with status `pending` otherwise.
5. WHEN the Plan_View displays a Wave, THE Plan_View SHALL display the Wave_Handoff and the Wave_Checkpoint of that Wave beside its Tasks.
6. IF the Execution_Plan contains no unfinished Task, THEN THE Plan_View SHALL display a message stating that there are no open waves.
7. IF `GET /api/plan` returns a conflict error with reason `dependency_cycle`, THEN THE Plan_View SHALL display the cycle named in the error and SHALL display no waves.
8. WHEN a Dependency is added or removed, or a Task_Status changes, THE Plan_View SHALL show the refreshed Execution_Plan within 2 seconds without a page reload, using the existing `tasks` change signal.

### Requirement 21: Plan and Team Entry Points

**User Story:** As a user, I want visible Plan and Team entry points, so that I can reach the coordination views from the main screen.

#### Acceptance Criteria

1. THE Frontend SHALL display a Plan entry point in the application header that opens the Plan_View.
2. THE Frontend SHALL display a Team entry point in the application header that opens the Team_View.
3. WHEN the user opens the Team_View, THE Team_View SHALL list each Agent with its assigned unfinished Tasks, their Task_Status and Task_Phase, and SHALL display "No open tasks" for an Agent with none.
4. WHEN the user opens the Plan_View, the Team_View or the Skill inventory, THE Frontend SHALL show it in the workspace in place of the Task_Board, SHALL keep the Execution_HUD, the Agent_Registry and the side pane visible, and SHALL offer a Board control that brings the Task_Board back. Opening a Task from the Plan_View or the Team_View SHALL show its Task_Detail_View in the side pane without closing the open view. (Changed 2026-12-04, layout redesign.)
5. WHEN the user closes the Plan_View or the Team_View, THE Frontend SHALL restore the previous panel content without changing any Task.

### Requirement 22: Execution HUD

**User Story:** As a coordinator, I want a compact execution summary, so that I can see the current wave, ready and blocked work, and the agents working now.

#### Acceptance Criteria

1. THE Frontend SHALL display an Execution_HUD in the header area showing the index of the current Wave, and the counts of Ready_Tasks, waiting Tasks, blocked Tasks and active Tasks.
2. THE Execution_HUD SHALL list each active Task with its assignee name, or "Unassigned", and its Task_Phase.
3. WHERE an active Task has an unfinished prerequisite Dependency, THE Execution_HUD SHALL flag that Task as started before its dependencies completed.
4. IF the Store contains no unfinished Task, THEN THE Execution_HUD SHALL display "No open work" and zero counts.
5. IF `GET /api/plan` returns a conflict error, THEN THE Execution_HUD SHALL display the cycle error while the other Frontend views remain usable.
6. WHEN the Execution_Plan changes, THE Execution_HUD SHALL refresh within 2 seconds without a page reload.

### Requirement 23: Task Execution Phase Model

**User Story:** As a coordinator, I want an explicit execution phase on each task that refines its status, so that the work stage is visible without weakening the status rules.

#### Acceptance Criteria

1. THE Task SHALL carry exactly one Task_Phase from the set `Planned`, `Executing`, `Verifying`, `Recovering`, `Reviewing` and `Completed`.
2. THE API SHALL permit only these Task_Phase values for each Task_Status: `Queued` permits `Planned`; `In Progress` permits `Executing`, `Verifying` and `Recovering`; `Blocked` permits `Recovering`; `In Review` permits `Reviewing`; and `Done` permits `Completed`.
3. WHEN a Task_Status changes, THE API SHALL set the Task_Phase to the default for the new Task_Status (`Planned`, `Executing`, `Recovering`, `Reviewing` or `Completed` respectively) in the same state transition, and SHALL NOT record a separate `phase_changed` Activity_Event for that change.
4. WHEN the user sets the Task_Phase of a Task with Task_Status `In Progress` to a value different from its current Task_Phase, THE API SHALL persist the new Task_Phase and record a `phase_changed` Activity_Event whose meta carries the previous and new Task_Phase.
5. IF a Task_Phase request names a value that the Task_Status does not permit, THEN THE API SHALL reject the request with a conflict error with reason `phase_status_mismatch`, leave Store unchanged, and record no Activity_Event.
6. THE Task_Phase SHALL NOT alter any Status_Transition, and THE Transition_Table of Requirement 4 SHALL remain the only authority for Task_Status changes.
7. WHEN the Task_Detail_View is displayed, THE Task_Detail_View SHALL show the current Task_Phase with its label and the Task_Phase values permitted for the current Task_Status.

### Requirement 24: Worktree Metadata and Git Status

**User Story:** As a developer, I want to record which Git worktree and branch a task uses, and see clearly when Git cannot be read, so that the rest of the workflow still works outside a Git repository.

#### Acceptance Criteria

1. WHERE the user records Worktree_Metadata for a Task, THE API SHALL store a `path` of 1 to 260 characters without control characters and a `branch` of 1 to 120 characters that contains only letters, digits, `.`, `_`, `/` and `-`, does not contain `..`, and does not start with `-`, record a `worktree_updated` Activity_Event, and return the updated Task.
2. IF Worktree_Metadata is submitted with an invalid path or branch, THEN THE API SHALL reject the request with a validation error naming the invalid field, leave Store unchanged, and record no Activity_Event.
3. WHEN the user clears the Worktree_Metadata of a Task, THE API SHALL set the Task's worktree to not configured, record a `worktree_updated` Activity_Event, and SHALL NOT delete any directory, file or Git reference.
4. WHEN `GET /api/workspace/git` is requested, THE API SHALL report Git_Status `available` with the repository root and current branch when a `.git` entry exists in the project directory or an ancestor and its HEAD is readable, and SHALL report `unavailable` with a reason otherwise, using read-only file checks only.
5. IF Git_Status is `unavailable`, THEN THE Frontend SHALL display the Worktree_Metadata of each Task with the state "Git unavailable" and SHALL keep every other workflow feature usable.
6. WHEN a Task has no Worktree_Metadata, THE Task_Detail_View SHALL display the worktree state "not configured".
7. THE API SHALL NOT run any Git command that changes repository state, create a worktree, or change Git configuration.

### Requirement 25: Skill Inventory

**User Story:** As a user, I want to see the available playbooks and their intended use inside the app, without any control that runs them.

#### Acceptance Criteria

1. WHEN `GET /api/skills` is requested, THE API SHALL return each Skill found at `.kiro/skills/<skill-name>/SKILL.md` with its name, description, kind, mapped Task_Statuses, Task_Phases, Activity_Event types, Review_Gate and a validity flag.
2. THE API SHALL read Skill files only, and SHALL NOT create, write, rename or delete any file while it lists Skills.
3. IF a SKILL.md file has no frontmatter block or a `name` that differs from its folder name, THEN THE API SHALL list that Skill with `valid` set to false and a reason, and SHALL still return the other Skills.
4. IF the `.kiro/skills` directory does not exist, THEN THE API SHALL return an empty Skill_Inventory with `available` set to false.
5. THE Frontend SHALL display the Skill_Inventory as a read-only list showing each Skill's name, description, intended use and mapping, and SHALL NOT provide any control that executes a Skill.

### Requirement 26: Coordination Skill Files

**User Story:** As a user, I want the coordinate and swarm workflows written as project Skill files, so that an agent can follow them without hidden state.

#### Acceptance Criteria

1. THE Mission_Control SHALL include the Skill files `coordinate-agents`, `coordinate-task`, `coordinate-review`, `coordinate-recover` and `coordinate-setup`, each at `.kiro/skills/<skill-name>/SKILL.md`.
2. THE Mission_Control SHALL include the Skill files `swarm-planner` and `parallel-task`, each at `.kiro/skills/<skill-name>/SKILL.md`.
3. THE Skill file of each coordinate and swarm Skill SHALL state its inputs, outputs, stop conditions and verification steps in separately headed sections.
4. THE Skill file of each coordinate and swarm Skill SHALL map the Skill to its Task_Statuses, Task_Phases, Activity_Event types and Review_Gate in its frontmatter.

### Requirement 27: Playbook Skill Files

**User Story:** As a user, I want reusable playbooks for parallel dispatch, subagent work, worktrees, plan execution and verification, so that each stage of a task follows a known procedure.

#### Acceptance Criteria

1. THE Mission_Control SHALL include the Skill files `dispatching-parallel-agents`, `subagent-driven-development`, `using-git-worktrees`, `executing-plans` and `verification-before-completion`, each at `.kiro/skills/<skill-name>/SKILL.md`.
2. THE playbook Skill files SHALL be added alongside the coordinate and swarm Skill files, leaving those files unchanged.
3. THE playbook Skill files SHALL use the structure of Requirement 26.3 and 26.4, including the mapped Task_Statuses, Task_Phases, Activity_Event types and Review_Gate.
4. THE `verification-before-completion` Skill file SHALL state that a Task must have Task_Phase `Verifying` and a recorded verification Progress_Note before the Task is moved to `In Review`.

### Requirement 28: Store Schema Migration

**User Story:** As a user, I want my existing board to load after the upgrade with every record intact, so that the new fields never cost me data.

#### Acceptance Criteria

1. THE Store SHALL write Schema_Version 2 for every document it saves.
2. WHEN Mission_Control loads a Schema_Version 1 document, THE Migration SHALL add to each Task a Task_Phase derived from its Task_Status by Requirement 23.2 and 23.3 defaults and a worktree set to not configured, add to each Handoff a null Handoff_Context, and add empty `dependencies` and `recoveries` collections, leaving every existing record, identifier, timestamp and sequence number unchanged.
3. THE Migration SHALL be deterministic, so that migrating the same Schema_Version 1 document twice produces byte-identical JSON.
4. WHEN Mission_Control loads a Schema_Version 2 document, THE Mission_Control SHALL load it without rewriting the file.
5. WHEN a Migration runs, THE Mission_Control SHALL first write an unmodified copy of the original file to `data/agentbus.json.v1.bak`, or to the next unused name `data/agentbus.json.v1.bak.<N>`, and SHALL write the migrated document only after that copy has been written successfully.
6. IF writing the Migration backup or the migrated document fails, THEN THE Mission_Control SHALL report that the Store could not be loaded and leave the original file unmodified.
7. IF a Store document has a Schema_Version other than 1 or 2, THEN THE Mission_Control SHALL report that the Store could not be loaded and leave the file unmodified.
8. WHEN Mission_Control loads a Store that holds Agents, Tasks, Handoffs, Verdicts, Progress_Notes or Activity_Events from Schema_Version 1 or 2, THE Mission_Control SHALL preserve every one of those records with zero lost, altered or duplicated records.

### Requirement 29: Enhancement Guardrails

**User Story:** As a project owner, I want the coordination enhancement to keep existing behavior and safety limits, so that the upgrade adds capability without new risk.

#### Acceptance Criteria

1. THE Mission_Control SHALL preserve the behavior of Requirements 1 to 13 for agents, tasks, handoffs, review gates, activity events, the simulator, persistence, live updates and the responsive layout.
2. WHEN a state change introduced by this enhancement is requested, THE API SHALL apply the change through the Mutator and persist it before returning a success response.
3. WHEN a state change introduced by this enhancement is persisted, THE API SHALL send an SSE change signal of kind `tasks`, and SHALL also send kind `activity` when an Activity_Event was recorded.
4. THE Mission_Control SHALL add no external service, database, queue service, worker runtime or agent runtime, and SHALL add no runtime entry to the `dependencies` section of `package.json`. The opt-in Real AI run of Requirement 31 is the one exception: it starts an already installed local CLI on an explicit user click and adds no dependency.
5. THE Mission_Control SHALL NOT delete any project file or generated build output as part of this enhancement.
6. THE Mission_Control SHALL NOT enable automatic approvals, and SHALL NOT use a permission-bypass option, in any script, Skill file or documentation it adds.
7. THE Mission_Control SHALL NOT run any Git command that changes repository state.
8. THE Mission_Control SHALL write every Skill file and documentation text as original project text that uses workflow patterns only, and SHALL NOT copy source code or prose from third-party repositories.

### Requirement 30: Local-Only API

**User Story:** As the only user, I want the API to answer only my own machine and my own frontend, so that other machines and web pages cannot read or change my data or start AI runs.

#### Acceptance Criteria

1. THE API SHALL listen on the IPv4 loopback address `127.0.0.1` only.
2. IF a request carries a `Host` header whose host name is not `localhost`, `127.0.0.1` or `[::1]`, THEN THE API SHALL answer 403 with error code `forbidden` and change nothing.
3. IF a request carries an `Origin` header that is not an `http` or `https` origin on a loopback host, including the opaque origin `null`, THEN THE API SHALL answer 403 with error code `forbidden` and change nothing.
4. IF a request carries `Sec-Fetch-Site: cross-site`, THEN THE API SHALL answer 403 with error code `forbidden` and change nothing.
5. IF a Worktree_Metadata path starts with two slashes or backslashes (a network or device path), THEN THE API SHALL reject it with a validation error of reason `network_path`, and THE API SHALL NOT check the existence of such a path.

### Requirement 31: Real AI Run (Opt-In)

**User Story:** As a user, I want to run a real model on one task when I choose to, so that I can see real output without giving the model write access or letting it run on its own.

#### Acceptance Criteria

1. THE Frontend SHALL show a Run AI control only on an assigned Task in `In Progress`, and SHALL start a run only when the user activates it.
2. WHEN a run is requested, THE API SHALL start the local OpenCode CLI with the read-only `plan` agent, passing the prompt as a single argument that no shell parses.
3. WHILE a run is in progress for a Task, THE API SHALL refuse another run for that Task with a 409 conflict of reason `ai_run_in_progress`, and SHALL refuse runs beyond the configured total (default 1) with reason `ai_busy`.
4. IF a run exceeds its time limit (default 120 seconds), is cancelled by the user, or the client disconnects, THEN THE API SHALL end the CLI process and its child processes and SHALL leave the Task unchanged.
5. WHEN a run succeeds, THE API SHALL record the output (at most 900 characters, and a note within the 1000 character limit) as a Progress_Note by the assignee, set Task_Phase `Verifying`, and move the Task to `In Review` with a requested Reviewer, or else Rumi or another agent that is not `offline` and not the assignee. IF no such agent exists, THEN THE Task SHALL stay `In Progress` in phase `Verifying`.
6. IF the Task changed status or assignee while the model was running, THEN THE API SHALL discard the output with a 409 conflict of reason `ai_task_changed`.
7. WHILE a run is in progress, THE Frontend SHALL show the elapsed seconds and a Cancel control, SHALL disable Move, Edit, Handoff, Delete and dragging for that Task, and SHALL keep a failure message until the user dismisses it, also when the card moves to another column.
8. WHILE a run is in progress for a Task, THE Simulator SHALL NOT act on that Task.

### Requirement 32: Demo Scenario

**User Story:** As a presenter, I want to load a ready-made scenario, so that every view has meaningful content on first start.

#### Acceptance Criteria

1. WHEN `POST /api/demo` is called with `{ "confirm": true }`, THE API SHALL replace the Store contents with the seeded agents and a demo set of Tasks built through the domain operations, turn the Simulator off, and answer 201.
2. THE demo SHALL contain Tasks in all five Task_Status values, Dependencies forming three waves without a cycle, one handoff, one `Rejected` Verdict, and one Recovery_Record.
3. IF `confirm` is not `true`, THEN THE API SHALL answer a validation error of reason `confirmation_required` and change nothing.
4. WHILE the board has no Tasks, THE Frontend SHALL offer a "Load demo scenario" control.
