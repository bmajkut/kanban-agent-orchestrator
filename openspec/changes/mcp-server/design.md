## Context

The server is one Node/Hono process. Live agent sessions (PTY) are in its memory, the rest of the state is in SQLite. There is no authorization and agents run in YOLO mode.

## Goals / Non-Goals

**Goals:** Claude manages projects and tasks; the same rules as REST; no new port or process.

**Non-Goals:** deleting, starting workspaces, authorization.

## Decisions

### D1: HTTP in the existing process instead of stdio
Only the server process knows which sessions are live, so a stdio server would have to call it anyway. HTTP needs no installation on the client side.

### D2: Stateless
Each request gets a new `McpServer` instance (`createMcpHandler`). A pm2 restart doesn't break client sessions.

### D3: No destructive tools
Deleting a project or task also removes worktrees and session history, and in YOLO mode nobody confirms it. Starting workspaces needs a limit on parallel sessions first.

### D4: Host/Origin validation
Only localhost by default. This blocks DNS rebinding and requests from other sites. Tailscale Serve passes the machine's name in `Host`, so access from another device needs that name in `AGENT_BOARD_MCP_ALLOWED_HOSTS`.

### D5: Stage by ID or name
The model usually knows the column's name ("In Review"). Names match case-insensitively within the project; an ambiguous one is rejected.

### D6: Refresh through board events
Writes over MCP emit the existing `changed` event on `/ws/events`, so the UI needs no extra polling.

## Risks / Trade-offs

- [Whoever reaches `/mcp` can change the board] → `/api` already allows that; the tailnet is the boundary.
- [A task description is an agent's first prompt, so one agent can steer another] → a person still starts the session.
- [A client can move a task run by the agent team] → same as in the UI; the tools show `teamState` and the server instructions say to leave such tasks alone unless asked.
