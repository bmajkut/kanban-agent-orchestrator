# agent-board

Lokalny orchestrator sesji agentów AI (Claude Code) nad gitem — kanban tasków, workspace = git worktree, żywa sesja agenta w terminalu, diff. Alternatywa dla vibe-kanban.

## Stack
- Backend: Node + Hono + WebSocket, `node-pty` (PTY), SQLite (Drizzle), uruchamiany przez `tsx` (TypeScript w runtime).
- Frontend: React + Vite + `@xterm/xterm`, Tailwind. W produkcji serwowany przez backend z `server/public` (jeden origin).
- Dev: `npm run dev` (Vite :5174 + serwer :3001). Build: `npm run build`. Prod: `npm start` / pm2.

## Operacje / Deployment

Wdrożenie na serwerze: usługa **pm2** (`ecosystem.config.cjs`) za **Tailscale** (port 80 w tailnecie).
Pełny runbook: **skill `deploy`** (`.claude/skills/deploy/SKILL.md`) — status / deploy / restart / bootstrap / health.

### ⚠️ Barierki bezpieczeństwa (KRYTYCZNE)

Aplikacja **nie ma autoryzacji** i uruchamia agenta w trybie **YOLO** (`--dangerously-skip-permissions`).
Tailnet (Tailscale) jest **jedyną** granicą bezpieczeństwa. Dlatego:

- **NIGDY** `HOST=0.0.0.0` w produkcji — serwer ma nasłuchiwać tylko na `127.0.0.1` (`HOST` w `ecosystem.config.cjs`).
- **NIGDY** `npm run dev` na produkcji — Vite (5174) byłby drugą, osobno wystawioną powierzchnią.
- **NIGDY** nie wystawiaj poza tailnet (żadnego `tailscale funnel`, port-forwardu, publicznego bindu).
- Jedyne wejście produkcyjne: `tailscale serve --bg --http=80 http://127.0.0.1:3001`.

### Zespół agentów
- Kod: `server/src/team/` (monitor, dyspozytor, reguły cyklu), `server/src/agent/headlessRunner.ts`, `web/src/team/`. Testy: `npm test`.
- **NIGDY** nie dodawaj automatycznego merge ani wdrożeń produkcyjnych — to decyzje użytkownika.
- **NIGDY** nie rozszerzaj zaufanych autorów na obcych bez izolacji agentów (działają w YOLO na koncie systemowym).
- Zapisy na GitHubie wykonuje backend i muszą być idempotentne (znacznik `kao:job`), bo publikacja bywa ponawiana.

## Konfiguracja (env)
- `PORT` (domyślnie 3001), `HOST` (dev `0.0.0.0`, prod `127.0.0.1`).
- `AGENT_BOARD_DATA_DIR` (domyślnie `~/.agent-board`) — baza SQLite.
- `AGENT_BOARD_YOLO` (domyślnie `true`) — tryb bez potwierdzeń agenta.
