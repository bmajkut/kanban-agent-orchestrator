# Deployment — agent-board za Tailscale (pm2, port 80)

agent-board uruchamiany jako usługa **pm2**, nasłuchujący wyłącznie na `127.0.0.1:3001`, a port **80 w sieci Tailscale** wystawia **Tailscale Service** (`svc:kao`, dostępna jako `http://kao.pancake-opah.ts.net/`). Jeden proces serwuje frontend + `/api` + `/ws`.

> Na tym serwerze (`vps`) ruch w tailnecie idzie przez **Tailscale Services** (VIP), tak samo jak vibe-kanban (`svc:vps-vibekanban`) — nie przez zwykły `tailscale serve` na nazwie hosta. Każdy nowy service-host wymaga **jednorazowej akceptacji w panelu admina** (Tailscale → Services → kao → zatwierdź host `vps`).

> ⚠️ **Bezpieczeństwo.** Aplikacja **nie ma autoryzacji** i uruchamia agenta w trybie YOLO
> (`--dangerously-skip-permissions`). Tailnet to **jedyna** granica bezpieczeństwa.
> Nigdy `HOST=0.0.0.0` w prod, nigdy `npm run dev` w prod, nigdy poza tailnet.

## Architektura

```
  urządzenie w tailnecie ──http://<maszyna>:80──►  tailscaled (Serve)
                                                        │ proxy
                                                        ▼
                                          pm2 → node --import tsx server/src/index.ts
                                                  bind 127.0.0.1:3001
                                                  ├─ /            frontend (server/public)
                                                  ├─ /api         REST
                                                  └─ /ws          terminal (WebSocket/PTY)
  LAN / internet publiczny → NIE dosięga (loopback + brak portu na 0.0.0.0)
```

Frontend i backend to **jeden origin** — ukrycie tego procesu za VPN chowa oba.

## Wymagania na serwerze

- Node ≥ 22, npm
- `pm2` globalnie: `npm i -g pm2`
- `tailscale` zainstalowany i zalogowany (`tailscale up`), z dostępną funkcją Serve
- Toolchain do kompilacji modułów natywnych (`node-pty`, `better-sqlite3`): `python3`, `make`, `g++`
  (np. Debian/Ubuntu: `sudo apt install -y build-essential python3`)
- `git` (z obsługą worktree) oraz `claude` (Claude Code CLI) — workspace’y odpalają agenta
- Repozytoria projektów muszą istnieć na serwerze pod ścieżkami, które wskażesz w aplikacji (`repo_path`)

## Pierwsze uruchomienie (bootstrap)

```bash
cd /ścieżka/do/agent-board
npm ci                 # instaluje zależności (w tym tsx — runtime) i kompiluje moduły natywne
npm run build          # frontend → server/public

pm2 start ecosystem.config.cjs
pm2 save               # zapisuje listę procesów
pm2 startup            # wypisze komendę systemd do wklejenia — wykonaj ją (autostart po reboocie)
                       # (na tym serwerze systemd unit pm2-vibe jest już włączony — wystarczy `pm2 save`)

# Wystawienie jako Tailscale Service na porcie 80:
tailscale serve --service=svc:kao --http=80 http://127.0.0.1:3001
# ↑ konfiguruje proxy i rozgłasza host jako proxy usługi svc:kao.
#   Następnie ZATWIERDŹ host w panelu admina: Tailscale → Services → kao → approve host `vps`.
```

Sprawdź:
```bash
curl -s http://127.0.0.1:3001/health           # {"ok":true}  (lokalnie)
tailscale serve status                           # mapowanie svc:kao :80 → 127.0.0.1:3001
curl -s http://kao.pancake-opah.ts.net/health   # {"ok":true}  (przez tailnet, PO akceptacji hosta)
# z innego urządzenia w tailnecie: http://kao.pancake-opah.ts.net/  oraz otwórz terminal taska
```

## Aktualizacja (po git pull)

```bash
npm ci && npm run build
pm2 startOrReload ecosystem.config.cjs
```
Reload w trybie fork = krótki restart. Żywe sesje terminala (PTY w pamięci) zrywają się, ale
`agent_session_id` i logi są w SQLite — po ponownym wejściu terminal wznawia się przez `--resume`.

## Spike: WebSocket przez Tailscale Serve

Terminal działa po WebSocket (`/ws`). Po pierwszym uruchomieniu **zweryfikuj**, że Tailscale Serve
przepuszcza upgrade:

1. Otwórz `http://<maszyna-tailnet>/` w tailnecie.
2. Wejdź w task → workspace → zakładka **Terminal**.
3. Powinien pojawić się żywy output agenta i reagować na klawiaturę.

- ✅ Działa → gotowe.
- ❌ Output nie leci, a **lokalnie** (`curl 127.0.0.1:3001/health` + terminal na localhost) działa →
  problem z proxy WS w Serve. Fallback:
  - sprawdź wersję: `tailscale version` (nowsze wersje proxują WS transparentnie),
  - alternatywnie wystaw przez bezpośredni bind na adres tailscale (wymaga `setcap` na node lub
    roota oraz `HOST=<adres-tailscale>` + `PORT=80` — patrz design.md, decyzja D1 alternatywa).

> Uwaga: `tailscale serve --http=80` serwuje plaintext w obrębie tailnetu; ruch i tak jest
> szyfrowany WireGuardem. Jeśli wolisz HTTPS/443 z darmowym certem: `tailscale serve --bg 3001`
> (domyślnie 443) zamiast `--http=80`.

## Rollback

```bash
pm2 delete agent-board && pm2 save
tailscale serve --service=svc:kao --http=80 off   # wyłącz proxy usługi
tailscale serve clear svc:kao                      # usuń całą konfigurację svc:kao
```

## Operowanie przez Claude

W repo jest skill **`deploy`** (`.claude/skills/deploy/SKILL.md`) — po uruchomieniu Claude Code w tym
katalogu wystarczy poprosić o status/deploy/restart, a Claude użyje powyższych komend z zachowaniem
barierek bezpieczeństwa (opisanych też w `CLAUDE.md`).
