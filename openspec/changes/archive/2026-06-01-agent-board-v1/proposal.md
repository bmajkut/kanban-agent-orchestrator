## Why

Vibe-kanban (an orchestrator for AI agent sessions on top of git) has been discontinued, and the workflow it enabled — task kanban, isolated worktrees per workspace, a live interactive agent session, and resuming a session by ID — is still needed. `agent-board` is a local, self-contained alternative tailored to working with Claude Code: a single server started with `npx agent-board` that orchestrates agent sessions over repo directories on disk, with maximum automation of worktree creation.

## What Changes

- **New application from scratch** (greenfield): TypeScript full-stack — backend Node/Bun + Hono + WebSocket, frontend React + Vite + xterm.js, SQLite (Drizzle), node-pty for the PTY. Shape: local server + browser.
- **Projects** backed by a repo directory on disk (`repo_path`) and a base branch (`default_branch`).
- **Task kanban** with configurable stages (columns) per project; a default kanban layout.
- **Workspace = git worktree**, multiple workspaces per task. Creating a workspace **immediately** runs `git worktree add -b <branch>` (maximum automation).
- **Live Claude Code session in a PTY per workspace** with an interactive live terminal (xterm + WebSocket + node-pty) and a log buffer for replay on reconnect.
- **session_id saved on the workspace** (not on the task) → resume a session via `claude --resume` in the worktree directory.
- **Worktree diff preview** (`base...HEAD`).
- **Workspace lifecycle**: `active | archived`. Archive = remove the worktree from disk, keep the conversation history. Resume from archive = automatically recreate the worktree on the same branch + `--resume`. Delete = remove the worktree + delete the history + ask about deleting the branch.
- **UI following `VoltAgent/awesome-design-md`** (Linear-esque look) — style decision documented in design.md.
- **Deliberately out of scope for v1**: merge/PR (the user handles this via prompts to the agent through `gh`), setup scripts, notifications, a dev server per workspace, a built-in browser/QA, multi-agent, MCP, subtasks, templates, attachments.

## Capabilities

### New Capabilities
- `project-management`: creating/editing projects with `repo_path` and `default_branch`; validating that the directory is a git repository.
- `task-board`: tasks and configurable kanban stages (columns) per project; moving tasks between stages; ordering.
- `agent-workspace`: workspace as a git worktree, multiple per task, automatic `worktree add` on creation; archive / resume / delete lifecycle.
- `agent-session`: launching a Claude Code session in a PTY per workspace, capturing and persisting the `session_id`, resuming via `--resume`.
- `live-terminal`: a bidirectional terminal stream (stdin/stdout/resize) over WebSocket to xterm.js, with a log buffer enabling replay on reconnect.
- `worktree-diff`: diff preview of a workspace against its base branch (`base...HEAD`).

### Modified Capabilities
<!-- No existing specs — greenfield project. -->

## Impact

- **Code**: a new codebase (no existing repo — the directory isn't a git repo yet). Backend (HTTP/WS server, GitService, AgentRunner, DB layer), frontend (board, terminal, diff viewer).
- **Dependencies**: Node ≥ 22, `git` (with `worktree` support), the Claude Code CLI (`claude`) installed on the host; npm: hono, ws, node-pty, drizzle-orm, better-sqlite3, react, vite, @xterm/xterm, tailwindcss.
- **Filesystem**: creates worktrees on disk (e.g. `<repo>/.worktrees/<branch>`); reads Claude Code session files (`~/.claude/projects/<hash-cwd>/<id>.jsonl`).
- **Risk**: reliably capturing the `session_id` from the spawned Claude Code process (Phase 0 spike).
