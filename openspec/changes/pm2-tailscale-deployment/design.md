## Context

`agent-board` is a local orchestrator for AI agent sessions (archived change `agent-board-v1`). It runs as a single Node process serving the built frontend + `/api` + `/ws` (PTY terminal). The user wants to run it on their server as a persistent pm2 service, reachable only over the Tailscale network on port 80.

Current state: `serve({ port: PORT })` in `server/src/index.ts` has no `hostname` → binds `0.0.0.0`. `PORT` comes from env (defaults to 3001). `tsx` and `vite` sit in `devDependencies`. The application **has no authorization** and runs the agent with `--dangerously-skip-permissions` (YOLO). That makes the tailnet the only security boundary.

## Goals / Non-Goals

**Goals:**
- Run as a persistent pm2 service (autorestart, survives reboots).
- Port 80 on the tailnet, without root and without node binding a privileged port.
- Application unreachable from outside the tailnet (loopback + Tailscale Serve).
- Frontend and backend hidden together (single origin).
- A runbook Claude Code can operate once started in the repo.

**Non-Goals:**
- Adding authorization to the application (a separate, optional topic — the VPN is sufficient as a layer).
- HTTPS/443 (traffic within the tailnet is already WireGuard-encrypted; `http:80` is sufficient).
- Containerization (Docker), CI/CD, multi-instance.
- Precompiling the server to JS (deliberately staying with `tsx` at runtime).

## Decisions

### D1: Expose port 80 via Tailscale Serve (not a direct bind)
`tailscale serve --bg --http=80 http://127.0.0.1:3001` maps port 80 on the tailnet to the local process. **Why:** no root/`setcap` needed for node, no code change for port 80, and a loopback bind inherently isolates to the tailnet. **Alternatives (rejected):** direct bind to `100.x:80` (requires `setcap`/root + code changes, fragile across node updates); bind to `0.0.0.0:80` (exposes outside the tailnet — unacceptable with no auth + YOLO).

### D2: Bind to `127.0.0.1` via the `HOST` variable
`serve({ fetch, port: PORT, hostname: HOST })`, where `HOST = process.env.HOST || "0.0.0.0"`. In production pm2 sets `HOST=127.0.0.1`. **Why:** if the application listened on `0.0.0.0:3001`, anyone on the LAN could hit `:3001` directly, bypassing Tailscale → a YOLO terminal with no auth. Loopback closes that off. Dev stays `0.0.0.0` for convenience (Vite proxy, access from another device on the dev's local network).

### D3: pm2 runs `node --import tsx` (no precompilation)
`ecosystem.config.cjs`: `script: "server/src/index.ts"`, `interpreter: "node"`, `node_args: "--import tsx"`. **Why:** a single supervised process (pm2 sees the real process, not a wrapper), consistent with dev, minimal configuration. **Consequence:** `tsx` must be in `dependencies` (D4). **Alternative (rejected):** esbuild → `dist/index.js`; cleaner, but adds a server build step — not now.

### D4: `tsx` moved to `dependencies`
The runtime executes TypeScript, so `tsx` is a production dependency. **Why:** `npm ci --omit=dev` must not break the runtime. `vite` stays in `devDependencies` (only needed for `npm run build`, which we run with devDeps present at deploy time).

### D5: Unified origin — frontend and backend together
In production, `node` serves `server/public` (frontend) as well as `/api` and `/ws` from a single process/port. **Why:** hiding one process behind the VPN hides both. **Operating rule:** never run `npm run dev` in production (Vite on 5174 would be a second, separately exposed surface). Enforced by the runbook and `CLAUDE.md`.

### D6: Runbook as a project skill + guardrails in CLAUDE.md
`.claude/skills/deploy/SKILL.md` (name: `deploy`) — appears in the skill list once Claude starts in the repo; covers status/deploy/restart/stop/bootstrap/health operations. `CLAUDE.md` — an operational section with security guardrails (always present in context). **Why a skill:** skills surface automatically "once Claude starts in the repo," so Claude immediately knows it can use it. **Why also CLAUDE.md:** auto-loaded guardrails so Claude never accidentally exposes the service.

### D7: Persistence across reboots
`pm2 save` (persists the process list) + `pm2 startup` (a systemd unit that resurrects pm2). The Tailscale Serve configuration persists in `tailscaled` (the `--bg` flag). **Why:** the service should come back up on its own; both layers (pm2 and Serve) survive a reboot independently.

## Risks / Trade-offs

- **WebSocket over Tailscale Serve** → the terminal is the heart of the product. Serve is a transparent reverse proxy and should pass through the `/ws` upgrade, but this is a **spike to confirm** right after the first deployment (open a terminal via `tailnet:80`). Mitigation if it doesn't work: fall back to a direct bind (D1 alt) or `tailscale serve` with explicit proxy mode.
- **`tsx` at runtime** (startup overhead, a dev-tool dependency in prod) → acceptable for single-user/single-instance; if it becomes a problem, the escape hatch is D3-alt (precompilation).
- **No auth + YOLO behind the sole VPN layer** → if someone gets into the tailnet (a stolen key, a compromised node), they get a full terminal on the server. Mitigation out of scope here: Tailscale ACLs restricting access to this machine/port; an optional application-level auth layer (deferred).
- **Loopback bind vs. Tailscale Serve** → Serve must run on the same machine as the application (it proxies to `127.0.0.1`). That's a deployment assumption (single machine), not a limitation.
- **Native toolchain** → `node-pty`/`better-sqlite3` compile during `npm ci`; the server needs `python3`, `make`, `g++`. Documented in `DEPLOY.md`.

## Migration Plan

1. `npm ci` (compiles native modules; devDeps being present enables step 2).
2. `npm run build` (frontend → `server/public`).
3. `pm2 start ecosystem.config.cjs` → `pm2 save` → `pm2 startup`.
4. `tailscale serve --bg --http=80 http://127.0.0.1:3001`.
5. Verification: `curl 127.0.0.1:3001/health`; open `http://<machine>:80` on the tailnet; **test the `/ws` terminal** (spike).

Rollback: `pm2 delete agent-board`; `tailscale serve --http=80 off` (or reset the Serve configuration).

## Open Questions

- Does this version of `tailscale serve` require HTTPS/MagicDNS enabled to also serve on `--http=80`, or does `http:80` work standalone? (resolved by the spike on first deployment).
- Does the user also want a 443/HTTPS variant via Serve (free certs) — out of scope for v1, easy to add later.
