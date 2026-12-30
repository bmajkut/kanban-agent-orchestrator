## Why

Claude (including an agent working in a workspace) can't read or change the board: it can't move its own task to "In Review" or split a large topic into tasks. The REST API has the operations; an MCP layer is missing.

## What Changes

- **`/mcp` endpoint** (Streamable HTTP, stateless) in the existing server process.
- **Tools**: projects (list, create, edit), stages (list), tasks (list, read, create, edit, move), workspaces (list, read-only).
- **`Host` and `Origin` validation** on `/mcp`; extra hosts through `AGENT_BOARD_MCP_ALLOWED_HOSTS`.
- **Shared service** for projects and tasks behind REST and MCP. A stage from another project is rejected.
- **Open browsers refresh** after a change made over MCP.

Out of scope: deleting anything, and creating or starting workspaces over MCP.

## Capabilities

### New Capabilities
- `mcp-server`: managing projects and tasks through the Model Context Protocol.

### Modified Capabilities
- `task-board`: a task's stage must belong to its project.

## Impact

- **Code**: `server/src/mcp/server.ts`, `server/src/services/boardService.ts`, `server/src/routes/api.ts`, `server/src/index.ts`, `server/src/config.ts`, `web/src/App.tsx`, `web/src/useTask.ts`.
- **Dependencies**: `@modelcontextprotocol/server`, `zod`; dev: `@modelcontextprotocol/client`.
- **Security**: no new port; the tailnet stays the boundary.
