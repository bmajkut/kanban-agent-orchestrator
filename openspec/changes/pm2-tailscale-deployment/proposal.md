## Why

`agent-board` ma działać na serwerze użytkownika jako trwała usługa, dostępna wyłącznie w sieci Tailscale (za VPN), na porcie 80. Dziś aplikację uruchamia się ręcznie (`npm run dev`/`npm start`), nasłuchuje na `0.0.0.0` i wymaga `tsx`, który jest w `devDependencies`. Dla deploymentu potrzebny jest proces zarządzany przez pm2, bezpieczne związanie do loopbacku, ekspozycja portu 80 przez Tailscale Serve oraz runbook, którego Claude Code użyje po uruchomieniu w repo. Jest to krytyczne ze względu na bezpieczeństwo: aplikacja **nie ma żadnej autoryzacji** i uruchamia agenta w trybie YOLO (`--dangerously-skip-permissions`), więc sieć (tailnet) jest jedyną granicą bezpieczeństwa.

## What Changes

- **Konfiguracja pm2** (`ecosystem.config.cjs`): uruchamia serwer przez `node --import tsx server/src/index.ts`, jeden nadzorowany proces, env (`PORT`, `HOST`, `AGENT_BOARD_DATA_DIR`, `NODE_ENV`), autorestart.
- **Bind do loopbacku w produkcji**: serwer honoruje zmienną `HOST` (domyślnie `0.0.0.0` w dev, ustawiana na `127.0.0.1` w prod). Bez tego aplikacja słucha na wszystkich interfejsach i można ją dosięgnąć z LAN-u z pominięciem Tailscale. Drobna zmiana w `config.ts` i `index.ts`.
- **`tsx` przeniesiony z `devDependencies` do `dependencies`**: runtime uruchamia kod TypeScript, więc `tsx` jest potrzebny w produkcji.
- **Ekspozycja portu 80 przez Tailscale Serve**: `tailscale serve --bg --http=80 http://127.0.0.1:3001` mapuje port 80 w tailnecie na lokalny proces; node nie wiąże portu uprzywilejowanego, brak roota, brak ekspozycji poza tailnet.
- **Zunifikowany origin**: w produkcji backend serwuje zbudowany frontend (`server/public`) + `/api` + `/ws` z jednego procesu; chowając ten jeden proces za VPN chowamy frontend i backend naraz. Zasada: w prod **nie** uruchamiać `npm run dev`.
- **Skill `deploy`** (`.claude/skills/deploy/SKILL.md`): runbook, którego Claude użyje po starcie w repo — status / deploy / restart / stop / bootstrap / health, z barierkami bezpieczeństwa.
- **`CLAUDE.md`**: świadomość operacyjna + twarde barierki (nigdy bind `0.0.0.0` w prod, nigdy `npm run dev` w prod, nigdy poza tailnet).
- **`DEPLOY.md`**: pełna procedura (prereki `node-pty`, build, pm2 start/save/startup, Tailscale Serve, weryfikacja).
- **Spike**: potwierdzenie, że `tailscale serve` przepuszcza WebSocket upgrade dla `/ws` (żywy terminal).

## Capabilities

### New Capabilities
- `service-deployment`: uruchamianie agent-board jako trwałej usługi pm2, związanej do loopbacku, wystawionej na porcie 80 wyłącznie w tailnecie przez Tailscale Serve, z przeżyciem reboota i runbookiem operowalnym przez Claude.

### Modified Capabilities
<!-- Brak zmian wymagań istniejących capability. Bind HOST to dodatek konfiguracyjny, nie zmiana zachowania istniejących speców live-terminal/agent-session. -->

## Impact

- **Kod**: `server/src/config.ts` (+`HOST`), `server/src/index.ts` (`serve({ hostname: HOST })`), `package.json` (`tsx` do `dependencies`).
- **Nowe pliki**: `ecosystem.config.cjs`, `DEPLOY.md`, `CLAUDE.md`, `.claude/skills/deploy/SKILL.md`.
- **Zależności runtime na serwerze**: `pm2` (globalnie), `tailscale` (z funkcją Serve), toolchain do kompilacji `node-pty`/`better-sqlite3` (python3, make, g++).
- **Bezpieczeństwo**: jedyną granicą jest tailnet — żaden interfejs publiczny/LAN nie może dosięgnąć aplikacji (loopback + Tailscale Serve).
- **Bez zmian**: zachowanie aplikacji (kanban, workspace, terminal, diff) pozostaje identyczne; to warstwa uruchomieniowa.
