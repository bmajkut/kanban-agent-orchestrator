# agent-session Specification

## Purpose

Claude Code agent sessions per workspace: launching in a PTY, capturing and persisting the session_id, resuming sessions, and tracking runtime state.

## Requirements

### Requirement: Launch a Claude Code session in a PTY per workspace

System SHALL launch the Claude Code agent session in a PTY process with the working directory set to the workspace's `worktree_path`.

#### Scenario: Start a session in the worktree

- **WHEN** a workspace is created or the user starts a session
- **THEN** the system spawns a `claude` process in a PTY with `cwd = worktree_path` and sets `runtime_status` to `running`

### Requirement: Capture and persist the session_id on the workspace

System SHALL capture the Claude Code session identifier and persist it on the workspace (`agent_session_id`), NOT on the task.

#### Scenario: Save session_id after start

- **WHEN** the Claude Code session starts and creates a session file (`~/.claude/projects/<hash-cwd>/<id>.jsonl`)
- **THEN** the system detects the `session_id` and saves it in the `agent_session_id` field of that workspace

#### Scenario: Failure to capture session_id

- **WHEN** the system is unable to determine the `session_id` after the session starts
- **THEN** the system reports this visibly and allows a retry, without leaving the workspace in a false state where it appears resumable

### Requirement: Resume a session by session_id

System SHALL allow resuming an existing workspace session via `claude --resume <agent_session_id>` in the worktree directory.

#### Scenario: Return to a session

- **WHEN** the user returns to a workspace with a saved `agent_session_id` and an existing worktree
- **THEN** the system runs `claude --resume <agent_session_id>` in `worktree_path` and attaches the terminal to the resumed conversation

### Requirement: Track session runtime state

System SHALL maintain a workspace `runtime_status` reflecting the agent process state: `idle`, `running`, `waiting-for-input`, `exited`.

#### Scenario: Agent process exits

- **WHEN** the agent process terminates
- **THEN** the system sets `runtime_status` to `exited` and keeps `agent_session_id` saved for a later resume
