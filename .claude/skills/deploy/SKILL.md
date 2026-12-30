---
name: deploy
description: Operate the agent-board deployment on the server via pm2 behind Tailscale (port 80 on the tailnet). Use when you need to deploy, restart, stop, check status/logs, or bootstrap the service for the first time. Works with ecosystem.config.cjs (bind 127.0.0.1:3001 + Tailscale Serve).
---

# Deploy / operate agent-board

agent-board runs as a pm2 service using `ecosystem.config.cjs`, listening **only on `127.0.0.1:3001`**, while port 80 on the tailnet is exposed via **Tailscale Service `svc:kao`** (`http://kao.pancake-opah.ts.net/`). One process serves the frontend (`server/public`) + `/api` + `/ws`.

> The `vps` server uses **Tailscale Services** (VIP), not a plain `tailscale serve` on the hostname — the same way vibe-kanban does (`svc:vps-vibekanban`). A new service-host requires one-time approval in the admin console (Tailscale → Services → kao → approve host `vps`).

## ⚠️ Security guardrails (NEVER break these)

The application has **no authorization** and runs the agent in **YOLO mode** (`--dangerously-skip-permissions`). The tailnet is the only security boundary.

- ✗ NEVER set `HOST=0.0.0.0` in production (LAN/public would bypass the VPN).
- ✗ NEVER run `npm run dev` on the production server (Vite on 5174 = a second, exposed surface).
- ✗ NEVER publish the port outside the tailnet (no `tailscale funnel`, no port-forward to a public IP).
- ✓ ALWAYS `HOST=127.0.0.1` (already set in `ecosystem.config.cjs`).
- ✓ The only entry point is `tailscale serve` on 127.0.0.1:3001.

## Operations

### Status / logs
```bash
pm2 status agent-board
pm2 logs agent-board --lines 50
curl -s http://127.0.0.1:3001/health         # {"ok":true} locally
curl -s http://kao.pancake-opah.ts.net/health # {"ok":true} via tailnet (after host approval)
tailscale serve status                        # svc:kao :80 → 127.0.0.1:3001 mapping
```

### Deploy (after code changes / git pull)
```bash
npm ci                  # compiles node-pty / better-sqlite3; also installs tsx (runtime)
npm run build           # frontend → server/public
pm2 startOrReload ecosystem.config.cjs
```
Note: fork-mode reload = a brief restart that stops every running agent (pm2 sends a `shutdown` message; the server kills each agent's process tree first). Conversation ids and logs live in the DB — agents don't restart by themselves; each workspace offers **Resume conversation**. Before a restart, check with the user whether agents are mid-task (`GET /api/workspaces` → `live: true`, `runtimeStatus: "running"`).

> First deployment of a version with the agent team: back up the database first, then check `gh auth status` (DEPLOY.md → "Agent team").

### Restart / stop
```bash
pm2 reload agent-board     # reload in place (brief blip)
pm2 stop agent-board
pm2 start agent-board
```

### First run (bootstrap)
```bash
# prerequisites: node >=22, pm2 -g, tailscale (logged in), python3/make/g++ (for node-pty)
npm ci && npm run build
pm2 start ecosystem.config.cjs
pm2 save                                       # persists the process list (autostart: pm2-vibe systemd unit already enabled)
pm2 startup                                    # only if the systemd unit doesn't exist yet
tailscale serve --service=svc:kao --http=80 http://127.0.0.1:3001
# → then approve the host in the admin console: Tailscale → Services → kao → approve host `vps`
```

### Full health check
```bash
curl -s http://127.0.0.1:3001/health           # locally
# from a device on the tailnet (after approving the host in the admin console):
curl -s http://kao.pancake-opah.ts.net/health  # via the Tailscale Service on :80
# + open the app and a task's terminal to confirm the /ws WebSocket works through Serve
```

## Rollback
```bash
pm2 delete agent-board && pm2 save
tailscale serve --service=svc:kao --http=80 off   # turn off the service proxy
tailscale serve clear svc:kao                      # remove all svc:kao configuration
```

## Troubleshooting
- `EADDRINUSE :3001` → another instance is already running (dev?) — `pm2 status`, `ss -ltnp | grep 3001`.
- Blank screen / no frontend → no build: run `npm run build` (the server looks for `server/public/index.html`).
- Terminal doesn't stream over the tailnet but works locally → WebSocket issue through `tailscale serve` (see DEPLOY.md, spike/fallback section).
