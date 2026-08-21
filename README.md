# agent-board

A local orchestrator for AI coding agent (Claude Code) sessions on top of git — an alternative to [vibe-kanban](https://github.com/BloopAI/vibe-kanban).

Task kanban → every task has multiple **workspaces**, each workspace is a **git worktree** with a **live, interactive Claude Code session** in a terminal. Diff preview, resume a session by ID, maximum automation (creating a workspace immediately creates the worktree and starts the agent with the task description as its first prompt).

```
PROJECT (repo on disk) ─┬─ TASK ─┬─ WORKSPACE = worktree + Claude session (PTY)
                         │        ├─ WORKSPACE = worktree + Claude session
   kanban, stages        │        └─ ...
   configurable          └─ TASK ─ ...
```

## ⚠️ Security — read before exposing this anywhere

The application has **no authorization** and runs the agent in **YOLO mode**
(`--dangerously-skip-permissions` — Claude executes commands without asking for approval).

> **Whoever can reach the port has an interactive, auto-accepting terminal on your server.**
> Run it only behind a VPN (Tailscale). Never expose it publicly or bind to `0.0.0.0` in production.

Full safe-deployment procedure: **[DEPLOY.md](./DEPLOY.md)**. Shortcut for Claude Code: the **`deploy`** skill (`.claude/skills/deploy/SKILL.md`) + the guardrails in **[CLAUDE.md](./CLAUDE.md)**.

## Features

- Projects backed by a git repo directory and a base branch
- Kanban with configurable stages; tasks with a description and priority (description = agent's first prompt)
- Multiple workspaces per task; workspace = git worktree (new or existing branch)
- Live agent terminal (xterm + WebSocket + PTY) with buffer/replay — pick the CLI per workspace: **Claude Code**, **Cursor** (`cursor-agent`), or **Codex**
- Worktree diff preview (`base...HEAD` + uncommitted changes)
- Workspace lifecycle: archive (free disk space, keep history) / resume / delete
- Cascading task deletion (worktree + history, optionally branches)
- Resume a Claude Code session by `session_id` (`--resume`) — Cursor/Codex workspaces currently start a fresh session after a server restart instead

## Stack

TypeScript full-stack: **Node + Hono + WebSocket + node-pty**, **SQLite (Drizzle)**, **React + Vite + @xterm/xterm + Tailwind**. In production the backend serves the built frontend (single origin).

## Requirements

- Node ≥ 22, `git` (with worktree support)
- **Claude Code CLI** (`claude`) logged in on the host — the default agent, and the only one with full session resume
- Optional, only if you use them for a workspace: **Cursor CLI** (`cursor-agent`) and/or **Codex CLI** (`codex`), each logged in on the host
- To compile native modules (`node-pty`, `better-sqlite3`): `python3`, `make`, `g++`

## Quick start

The launcher script checks requirements (Node, git, native module toolchain, `claude`
CLI), installs dependencies, and lets you pick how to run the app:

```bash
./run.sh      # Linux / macOS / WSL
```
```powershell
.\run.ps1     # Windows (PowerShell)
```

It offers two modes:
- **Production (default)** — builds the app and starts it under **pm2** (reusing `ecosystem.config.cjs`, bound to `127.0.0.1`), so it keeps running after you close the terminal until you stop it (`pm2 stop agent-board`). Running the script again shows its status and lets you restart/stop/uninstall it.
- **Dev mode** — `npm run dev`, hot reload, for working on the app itself (backend :3001 + Vite :5174, proxying `/api`, `/ws`).

Or run everything manually:

```bash
npm install
npm run dev        # backend :3001 + Vite :5174 (proxies /api, /ws)
```
Open http://localhost:5174 (dev) → create a project (point it at your repo directory) → task → workspace.

The SQLite database (`~/.agent-board/agent-board.db`, overridable via `AGENT_BOARD_DATA_DIR`)
is created and migrated automatically on server startup — one app instance holds one
database, there's no separate "create/select database" step.

## Making it reachable from other devices (Tailscale, port 80)

`./run.sh`'s service mode only binds to `127.0.0.1` — safe by default, reachable only on
this machine. Exposing it to other devices on your tailnet is a separate, deliberate step;
full details and verification in **[DEPLOY.md](./DEPLOY.md)**:

```bash
npm ci && npm run build
pm2 start ecosystem.config.cjs && pm2 save && pm2 startup
tailscale serve --bg --http=80 http://127.0.0.1:3001
```

## Configuration (env)

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3001` | listen port |
| `HOST` | `0.0.0.0` (dev) | **set to `127.0.0.1` in production** (loopback behind Tailscale) |
| `AGENT_BOARD_DATA_DIR` | `~/.agent-board` | SQLite database directory |
| `AGENT_BOARD_PROJECTS_DIR` | `~/agent-board-projects` | Where new repos are created when a project is added without pointing at an existing one |
| `AGENT_BOARD_YOLO` | `true` | skips agent confirmation prompts; `false` restores the normal gates |

## Status

Built and tested (kanban, workspace/worktree, terminal, diff, lifecycle). pm2+Tailscale deployment: configuration and runbook ready; the WebSocket-over-Tailscale-Serve path should be verified on first server run (see DEPLOY.md).

The project follows the [OpenSpec](https://github.com/Fission-AI/OpenSpec) workflow — specs live in `openspec/specs/`, change history in `openspec/changes/archive/`.
