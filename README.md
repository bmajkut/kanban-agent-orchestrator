# agent-board

A local orchestrator for AI coding agent sessions on top of git — an alternative to [vibe-kanban](https://github.com/BloopAI/vibe-kanban).

Task kanban → every task has multiple **workspaces**, each workspace is a **git worktree** with a **live, interactive agent session** in a terminal — pick **Claude Code, Cursor, Codex, Gemini CLI, Aider, OpenCode, or GitHub Copilot CLI** per workspace. Diff preview, session resume, maximum automation (creating a workspace immediately creates the worktree and starts the agent with the task description as its first prompt).

```
PROJECT (repo on disk) ─┬─ TASK ─┬─ WORKSPACE = worktree + agent session (PTY)
                         │        ├─ WORKSPACE = worktree + agent session
   kanban, stages        │        └─ ...
   configurable          └─ TASK ─ ...
```

## ⚠️ Security — read before exposing this anywhere

The application has **no authorization** and runs agents in **YOLO mode** — each CLI's
"skip all approval prompts" flag (e.g. Claude's `--dangerously-skip-permissions`), so agents
execute commands without asking for approval.

> **Whoever can reach the port has an interactive, auto-accepting terminal on your server.**
> Run it only behind a VPN (Tailscale). Never expose it publicly or bind to `0.0.0.0` in production.

Full safe-deployment procedure: **[DEPLOY.md](./DEPLOY.md)**. Shortcut for Claude Code: the **`deploy`** skill (`.claude/skills/deploy/SKILL.md`) + the guardrails in **[CLAUDE.md](./CLAUDE.md)**.

## Features

- Projects backed by a git repo — point at an existing local path, clone a git URL, or leave it empty to auto-init a fresh repo; each project has a default agent new workspaces inherit
- Kanban with configurable stages; tasks with a description and priority (description = agent's first prompt)
- Multiple workspaces per task; workspace = git worktree (new or existing branch)
- Live agent terminal (xterm + WebSocket + PTY) with buffer/replay — **7 agent CLIs** supported, picked per workspace: Claude Code, Cursor, Codex, Gemini CLI, Aider, OpenCode, GitHub Copilot CLI
- Worktree diff preview (`base...HEAD` + uncommitted changes)
- Workspace lifecycle: archive (free disk space, keep history) / resume / delete, driven from a per-workspace actions menu
- Cascading task deletion (worktree + history, optionally branches)
- Session resume by `session_id` — currently only Claude Code supports pre-assigning a session id, so other agents start a fresh session after a server restart instead
- Resizable, collapsible sidebars for projects and tasks; permalinks — every project, task, and workspace has its own URL, so a refresh restores the view instead of losing it
- Responsive layout: panels collapse and the terminal goes full-screen on narrow viewports

## Stack

TypeScript full-stack: **Node + Hono + WebSocket + node-pty**, **SQLite (Drizzle)**, **React + Vite + @xterm/xterm + Tailwind**. In production the backend serves the built frontend (single origin).

## Requirements

- Node ≥ 22, `git` (with worktree support)
- **Claude Code CLI** (`claude`) logged in on the host — the default agent, and the only one with full session resume
- Optional, only for the CLIs you actually pick per workspace, each logged in on the host: **Cursor** (`cursor-agent`), **Codex** (`codex`), **Gemini CLI** (`gemini`), **Aider** (`aider`), **OpenCode** (`opencode`), **GitHub Copilot CLI** (`copilot`)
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
Open http://localhost:5174 (dev) → create a project (existing path, clone a URL, or init empty) → task → workspace.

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
| `AGENT_BOARD_PROJECTS_DIR` | `~/agent-board-projects` | Where new repos are created (init) or cloned into when a project isn't pointed at an existing local path |
| `AGENT_BOARD_YOLO` | `true` | skips agent confirmation prompts; `false` restores the normal gates |

## Status

Built and tested (kanban, workspace/worktree, multi-agent terminal, diff, lifecycle). pm2+Tailscale deployment: configuration and runbook ready; the WebSocket-over-Tailscale-Serve path should be verified on first server run (see DEPLOY.md).

The project follows the [OpenSpec](https://github.com/Fission-AI/OpenSpec) workflow — specs live in `openspec/specs/`, change history in `openspec/changes/archive/`.
