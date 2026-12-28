# task-board Specification

## Purpose

Kanban board per project: configurable stages (columns), task management, and keeping a task's kanban stage independent of its workspace's runtime state.

## Requirements

### Requirement: Configurable kanban stages (columns) per project

System SHALL allow defining an ordered set of stages (columns) per project; a new project SHALL receive a default kanban set (e.g. Todo, In Progress, In Review, Done).

#### Scenario: Default stages for a new project

- **WHEN** a new project is created
- **THEN** the system creates the default kanban stages in a fixed order

#### Scenario: Add, rename, and reorder stages

- **WHEN** the user adds a stage, renames it, or reorders it
- **THEN** the system saves the changes and reflects the new column structure on the board

#### Scenario: Delete a stage containing tasks

- **WHEN** the user deletes a stage that contains tasks
- **THEN** the system requires moving the tasks to another stage first, or blocks the deletion

### Requirement: Tasks on the board

System SHALL allow creating, editing, and deleting tasks with a title and description; a task MUST belong to exactly one stage.

#### Scenario: Create a task

- **WHEN** the user creates a task in a project
- **THEN** the system saves the task with a title and description, and assigns it to the specified (default: first) stage

#### Scenario: Move a task between stages

- **WHEN** the user moves a task to another stage (e.g. drag and drop)
- **THEN** the system updates the task's `stage_id` and preserves its position within the new column

### Requirement: Sorting tasks within a column

System SHALL allow sorting each column independently by modification date, creation date, or priority, ascending or descending; with no choice made, the manual order (`position`) SHALL apply. The choice SHALL be remembered in the browser.

#### Scenario: Choose a column's sorting

- **WHEN** the user picks a sort criterion in the column header
- **THEN** that column's tasks are ordered descending by the criterion, while other columns keep their own sorting
- **AND** the choice survives a page reload

#### Scenario: Move a card while the column is sorted

- **WHEN** the user drops a card from another column into a sorted column
- **THEN** the task changes its stage and the sorting decides where it appears
- **AND** reordering by hand within a sorted column leaves the manual order unchanged

#### Scenario: Modification date

- **WHEN** a task's title, description, priority, or stage changes
- **THEN** the system sets its modification date to the current time
- **AND** reordering within a column, or saving without an actual change, does not affect it

### Requirement: Decoupling stage from workspace runtime state

System SHALL treat a task's kanban stage (`stage_id`) and its workspace's runtime state as two independent axes; a change in agent state does NOT need to automatically change the task's stage.

#### Scenario: Agent changes state, stage stays put

- **WHEN** a task's workspace changes `runtime_status` (e.g. from running to waiting-for-input)
- **THEN** the task's kanban stage remains unchanged until the user moves it themselves
