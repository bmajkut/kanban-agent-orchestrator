# agent-board

A local orchestrator for AI coding agent sessions on top of git — an alternative to [vibe-kanban](https://github.com/BloopAI/vibe-kanban).

Task kanban → every task has multiple **workspaces**, each workspace is a **git worktree** (or a plain folder, for work that needs no repository) with a **live, interactive agent session** in a terminal — pick **Claude Code, Cursor, Codex, Gemini CLI, Aider, OpenCode, or GitHub Copilot CLI** per workspace. Diff preview, session resume, maximum automation (creating a workspace immediately creates the worktree and starts the agent with the task description as its first prompt).

> ⚠️ **No authorization, YOLO mode.** Each agent runs with its own "skip all approval prompts" flag where one exists (e.g. Claude's `--dangerously-skip-permissions`), so whoever reaches the port has an interactive, auto-accepting terminal on your server. Run it only behind a VPN (Tailscale) — never expose it publicly or bind to `0.0.0.0` in production. Details: [DEPLOY.md](./DEPLOY.md) / [CLAUDE.md](./CLAUDE.md).

```
PROJECT (repo on disk) ─┬─ TASK ─┬─ WORKSPACE = worktree + agent session (PTY)
  or without a repo      │        ├─ WORKSPACE = worktree + agent session
   kanban, stages        │        └─ ...
   configurable          └─ TASK ─ ...
```

## Requirements

- Node ≥ 22, `git` (with worktree support)
- **Claude Code CLI** (`claude`) logged in on the host — the default agent. Claude Code and Cursor continue their conversation after a stop or a server restart; the other CLIs start a new one
- Optional, only for the CLIs you actually pick per workspace, each logged in on the host: **Cursor** (`cursor-agent`), **Codex** (`codex`), **Gemini CLI** (`gemini`), **Aider** (`aider`), **OpenCode** (`opencode`), **GitHub Copilot CLI** (`copilot`)
- To compile native modules (`node-pty`, `better-sqlite3`): `python3`, `make`, `g++`

## Quick start

The launcher script checks requirements, installs dependencies, and lets you pick how to run the app — if the default port (3001) is taken, it asks you for a free one instead of just failing:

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

Tasks that don't touch code (research, Jira/Confluence work, planning) go on the built-in **General** board, or any project created with **No repository** — their workspaces are plain folders under `AGENT_BOARD_SCRATCH_DIR`. A repository can be attached to such a project later, in its settings.

The SQLite database (`~/.agent-board/agent-board.db`, overridable via `AGENT_BOARD_DATA_DIR`) is created and migrated automatically on server startup.

## Working with it

- **Waiting for you** — the top of the sidebar lists agents that finished and wait for input; the tab title shows their count and the tab icon gets a dot. The sidebar's **Notify** / **Sound** toggles add a desktop notification or a sound. Desktop notifications need HTTPS (a browser rule); over plain http the title, icon and sound still work.
- **Ctrl+K** jumps to any workspace, task or project. In dialogs, **Esc** closes and **Ctrl+Enter** submits; in the prompt box under the terminal, **Ctrl+Enter** sends.
- **New task** has templates (Jira ticket, PR review, no code) and **Create & start**, which also creates the workspace and opens it.
- Agents don't start by themselves when you open a workspace — a stopped one offers **Resume conversation** or **Start over** (a new conversation seeded with the task description again). Agents idle for `AGENT_BOARD_IDLE_STOP_HOURS` are stopped to free memory.
- Moving a task to the board's last column offers to archive its workspaces. The broom icon on the board (**Clean up**) finds finished workspaces, leftover branches and worktrees no workspace knows about.
- New branches start from `origin/<base branch>` after a fetch (per-project setting, with an optional branch prefix such as `feature/`).

## Configuration (env)

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3001` | listen port |
| `HOST` | `0.0.0.0` (dev) | **set to `127.0.0.1` in production** (loopback behind Tailscale) |
| `AGENT_BOARD_DATA_DIR` | `~/.agent-board` | SQLite database directory |
| `AGENT_BOARD_PROJECTS_DIR` | `~/agent-board-projects` | Where new repos are created (init) or cloned into when a project isn't pointed at an existing local path |
| `AGENT_BOARD_YOLO` | `true` | skips agent confirmation prompts; `false` restores the normal gates |
| `AGENT_BOARD_SCRATCH_DIR` | `<data dir>/scratch` | folders of workspaces without a repository |
| `AGENT_BOARD_LOG_CAP_MB` | `2` | terminal history kept per workspace (older output is pruned) |
| `AGENT_BOARD_IDLE_STOP_HOURS` | `24` | stop agents (that can resume) after this long without activity; `0` = never |

---

## Making it reachable from other devices (Tailscale)

`./run.sh`'s service mode only binds to `127.0.0.1`. Exposing it to your tailnet is a separate, deliberate step — see [DEPLOY.md](./DEPLOY.md):

```bash
npm ci && npm run build
pm2 start ecosystem.config.cjs && pm2 save && pm2 startup
tailscale serve --bg --http=80 http://127.0.0.1:3001
```

## Uninstalling

`./uninstall.sh` / `.\uninstall.ps1` remove the pm2 service (`pm2 delete` + `pm2 save`) — they never touch the SQLite database or any project repos/worktrees on disk.
