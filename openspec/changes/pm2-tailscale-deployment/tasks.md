## 1. Bind to HOST + runtime dependencies

- [x] 1.1 `server/src/config.ts`: add `export const HOST = process.env.HOST || "0.0.0.0"`
- [x] 1.2 `server/src/index.ts`: pass `hostname: HOST` to `serve({ fetch, port: PORT, hostname: HOST })` and update the startup log
- [x] 1.3 `package.json`: move `tsx` from `devDependencies` to `dependencies`; `npm install` and confirm nothing breaks
- [x] 1.4 Local smoke test: `HOST=127.0.0.1 PORT=3001 npm start`, `curl 127.0.0.1:3001/health`, verify it doesn't respond on an external IP

## 2. pm2 configuration

- [x] 2.1 Create `ecosystem.config.cjs`: app `agent-board`, `script: "server/src/index.ts"`, `interpreter: "node"`, `node_args: "--import tsx"`, `cwd`, `env { PORT: 3001, HOST: "127.0.0.1", AGENT_BOARD_DATA_DIR, NODE_ENV: "production" }`, `autorestart: true`
- [x] 2.2 Add helper npm scripts (e.g. `start:prod`, `pm2:deploy`) if they simplify the runbook
- [x] 2.3 Local pm2 test (if available): `pm2 start ecosystem.config.cjs`, `pm2 status`, `pm2 logs`, `pm2 reload`, `pm2 delete`

## 3. Exposure via Tailscale Serve + WebSocket SPIKE

- [ ] 3.1 SPIKE: confirm that `tailscale serve --bg --http=80 http://127.0.0.1:3001` works and whether `http:80` requires HTTPS/MagicDNS enabled (Open Question from design.md)
- [ ] 3.2 SPIKE: open the application via `http://<machine>:80` on the tailnet and **verify the `/ws` WebSocket** — does a task's live terminal work through Serve
- [ ] 3.3 Document the spike result (works / fallback required) in `DEPLOY.md`

## 4. Runbook operable by Claude

- [x] 4.1 Create `.claude/skills/deploy/SKILL.md` (name: `deploy`): status / deploy (npm ci + build + `pm2 startOrReload`) / restart / stop / bootstrap (pm2 save+startup, tailscale serve) / health-check operations
- [x] 4.2 Include guardrails in the skill: never bind `0.0.0.0` in prod, never `npm run dev` in prod, never expose outside the tailnet (no auth + YOLO), always `HOST=127.0.0.1`
- [x] 4.3 Create/update `CLAUDE.md`: an "Operations/Deployment" section referencing the `deploy` skill and repeating the security guardrails

## 5. Deployment documentation

- [x] 5.1 Create `DEPLOY.md`: server prerequisites (pm2 globally, tailscale with Serve, python3/make/g++ for node-pty), procedure `npm ci` → `npm run build` → `pm2 start` → `pm2 save && pm2 startup` → `tailscale serve`
- [x] 5.2 Verification section (`/health`, access via tailnet:80, terminal test) and rollback (`pm2 delete`, `tailscale serve … off`)
- [x] 5.3 Security section: the tailnet as the only boundary, unified origin (frontend+backend together), banning `0.0.0.0`/`npm run dev` in prod
