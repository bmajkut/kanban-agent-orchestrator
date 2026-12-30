# agent-board

A local orchestrator for AI coding agent (Claude Code) sessions on top of git — task kanban, workspace = git worktree, live agent session in a terminal, diff. Alternative to vibe-kanban.

## Stack
- Backend: Node + Hono + WebSocket, `node-pty` (PTY), SQLite (Drizzle), run via `tsx` (TypeScript at runtime).
- Frontend: React + Vite + `@xterm/xterm`, Tailwind. In production served by the backend from `server/public` (single origin).
- Dev: `npm run dev` (Vite :5174 + server :3001). Build: `npm run build`. Prod: `npm start` / pm2.

## Operations / Deployment

Server deployment: **pm2** service (`ecosystem.config.cjs`) behind **Tailscale** (port 80 on the tailnet).
Full runbook: **`deploy` skill** (`.claude/skills/deploy/SKILL.md`) — status / deploy / restart / bootstrap / health.

### ⚠️ Security guardrails (CRITICAL)

The application has **no authorization** and runs the agent in **YOLO mode** (`--dangerously-skip-permissions`).
The tailnet (Tailscale) is the **only** security boundary. Therefore:

- **NEVER** `HOST=0.0.0.0` in production — the server must listen only on `127.0.0.1` (`HOST` in `ecosystem.config.cjs`).
- **NEVER** `npm run dev` in production — Vite (5174) would be a second, separately exposed surface.
- **NEVER** expose it outside the tailnet (no `tailscale funnel`, no port-forward, no public bind).
- The only production entry point: `tailscale serve --bg --http=80 http://127.0.0.1:3001`.

### Agent team
- Code: `server/src/team/` (monitor, dispatcher, cycle rules), `server/src/agent/headlessRunner.ts`, `web/src/team/`. Tests: `npm test`.
- **NEVER** add production deployments — those are the user's decisions.
- Merging into the main branch (`team/merge.ts`) is off by default and only the user turns it on, per project. **NEVER** loosen its conditions: only the team's own PRs, all checks green, the exact reviewed commit, none of the held files.
- **NEVER** extend trusted authors to strangers without isolating the agents (they run in YOLO mode on the system account).
- The backend does all GitHub writes, and they must be idempotent (`kao:job` marker) because publishing may be retried.

### MCP server
- `/mcp` (`server/src/mcp/server.ts`) and `/api` share their rules in `server/src/services/boardService.ts`.
- Deleting and starting workspaces are deliberately not available over MCP.

## Configuration (env)
- `PORT` (default 3001), `HOST` (dev `0.0.0.0`, prod `127.0.0.1`).
- `AGENT_BOARD_DATA_DIR` (default `~/.agent-board`) — SQLite database directory.
- `AGENT_BOARD_PROJECTS_DIR` (default `~/agent-board-projects`) — where new repos are created when a project is added without pointing at an existing one.
- `AGENT_BOARD_YOLO` (default `true`) — skips agent confirmation prompts.
- `AGENT_BOARD_MCP_ALLOWED_HOSTS` (default empty) — host names accepted on `/mcp` besides localhost.
