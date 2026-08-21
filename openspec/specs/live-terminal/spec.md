# live-terminal Specification

## Purpose

A bidirectional live terminal in the browser: streaming the agent process's output/input over WebSocket, plus log buffering with replay on reconnect.

## Requirements

### Requirement: Bidirectional terminal stream over WebSocket

System SHALL stream the agent process's output (PTY stdout/stderr) to the browser terminal (xterm.js) and forward the user's input (stdin) and resize events back to the PTY, in real time.

#### Scenario: Live output display

- **WHEN** the agent process writes output
- **THEN** the data is sent over WebSocket and rendered in the browser terminal without a page refresh

#### Scenario: Interacting with the agent

- **WHEN** the user types in the browser terminal
- **THEN** the input is forwarded to `pty.write`, and the agent responds as it would in a local terminal (interaction like vibe-kanban)

#### Scenario: Resizing the terminal

- **WHEN** the user resizes the terminal window
- **THEN** the system forwards the new dimensions (cols/rows) to the PTY so the output layout stays correct

### Requirement: Log buffer and replay on reconnect

System SHALL buffer terminal output (`terminal_logs`) so that reopening a workspace or refreshing the page shows the user the history so far, not a blank screen.

#### Scenario: Replay after refresh

- **WHEN** the user refreshes the page or returns to an active workspace
- **THEN** the system replays the buffered terminal output up to the current point, then continues the live stream

#### Scenario: WebSocket reconnect

- **WHEN** the WebSocket connection drops and reconnects
- **THEN** the system resumes the stream without losing output produced while disconnected (from the buffer)
