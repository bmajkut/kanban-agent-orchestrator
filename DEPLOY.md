# Deployment — agent-board behind Tailscale (pm2, port 80)

agent-board runs as a **pm2** service, listening only on `127.0.0.1:3001`, while port **80 on the tailnet** is exposed via a **Tailscale Service** (`svc:kao`, reachable at `http://kao.pancake-opah.ts.net/`). One process serves the frontend + `/api` + `/ws`.

> On this server (`vps`), tailnet traffic goes through **Tailscale Services** (VIP), the same way vibe-kanban does (`svc:vps-vibekanban`) — not a plain `tailscale serve` on the hostname. Each new service-host requires **one-time approval in the admin console** (Tailscale → Services → kao → approve host `vps`).

> ⚠️ **Security.** The application has **no authorization** and runs the agent in YOLO mode
> (`--dangerously-skip-permissions`). The tailnet is the **only** security boundary.
> Never `HOST=0.0.0.0` in prod, never `npm run dev` in prod, never expose it outside the tailnet.

## Architecture

```
  device on the tailnet ──http://<machine>:80──►  tailscaled (Serve)
                                                        │ proxy
                                                        ▼
                                          pm2 → node --import tsx server/src/index.ts
                                                  bind 127.0.0.1:3001
                                                  ├─ /            frontend (server/public)
                                                  ├─ /api         REST
                                                  ├─ /mcp         MCP server for Claude
                                                  ├─ /ws          terminal (WebSocket/PTY)
                                                  └─ /ws/events   live agent statuses (WebSocket)
  LAN / public internet → cannot reach it (loopback + no bind on 0.0.0.0)
```

Frontend and backend are a **single origin** — hiding this one process behind the VPN hides both.

## Server requirements

- Node ≥ 22, npm
- `pm2` installed globally: `npm i -g pm2`
- `tailscale` installed and logged in (`tailscale up`), with Serve available
- Toolchain to compile native modules (`node-pty`, `better-sqlite3`): `python3`, `make`, `g++`
  (e.g. Debian/Ubuntu: `sudo apt install -y build-essential python3`)
- `git` (with worktree support) and `claude` (Claude Code CLI) — workspaces start the agent
- For the agent team: `gh` logged in on the account that runs pm2 (`gh auth status`) and a working `git push` to `origin`
- Project repositories must already exist on the server at the paths you point the app to (`repo_path`) — or a project can have no repository at all (its workspaces are plain folders)

## First run (bootstrap)

```bash
cd /path/to/agent-board
npm ci                 # installs dependencies (incl. tsx runtime) and compiles native modules
npm run build           # frontend → server/public

pm2 start ecosystem.config.cjs
pm2 save               # persists the process list
pm2 startup            # prints a systemd command to paste — run it (autostart on reboot)
                       # (on this server the pm2-vibe systemd unit is already enabled — `pm2 save` is enough)

# Wystawienie jako Tailscale Service na porcie 80:
tailscale serve --service=svc:kao --http=80 http://127.0.0.1:3001
# ↑ konfiguruje proxy i rozgłasza host jako proxy usługi svc:kao.
#   Następnie ZATWIERDŹ host w panelu admina: Tailscale → Services → kao → approve host `vps`.
```

Verify:
```bash
curl -s http://127.0.0.1:3001/health           # {"ok":true}  (locally)
tailscale serve status                           # svc:kao :80 → 127.0.0.1:3001 mapping
curl -s http://kao.pancake-opah.ts.net/health   # {"ok":true}  (via tailnet, AFTER host approval)
# from another device on the tailnet: http://kao.pancake-opah.ts.net/  and open a task's terminal
```

## Updating (after git pull)

```bash
npm ci && npm run build
pm2 startOrReload ecosystem.config.cjs
```
Fork-mode reload = a brief restart. pm2 asks the server to shut down (`shutdown_with_message`),
and it stops every agent's whole process tree before exiting. Conversation ids and terminal
history live in SQLite — after the restart, each workspace offers **Resume conversation**
(agents never start by themselves). On startup the server also trims old terminal history,
compacts the database when it has a lot of free space, and (on Windows) kills agent processes
orphaned by a crash.

## Agent team

- Before the first deployment of a version with the agent team, back up the database: `sqlite3 ~/.agent-board/agent-board.db ".backup $HOME/agent-board-backup.db"`. Schema changes are additive and automation is off by default.
- Restarting while agents work is safe: interrupted actions go back to the queue and resume their session. The exception is a staging deployment in progress — it is not retried and waits for the user's decision.
- Only one process runs the team on a given database. `npm run dev` next to pm2 shows "run by another KAO process".
- Troubleshooting: `pm2 logs agent-board | grep team`, the sync status in the "Automation" dialog, runs in the agent's history.

## Spike: WebSocket through Tailscale Serve

The terminal runs over WebSocket (`/ws`). On first deploy, **verify** that Tailscale Serve
passes the upgrade through:

1. Open `http://<tailnet-machine>/` on the tailnet.
2. Go to task → workspace → the **Terminal** tab.
3. You should see live agent output and it should react to keyboard input.

- ✅ Works → done.
- ❌ No output, but it works **locally** (`curl 127.0.0.1:3001/health` + terminal on localhost) →
  a WS proxying issue in Serve. Fallback:
  - check the version: `tailscale version` (newer versions proxy WS transparently),
  - alternatively, bind directly to the tailscale address (requires `setcap` on node or
    root, plus `HOST=<tailscale-address>` + `PORT=80` — see design.md, decision D1 alternative).

> Note: `tailscale serve --http=80` serves plaintext within the tailnet; the traffic is still
> encrypted by WireGuard. If you'd rather have HTTPS/443 with a free cert: `tailscale serve --bg 3001`
> (defaults to 443) instead of `--http=80`.
>
> Browsers only allow **desktop notifications** ("an agent is waiting for you") on HTTPS. Over the
> http/80 entry point the tab title, tab icon and sound alerts work; desktop notifications need the
> HTTPS variant above.

## Rollback

```bash
pm2 delete agent-board && pm2 save
tailscale serve --service=svc:kao --http=80 off   # turn off the service proxy
tailscale serve clear svc:kao                      # remove all svc:kao configuration
```

## Operating it via Claude

This repo includes a **`deploy`** skill (`.claude/skills/deploy/SKILL.md`) — once Claude Code is
running in this directory, just ask for status/deploy/restart, and Claude will use the commands
above while respecting the security guardrails (also documented in `CLAUDE.md`).
