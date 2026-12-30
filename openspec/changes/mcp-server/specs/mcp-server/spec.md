## ADDED Requirements

### Requirement: MCP endpoint in the server process

The system SHALL expose an MCP server (Streamable HTTP, stateless) at `/mcp`, on the same port as the REST API.

#### Scenario: Client connects

- **WHEN** an MCP client connects to `http://127.0.0.1:3001/mcp`
- **THEN** it receives the tools for projects, stages, tasks and workspaces

### Requirement: Managing projects and tasks

The system SHALL allow listing, creating and editing projects, and listing, reading, creating, editing and moving tasks over MCP, with the same validation as the REST API.

#### Scenario: Moving a task by stage name

- **WHEN** a client moves a task and gives the name of a stage in its project
- **THEN** the task lands at the bottom of that column

#### Scenario: Unknown stage

- **WHEN** a client gives a stage that the task's project doesn't have
- **THEN** the tool returns an error listing the available stages and the task stays unchanged

#### Scenario: Open browser

- **WHEN** a client changes a project or task over MCP
- **THEN** open browsers show the change without a page reload

### Requirement: No destructive or agent-starting operations

The MCP server MUST NOT offer tools that delete data or that create or start workspaces.

#### Scenario: Tool list

- **WHEN** a client lists the tools
- **THEN** workspaces are read-only and there are no deleting tools

### Requirement: Host and Origin validation

The system SHALL reject requests to `/mcp` whose `Host` header, or `Origin` header when present, names a host outside the allowed list (localhost and `AGENT_BOARD_MCP_ALLOWED_HOSTS`).

#### Scenario: Request from another site

- **WHEN** a request with a foreign `Origin` or `Host` reaches `/mcp`
- **THEN** the system responds with 403 and performs no operation
