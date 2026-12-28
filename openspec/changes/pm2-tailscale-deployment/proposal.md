## Why

`agent-board` needs to run on the user's server as a persistent service, reachable only over the Tailscale network (behind a VPN), on port 80. Today the application is started manually (`npm run dev`/`npm start`), listens on `0.0.0.0`, and requires `tsx`, which sits in `devDependencies`. Deployment needs a process managed by pm2, a safe bind to loopback, port 80 exposure via Tailscale Serve, and a runbook that Claude Code can use once it's running in the repo. This is security-critical: the application has **no authorization at all** and runs the agent in YOLO mode (`--dangerously-skip-permissions`), so the network (tailnet) is the only security boundary.

## What Changes

- **pm2 configuration** (`ecosystem.config.cjs`): runs the server via `node --import tsx server/src/index.ts`, a single supervised process, env vars (`PORT`, `HOST`, `AGENT_BOARD_DATA_DIR`, `NODE_ENV`), autorestart.
- **Bind to loopback in production**: the server honors the `HOST` variable (defaults to `0.0.0.0` in dev, set to `127.0.0.1` in prod). Without this the application listens on every interface and can be reached from the LAN, bypassing Tailscale. A small change in `config.ts` and `index.ts`.
- **`tsx` moved from `devDependencies` to `dependencies`**: the runtime executes TypeScript code, so `tsx` is needed in production.
- **Port 80 exposure via Tailscale Serve**: `tailscale serve --bg --http=80 http://127.0.0.1:3001` maps port 80 on the tailnet to the local process; node never binds a privileged port, no root needed, no exposure outside the tailnet.
- **Unified origin**: in production the backend serves the built frontend (`server/public`) + `/api` + `/ws` from a single process; hiding this one process behind the VPN hides the frontend and backend together. Rule: never run `npm run dev` in prod.
- **`deploy` skill** (`.claude/skills/deploy/SKILL.md`): a runbook for Claude to use once started in the repo — status / deploy / restart / stop / bootstrap / health, with security guardrails.
- **`CLAUDE.md`**: operational awareness + hard guardrails (never bind `0.0.0.0` in prod, never `npm run dev` in prod, never expose outside the tailnet).
- **`DEPLOY.md`**: the full procedure (`node-pty` prerequisites, build, pm2 start/save/startup, Tailscale Serve, verification).
- **Spike**: confirm that `tailscale serve` passes through the WebSocket upgrade for `/ws` (the live terminal).

## Capabilities

### New Capabilities
- `service-deployment`: running agent-board as a persistent pm2 service, bound to loopback, exposed on port 80 only within the tailnet via Tailscale Serve, surviving reboots, with a runbook Claude can operate.

### Modified Capabilities
<!-- No changes to requirements of existing capabilities. The HOST bind is a configuration addition, not a behavior change to the existing live-terminal/agent-session specs. -->

## Impact

- **Code**: `server/src/config.ts` (+`HOST`), `server/src/index.ts` (`serve({ hostname: HOST })`), `package.json` (`tsx` moved to `dependencies`).
- **New files**: `ecosystem.config.cjs`, `DEPLOY.md`, `CLAUDE.md`, `.claude/skills/deploy/SKILL.md`.
- **Server runtime dependencies**: `pm2` (global), `tailscale` (with Serve), the toolchain to compile `node-pty`/`better-sqlite3` (python3, make, g++).
- **Security**: the tailnet is the only boundary — no public/LAN interface can reach the application (loopback + Tailscale Serve).
- **No change**: application behavior (kanban, workspace, terminal, diff) stays identical; this is purely the run layer.
