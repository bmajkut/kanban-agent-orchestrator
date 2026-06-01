## ADDED Requirements

### Requirement: Uruchamianie jako usługa pm2

System SHALL dostarczać konfigurację pm2 (`ecosystem.config.cjs`), która uruchamia serwer jako pojedynczy, nadzorowany proces przez `node --import tsx server/src/index.ts`, z autorestartem i zmiennymi środowiskowymi (`PORT`, `HOST`, `AGENT_BOARD_DATA_DIR`, `NODE_ENV`).

#### Scenario: Start usługi przez pm2

- **WHEN** użytkownik uruchamia `pm2 start ecosystem.config.cjs`
- **THEN** powstaje proces `agent-board` nadzorowany przez pm2, serwujący frontend, `/api` i `/ws`

#### Scenario: Runtime ma dostęp do tsx

- **WHEN** instalowane są zależności produkcyjne
- **THEN** `tsx` jest dostępny (jest w `dependencies`, nie tylko `devDependencies`), więc `node --import tsx` działa bez devDeps

### Requirement: Bind wyłącznie do interfejsu nieosiągalnego spoza tailnetu

System SHALL w konfiguracji produkcyjnej wiązać serwer HTTP/WebSocket do `127.0.0.1` (loopback) poprzez zmienną `HOST`; aplikacja NIE MOŻE w produkcji nasłuchiwać na `0.0.0.0`. Domyślnie (dev) `HOST` MOŻE pozostać `0.0.0.0`.

#### Scenario: Produkcyjny bind na loopback

- **WHEN** usługa startuje z `HOST=127.0.0.1`
- **THEN** serwer nasłuchuje tylko na loopbacku i nie jest osiągalny z LAN-u ani z interfejsu publicznego

#### Scenario: Brak ekspozycji z pominięciem VPN

- **WHEN** ktoś próbuje połączyć się z adresu LAN/publicznego bezpośrednio na port aplikacji
- **THEN** połączenie nie dochodzi do skutku (aplikacja słucha tylko na loopbacku)

### Requirement: Ekspozycja portu 80 wyłącznie w tailnecie przez Tailscale Serve

System SHALL udostępniać aplikację na porcie 80 w sieci Tailscale za pomocą Tailscale Serve (`tailscale serve --bg --http=80 http://127.0.0.1:3001`), bez wiązania portu uprzywilejowanego przez node i bez uprawnień roota dla procesu aplikacji.

#### Scenario: Dostęp przez tailnet na porcie 80

- **WHEN** urządzenie w tailnecie otwiera `http://<maszyna>:80`
- **THEN** Tailscale Serve przekazuje ruch do `127.0.0.1:3001`, a użytkownik widzi aplikację

#### Scenario: Frontend i backend chowane razem

- **WHEN** aplikacja działa w produkcji
- **THEN** ten sam proces (jeden origin) serwuje frontend (`server/public`), `/api` i `/ws`, więc ukrycie tego procesu za VPN chowa frontend i backend jednocześnie; dev-server Vite NIE jest uruchamiany w produkcji

#### Scenario: WebSocket terminala działa przez Serve

- **WHEN** użytkownik w tailnecie otwiera terminal taska (połączenie `/ws`)
- **THEN** Tailscale Serve poprawnie przekazuje WebSocket upgrade i terminal działa na żywo

### Requirement: Przeżycie restartu serwera

System SHALL zapewniać, że usługa i ekspozycja portu 80 wstają automatycznie po reboocie (`pm2 save` + `pm2 startup`; konfiguracja Tailscale Serve trwała w `tailscaled`).

#### Scenario: Po reboocie usługa wraca

- **WHEN** serwer zostaje zrestartowany
- **THEN** pm2 wskrzesza proces `agent-board`, a Tailscale Serve nadal mapuje port 80 — bez ręcznej interwencji

### Requirement: Runbook operowalny przez Claude

System SHALL dostarczać skill projektowy (`.claude/skills/deploy/SKILL.md`) widoczny po uruchomieniu Claude Code w repo, opisujący operacje: status, deploy (build + reload), restart, stop, bootstrap (pm2 + Tailscale Serve), health-check — wraz z barierkami bezpieczeństwa, które MUSZĄ być też udokumentowane w `CLAUDE.md`.

#### Scenario: Claude używa runbooka po starcie

- **WHEN** Claude Code zostaje uruchomiony w repo agent-board
- **THEN** skill `deploy` jest dostępny i pozwala Claude wykonać operacje pm2/Tailscale zgodnie z udokumentowaną procedurą

#### Scenario: Barierki bezpieczeństwa egzekwowane w dokumentacji

- **WHEN** Claude konsultuje runbook/`CLAUDE.md`
- **THEN** znajduje jednoznaczne zakazy: nie wiązać `0.0.0.0` w prod, nie uruchamiać `npm run dev` w prod, nie wystawiać aplikacji poza tailnet (brak auth + tryb YOLO)
