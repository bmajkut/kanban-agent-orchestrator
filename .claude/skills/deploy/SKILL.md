---
name: deploy
description: Operuj wdrożeniem agent-board na serwerze przez pm2 za Tailscale (port 80 w tailnecie). Użyj, gdy trzeba zdeployować, zrestartować, zatrzymać, sprawdzić status/logi albo pierwszy raz uruchomić usługę. Działa z ecosystem.config.cjs (bind 127.0.0.1:3001 + Tailscale Serve).
---

# Deploy / operowanie agent-board

agent-board działa jako usługa pm2 z `ecosystem.config.cjs`, nasłuchuje **tylko na `127.0.0.1:3001`**, a port 80 w sieci Tailscale wystawia **Tailscale Service `svc:kao`** (`http://kao.pancake-opah.ts.net/`). Jeden proces serwuje frontend (`server/public`) + `/api` + `/ws`.

> Serwer `vps` używa **Tailscale Services** (VIP), nie zwykłego `tailscale serve` na nazwie hosta — analogicznie do vibe-kanban (`svc:vps-vibekanban`). Nowy service-host wymaga jednorazowej akceptacji w panelu admina (Tailscale → Services → kao → approve host `vps`).

## ⚠️ Barierki bezpieczeństwa (NIGDY nie łam)

Aplikacja **nie ma autoryzacji** i uruchamia agenta w trybie **YOLO** (`--dangerously-skip-permissions`). Tailnet to jedyna granica bezpieczeństwa.

- ✗ NIGDY nie ustawiaj `HOST=0.0.0.0` w produkcji (LAN/publiczny ominąłby VPN).
- ✗ NIGDY nie uruchamiaj `npm run dev` na serwerze produkcyjnym (Vite na 5174 = druga, wystawiona powierzchnia).
- ✗ NIGDY nie publikuj portu poza tailnetem (żadnego `tailscale funnel`, żadnego port-forward na publicznym IP).
- ✓ ZAWSZE `HOST=127.0.0.1` (jest w `ecosystem.config.cjs`).
- ✓ Jedyne wejście to `tailscale serve` na 127.0.0.1:3001.

## Operacje

### Status / logi
```bash
pm2 status agent-board
pm2 logs agent-board --lines 50
curl -s http://127.0.0.1:3001/health         # {"ok":true} lokalnie
curl -s http://kao.pancake-opah.ts.net/health # {"ok":true} przez tailnet (po akceptacji hosta)
tailscale serve status                        # mapowanie svc:kao :80 → 127.0.0.1:3001
```

### Deploy (po zmianach w kodzie / git pull)
```bash
npm ci                  # kompiluje node-pty / better-sqlite3; instaluje też tsx (runtime)
npm run build           # frontend → server/public
pm2 startOrReload ecosystem.config.cjs
```
Uwaga: reload w trybie fork = krótki restart. Żywe sesje terminala (PTY w pamięci) zrywają się, ale `agent_session_id` i logi są w DB — po reconnect terminal wznawia się przez `--resume`.

### Restart / stop
```bash
pm2 reload agent-board     # ponowne wczytanie (krótki blip)
pm2 stop agent-board
pm2 start agent-board
```

### Pierwsze uruchomienie (bootstrap)
```bash
# prereki: node ≥22, pm2 -g, tailscale (zalogowany), python3/make/g++ (pod node-pty)
npm ci && npm run build
pm2 start ecosystem.config.cjs
pm2 save                                       # zapis listy procesów (autostart: systemd pm2-vibe już włączony)
pm2 startup                                    # tylko jeśli unit systemd jeszcze nie istnieje
tailscale serve --service=svc:kao --http=80 http://127.0.0.1:3001
# → następnie zatwierdź host w panelu: Tailscale → Services → kao → approve host `vps`
```

### Health-check pełny
```bash
curl -s http://127.0.0.1:3001/health           # lokalnie
# z urządzenia w tailnecie (po akceptacji hosta w panelu):
curl -s http://kao.pancake-opah.ts.net/health  # przez Tailscale Service na :80
# + otwórz aplikację i terminal taska, by potwierdzić WebSocket /ws przez Serve
```

## Rollback
```bash
pm2 delete agent-board && pm2 save
tailscale serve --service=svc:kao --http=80 off   # wyłącz proxy usługi
tailscale serve clear svc:kao                      # usuń całą konfigurację svc:kao
```

## Diagnostyka
- `EADDRINUSE :3001` → już działa inna instancja (dev?) — `pm2 status`, `ss -ltnp | grep 3001`.
- Pusty ekran / brak frontendu → brak buildu: uruchom `npm run build` (serwer szuka `server/public/index.html`).
- Terminal nie streamuje przez tailnet, a lokalnie działa → problem z WebSocket przez `tailscale serve` (patrz DEPLOY.md, sekcja spike/fallback).
