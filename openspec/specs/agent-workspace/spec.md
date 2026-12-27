# agent-workspace Specification

## Purpose

Workspaces per task: creating multiple isolated workspaces with an automatic worktree, plus archiving, resuming, and deleting them.

## Requirements

### Requirement: Multiple workspaces per task

System SHALL allow creating multiple workspaces for a single task; each workspace MUST be linked to exactly one task.

#### Scenario: Second workspace for a task

- **WHEN** a task already has one workspace and the user creates another
- **THEN** the system creates a new, independent workspace with its own worktree and its own session

### Requirement: Automatic worktree creation when a workspace is created

System SHALL automatically run `git worktree add` with a new branch (`-b <branch>`) based on the base branch when a workspace is created, with no extra steps from the user (maximum automation).

#### Scenario: Creating a workspace creates a worktree

- **WHEN** the user creates a workspace for a task
- **THEN** the system creates a branch and worktree on disk (e.g. `<repo>/.worktrees/<branch>`), saves `worktree_path`, `branch`, and `base_branch`, and the workspace appears as `active`

#### Scenario: Branch name collision

- **WHEN** the generated branch name already exists
- **THEN** the system assigns a unique name (e.g. with a suffix) or asks the user for a different name, without overwriting the existing branch

#### Scenario: `git worktree add` failure

- **WHEN** the `git worktree add` command returns an error
- **THEN** the system does not save the workspace as `active`, reports the error, and leaves no orphaned record or half-created worktree

### Requirement: Archiving a workspace

System SHALL allow archiving a workspace: removing the worktree from disk (`git worktree remove`) while preserving the conversation history (terminal buffer and Claude Code session file). After archiving, the workspace status MUST be `archived`, and `worktree_path` marked as absent.

#### Scenario: Archiving frees disk space and preserves history

- **WHEN** the user archives a workspace
- **THEN** the system removes the worktree from disk, keeps the log buffer and `agent_session_id`, sets status to `archived`, and leaves the branch untouched

### Requirement: Resuming an archived workspace

System SHALL allow resuming an archived workspace by automatically recreating the worktree on the same branch and resuming the agent session (`--resume`), with no manual steps.

#### Scenario: Resume from archive

- **WHEN** the user clicks "Resume" on an archived workspace
- **THEN** the system recreates the worktree on the same branch, sets status to `active`, and resumes the agent session from the saved `agent_session_id`

### Requirement: Deleting a workspace

System SHALL allow deleting a workspace: removing the worktree from disk, deleting the conversation history (log buffer and Claude Code session file), and asking whether to delete the branch as well.

#### Scenario: Delete while keeping the branch

- **WHEN** the user deletes a workspace and chooses "keep the branch"
- **THEN** the system removes the worktree and all conversation history, deletes the workspace record, but the branch remains in the repository

#### Scenario: Delete along with the branch

- **WHEN** the user deletes a workspace and chooses "delete the branch"
- **THEN** the system removes the worktree, the history, and the branch (`git branch -d`, escalating to `-D` after confirmation if the branch is unmerged)
