## ADDED Requirements

### Requirement: Running as a pm2 service

System SHALL provide a pm2 configuration (`ecosystem.config.cjs`) that runs the server as a single, supervised process via `node --import tsx server/src/index.ts`, with autorestart and environment variables (`PORT`, `HOST`, `AGENT_BOARD_DATA_DIR`, `NODE_ENV`).

#### Scenario: Start the service via pm2

- **WHEN** the user runs `pm2 start ecosystem.config.cjs`
- **THEN** an `agent-board` process is created, supervised by pm2, serving the frontend, `/api`, and `/ws`

#### Scenario: The runtime has access to tsx

- **WHEN** production dependencies are installed
- **THEN** `tsx` is available (it's in `dependencies`, not only `devDependencies`), so `node --import tsx` works without devDeps

### Requirement: Bind only to an interface unreachable from outside the tailnet

System SHALL, in the production configuration, bind the HTTP/WebSocket server to `127.0.0.1` (loopback) via the `HOST` variable; the application MUST NOT listen on `0.0.0.0` in production. By default (dev), `HOST` MAY remain `0.0.0.0`.

#### Scenario: Production bind on loopback

- **WHEN** the service starts with `HOST=127.0.0.1`
- **THEN** the server listens only on loopback and is unreachable from the LAN or any public interface

#### Scenario: No exposure bypassing the VPN

- **WHEN** someone tries to connect from a LAN/public address directly to the application's port
- **THEN** the connection fails (the application listens only on loopback)

### Requirement: Expose port 80 only within the tailnet via Tailscale Serve

System SHALL expose the application on port 80 on the Tailscale network via Tailscale Serve (`tailscale serve --bg --http=80 http://127.0.0.1:3001`), without node binding a privileged port and without root privileges for the application process.

#### Scenario: Access via the tailnet on port 80

- **WHEN** a device on the tailnet opens `http://<machine>:80`
- **THEN** Tailscale Serve forwards the traffic to `127.0.0.1:3001`, and the user sees the application

#### Scenario: Frontend and backend hidden together

- **WHEN** the application runs in production
- **THEN** the same process (single origin) serves the frontend (`server/public`), `/api`, and `/ws`, so hiding this process behind the VPN hides the frontend and backend at once; the Vite dev server is NOT run in production

#### Scenario: The terminal's WebSocket works through Serve

- **WHEN** a user on the tailnet opens a task's terminal (a `/ws` connection)
- **THEN** Tailscale Serve correctly forwards the WebSocket upgrade and the terminal works live

### Requirement: Survive a server restart

System SHALL ensure the service and the port 80 exposure come back up automatically after a reboot (`pm2 save` + `pm2 startup`; the Tailscale Serve configuration persists in `tailscaled`).

#### Scenario: The service comes back after a reboot

- **WHEN** the server is restarted
- **THEN** pm2 resurrects the `agent-board` process, and Tailscale Serve still maps port 80 — with no manual intervention

### Requirement: A runbook Claude can operate

System SHALL provide a project skill (`.claude/skills/deploy/SKILL.md`), visible once Claude Code starts in the repo, describing these operations: status, deploy (build + reload), restart, stop, bootstrap (pm2 + Tailscale Serve), health-check — along with security guardrails that MUST also be documented in `CLAUDE.md`.

#### Scenario: Claude uses the runbook after starting

- **WHEN** Claude Code is started in the agent-board repo
- **THEN** the `deploy` skill is available and lets Claude perform pm2/Tailscale operations per the documented procedure

#### Scenario: Security guardrails enforced in documentation

- **WHEN** Claude consults the runbook/`CLAUDE.md`
- **THEN** it finds unambiguous prohibitions: never bind `0.0.0.0` in prod, never run `npm run dev` in prod, never expose the application outside the tailnet (no auth + YOLO mode)
