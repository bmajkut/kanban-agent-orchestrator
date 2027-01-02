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
- For the agent team: **GitHub CLI** (`gh`) logged in with write access to the repo, and `git push` to `origin` without a password prompt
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

- **Waiting for you** — the top bar's **Workspaces** menu lists agents that finished and wait for input (the button gets a pulsing dot); the tab title shows their count and the tab icon gets a dot. The menu's **Notify** / **Sound** toggles add a desktop notification or a sound. Desktop notifications need HTTPS (a browser rule); over plain http the title, icon and sound still work.
- **Ctrl+K** jumps to any workspace, task or project; **/** focuses the board's task search. In dialogs, **Esc** closes (in a text field, the first Esc only leaves the field) and **Ctrl+Enter** submits; in the prompt box under the terminal, **Ctrl+Enter** sends.
- **New task** has templates (Jira ticket, PR review, no code) and **Create & start**, which also creates the workspace and opens it.
- Agents don't start by themselves when you open a workspace — a stopped one offers **Resume conversation** or **Start over** (a new conversation seeded with the task description again). Agents idle for `AGENT_BOARD_IDLE_STOP_HOURS` are stopped to free memory.
- Moving a task to the board's last column offers to archive its workspaces. **Clean up** in the project menu finds finished workspaces, leftover branches and worktrees no workspace knows about.
- New branches start from `origin/<base branch>` after a fetch (per-project setting, with an optional branch prefix such as `feature/`).

## Agent team

The "Team" column on the board. A monitor reads GitHub through `gh` every 2 minutes, and a dispatcher in the backend runs agents non-interactively (`claude -p`, within your Claude subscription):

```
issue → Triage → task → Developer → draft PR → Reviewer ⇄ rework → merge (yours by default)
      → Release (staging) → Tester → issue closed / new issues
```

1. **Create team** on the board and describe how the agents should behave (agent card → "Behaviour").
2. In **Automation**, check the board columns, optionally configure staging, and click **Turn on**. If the repo already has open issues or PRs, choose whether the team should take them on.
3. The **Team** view collects everything waiting for your decision; **Stop all** stops every agent.

- The team takes on only issues and PRs with its **label** (`kao` by default). Add it on GitHub, or hand an item over in "Issues" and KAO adds it. In **Automation** you can change the label or let the team take everything. PRs opened by the team and issues reported by its agents don't need the label.
- Triage, the Reviewer and your own PR agents can have their **own label** instead, e.g. a second reviewer only for `security`. For PRs opened by the team it is also looked up on the original issue.
- An agent's workspace shows its **Activity**: what it says it is doing, with commands and their output folded underneath. "Take over" switches to a normal terminal.
- **Ask** under the Activity sends a question to the agent, also long after the task is finished. It answers from its own conversation and only reads; nothing changes in the code, the PR or the task.
- An issue declined by Triage stays on GitHub with a comment. Your new comment or "Assess again" starts another assessment.
- Add your own agents with "+ Agent": choose when they run, what they do with the result and whether they block PRs.
- The team looks after a PR until it is merged. The Developer gets failed checks with their log and conflicts with the main branch (conflicts don't use up rework rounds). If CI cannot start at all (e.g. a GitHub billing problem), the review goes on without it and KAO retries the checks of the team's PRs. A PR waiting for you moves on by itself once its checks pass, its conflict disappears or someone pushes a new version.
- A review is a conversation. Every remark, also a suggestion, opens its own thread at the line of code in the PR. The Developer answers each one ("fixed" with the commit, or "not changing" with reasons), and the Reviewer accepts the answer or says what is still missing. The PR is ready only when all threads are resolved. If the agents don't agree within the round limit, you get both positions; decide in KAO, with a comment in the thread, or by resolving it on GitHub. The task shows the whole conversation under "Review". On your own PRs suggestions don't hold anything.
- The Reviewer does not run tests. It gets the results and full logs of the checks, reads the tests, and lists in its summary what it verified.
- Agents first finish what is started (fixes, conflicts, reviews, releases), then start new tasks. Triage of new issues runs alongside on about a quarter of the places, so a flood of issues doesn't stop the work. Only agents that are working right now count towards the limits: a task waiting for checks, your merge or a release takes no place. A task whose next step waits in the queue says so, and why.
- After you merge, the task goes on by itself: staging, tests, closing the issue. You don't need to click "Finish".
- "Ask" only answers. To have the agent change its PR, use "Request change" next to it.
- By default only you merge. In **Automation → Merging** you can let the team merge its own PRs: all checks have to pass, the exact version has to be approved, and changes to the listed files (deployment, workflows, migrations…) still wait for you.
- KAO never merges your PRs and never deploys to production.

> ⚠️ Developer, Tester and agents with full permissions run on your system account. Trust only authors you would give server access to, and protect the main branch on GitHub. A repo open to strangers needs agent isolation first.

Tests: `npm test` (fake `gh` and `claude`, separate database).

## MCP server

The server also speaks MCP (Streamable HTTP) at `/mcp`, so Claude can manage projects and tasks. To connect Claude Code on the same machine:

```bash
claude mcp add --transport http --scope user kao http://127.0.0.1:3001/mcp
```

- Projects: `list_projects`, `create_project`, `update_project`, `list_stages`
- Tasks: `list_tasks`, `get_task`, `create_task`, `update_task`, `move_task`
- Workspaces (read-only): `list_workspaces`

Deleting and starting workspaces are deliberately left out. From another device on the tailnet use `http://<machine>/mcp` and add the host name from that address to `AGENT_BOARD_MCP_ALLOWED_HOSTS`; other hosts get a 403.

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
| `AGENT_BOARD_MCP_ALLOWED_HOSTS` | — | extra host names accepted on `/mcp` (comma-separated, no port); localhost always works |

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
