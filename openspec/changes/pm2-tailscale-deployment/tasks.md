## 1. Bind do HOST + zależności runtime

- [x] 1.1 `server/src/config.ts`: dodać `export const HOST = process.env.HOST || "0.0.0.0"`
- [x] 1.2 `server/src/index.ts`: przekazać `hostname: HOST` do `serve({ fetch, port: PORT, hostname: HOST })` i zaktualizować log startowy
- [x] 1.3 `package.json`: przenieść `tsx` z `devDependencies` do `dependencies`; `npm install` i potwierdzić, że nic się nie psuje
- [x] 1.4 Smoke test lokalny: `HOST=127.0.0.1 PORT=3001 npm start`, `curl 127.0.0.1:3001/health`, sprawdzić że na zewnętrznym IP nie odpowiada

## 2. Konfiguracja pm2

- [x] 2.1 Utworzyć `ecosystem.config.cjs`: app `agent-board`, `script: "server/src/index.ts"`, `interpreter: "node"`, `node_args: "--import tsx"`, `cwd`, `env { PORT: 3001, HOST: "127.0.0.1", AGENT_BOARD_DATA_DIR, NODE_ENV: "production" }`, `autorestart: true`
- [x] 2.2 Dodać skrypty npm pomocnicze (np. `start:prod`, `pm2:deploy`) jeśli upraszczają runbook
- [x] 2.3 Lokalny test pm2 (jeśli dostępny): `pm2 start ecosystem.config.cjs`, `pm2 status`, `pm2 logs`, `pm2 reload`, `pm2 delete`

## 3. Ekspozycja przez Tailscale Serve + SPIKE WebSocket

- [ ] 3.1 SPIKE: potwierdzić, że `tailscale serve --bg --http=80 http://127.0.0.1:3001` działa i czy `http:80` nie wymaga włączonego HTTPS/MagicDNS (Open Question z design.md)
- [ ] 3.2 SPIKE: otworzyć aplikację przez `http://<maszyna>:80` w tailnecie i **zweryfikować WebSocket `/ws`** — czy żywy terminal taska działa przez Serve
- [ ] 3.3 Udokumentować wynik spike'a (działa / wymagany fallback) w `DEPLOY.md`

## 4. Runbook operowalny przez Claude

- [x] 4.1 Utworzyć `.claude/skills/deploy/SKILL.md` (name: `deploy`): operacje status / deploy (npm ci + build + `pm2 startOrReload`) / restart / stop / bootstrap (pm2 save+startup, tailscale serve) / health-check
- [x] 4.2 W skillu zawrzeć barierki: nigdy bind `0.0.0.0` w prod, nigdy `npm run dev` w prod, nigdy poza tailnet (brak auth + YOLO), zawsze `HOST=127.0.0.1`
- [x] 4.3 Utworzyć/uzupełnić `CLAUDE.md`: sekcja „Operacje/Deployment" z odwołaniem do skilla `deploy` i powtórzonymi barierkami bezpieczeństwa

## 5. Dokumentacja deploy

- [x] 5.1 Utworzyć `DEPLOY.md`: prereki serwera (pm2 globalnie, tailscale z Serve, python3/make/g++ pod node-pty), procedura `npm ci` → `npm run build` → `pm2 start` → `pm2 save && pm2 startup` → `tailscale serve`
- [x] 5.2 Sekcja weryfikacji (`/health`, dostęp przez tailnet:80, test terminala) i rollback (`pm2 delete`, `tailscale serve … off`)
- [x] 5.3 Sekcja bezpieczeństwa: tailnet jako jedyna granica, zunifikowany origin (frontend+backend razem), zakaz `0.0.0.0`/`npm run dev` w prod
