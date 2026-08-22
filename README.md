# agent-board

A local orchestrator for AI coding agent sessions on top of git — an alternative to [vibe-kanban](https://github.com/BloopAI/vibe-kanban).

Task kanban → every task has multiple **workspaces**, each workspace is a **git worktree** with a **live, interactive agent session** in a terminal — pick **Claude Code, Cursor, Codex, Gemini CLI, Aider, OpenCode, or GitHub Copilot CLI** per workspace. Diff preview, session resume, maximum automation (creating a workspace immediately creates the worktree and starts the agent with the task description as its first prompt).

> ⚠️ **No authorization, YOLO mode.** Each agent runs with its own "skip all approval prompts" flag where one exists (e.g. Claude's `--dangerously-skip-permissions`), so whoever reaches the port has an interactive, auto-accepting terminal on your server. Run it only behind a VPN (Tailscale) — never expose it publicly or bind to `0.0.0.0` in production. Details: [DEPLOY.md](./DEPLOY.md) / [CLAUDE.md](./CLAUDE.md).

```
PROJECT (repo on disk) ─┬─ TASK ─┬─ WORKSPACE = worktree + agent session (PTY)
                         │        ├─ WORKSPACE = worktree + agent session
   kanban, stages        │        └─ ...
   configurable          └─ TASK ─ ...
```

## Requirements

- Node ≥ 22, `git` (with worktree support)
- **Claude Code CLI** (`claude`) logged in on the host — the default agent, and the only one with full session resume
- Optional, only for the CLIs you actually pick per workspace, each logged in on the host: **Cursor** (`cursor-agent`), **Codex** (`codex`), **Gemini CLI** (`gemini`), **Aider** (`aider`), **OpenCode** (`opencode`), **GitHub Copilot CLI** (`copilot`)
- To compile native modules (`node-pty`, `better-sqlite3`): `python3`, `make`, `g++`

## Quick start

The launcher script checks requirements, installs dependencies, and lets you pick how to run the app:

```bash
./run.sh      # Linux / macOS / WSL
```
```powershell
.\run.ps1     # Windows (PowerShell)
```

It offers **production** (builds, runs under pm2, survives closing the terminal) or **dev mode** (`npm run dev`, hot reload). Or run everything manually:

```bash
npm install
npm run dev        # backend :3001 + Vite :5174 (proxies /api, /ws)
```
Open http://localhost:5174 (dev) → create a project (existing path, clone a URL, or init empty) → task → workspace.

The SQLite database (`~/.agent-board/agent-board.db`, overridable via `AGENT_BOARD_DATA_DIR`) is created and migrated automatically on server startup.

## Configuration (env)

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3001` | listen port |
| `HOST` | `0.0.0.0` (dev) | **set to `127.0.0.1` in production** (loopback behind Tailscale) |
| `AGENT_BOARD_DATA_DIR` | `~/.agent-board` | SQLite database directory |
| `AGENT_BOARD_PROJECTS_DIR` | `~/agent-board-projects` | Where new repos are created (init) or cloned into when a project isn't pointed at an existing local path |
| `AGENT_BOARD_YOLO` | `true` | skips agent confirmation prompts; `false` restores the normal gates |

---

## Features

- Projects from an existing local path, a cloned git URL, or an auto-inited empty repo; each has a default agent new workspaces inherit
- Kanban with configurable stages; task description doubles as the agent's first prompt
- Multiple workspaces per task (git worktree, new or existing branch), each running one of **7 agent CLIs**
- Live terminal (xterm + WebSocket + PTY) with buffer/replay, worktree diff preview, per-workspace archive/resume/delete
- Session resume by `session_id` where the CLI supports pre-assigning one (currently Claude Code only — others start fresh after a server restart)
- Resizable, collapsible sidebars; permalinks for every project/task/workspace; responsive layout down to a full-screen terminal on narrow viewports

## Stack

TypeScript full-stack: Node + Hono + WebSocket + node-pty, SQLite (Drizzle), React + Vite + @xterm/xterm + Tailwind — single origin in production.

## Making it reachable from other devices (Tailscale)

`./run.sh`'s service mode only binds to `127.0.0.1`. Exposing it to your tailnet is a separate, deliberate step — see [DEPLOY.md](./DEPLOY.md):

```bash
npm ci && npm run build
pm2 start ecosystem.config.cjs && pm2 save && pm2 startup
tailscale serve --bg --http=80 http://127.0.0.1:3001
```

## Status

Built and tested (kanban, workspace/worktree, multi-agent terminal, diff, lifecycle). Follows the [OpenSpec](https://github.com/Fission-AI/OpenSpec) workflow — specs in `openspec/specs/`, history in `openspec/changes/archive/`.
