## Context

`agent-board` to lokalny orchestrator sesji agentów AI (zarchiwizowany change `agent-board-v1`). Działa jako jeden proces Node serwujący zbudowany frontend + `/api` + `/ws` (terminal PTY). Użytkownik chce uruchomić go na swoim serwerze jako trwałą usługę pm2, dostępną wyłącznie w sieci Tailscale na porcie 80.

Stan obecny: `serve({ port: PORT })` w `server/src/index.ts` bez `hostname` → bind `0.0.0.0`. `PORT` z env (domyślnie 3001). `tsx` i `vite` są w `devDependencies`. Aplikacja **nie ma autoryzacji** i uruchamia agenta z `--dangerously-skip-permissions` (YOLO). To czyni tailnet jedyną granicą bezpieczeństwa.

## Goals / Non-Goals

**Goals:**
- Uruchomienie jako trwała usługa pm2 (autorestart, przeżycie reboota).
- Port 80 w tailnecie, bez roota i bez wiązania portu uprzywilejowanego przez node.
- Aplikacja nieosiągalna spoza tailnetu (loopback + Tailscale Serve).
- Frontend i backend chowane razem (jeden origin).
- Runbook operowalny przez Claude Code po starcie w repo.

**Non-Goals:**
- Dodawanie autoryzacji w aplikacji (osobny, opcjonalny temat — VPN wystarcza jako warstwa).
- HTTPS/443 (ruch w tailnecie jest już szyfrowany WireGuardem; `http:80` wystarcza).
- Konteneryzacja (Docker), CI/CD, multi-instancja.
- Prekompilacja serwera do JS (świadomie zostajemy przy `tsx` w runtime).

## Decisions

### D1: Ekspozycja portu 80 przez Tailscale Serve (nie bezpośredni bind)
`tailscale serve --bg --http=80 http://127.0.0.1:3001` mapuje port 80 w tailnecie na lokalny proces. **Dlaczego:** brak roota/`setcap` dla node, brak zmiany kodu pod port 80, a bind na loopback z natury izoluje do tailnetu. **Alternatywy (odrzucone):** bezpośredni bind `100.x:80` (wymaga `setcap`/roota + zmiany kodu, kruche przy aktualizacjach node); bind `0.0.0.0:80` (wystawia poza tailnet — niedopuszczalne przy braku auth + YOLO).

### D2: Bind do `127.0.0.1` przez zmienną `HOST`
`serve({ fetch, port: PORT, hostname: HOST })`, gdzie `HOST = process.env.HOST || "0.0.0.0"`. W produkcji pm2 ustawia `HOST=127.0.0.1`. **Dlaczego:** gdyby aplikacja słuchała na `0.0.0.0:3001`, ktoś z LAN-u uderzyłby w `:3001` z pominięciem Tailscale → YOLO-terminal bez auth. Loopback to domyka. Dev zostaje `0.0.0.0` dla wygody (proxy Vite, dostęp z innego urządzenia w sieci lokalnej deva).

### D3: pm2 uruchamia `node --import tsx` (bez prekompilacji)
`ecosystem.config.cjs`: `script: "server/src/index.ts"`, `interpreter: "node"`, `node_args: "--import tsx"`. **Dlaczego:** jeden nadzorowany proces (pm2 widzi prawdziwy proces, nie wrapper), spójne z dev, minimalna konfiguracja. **Konsekwencja:** `tsx` musi być w `dependencies` (D4). **Alternatywa (odrzucona):** esbuild → `dist/index.js`; czystsze, ale dokłada krok buildu serwera — nie teraz.

### D4: `tsx` przeniesiony do `dependencies`
Runtime uruchamia TypeScript, więc `tsx` jest zależnością produkcyjną. **Dlaczego:** `npm ci --omit=dev` nie może wywalić runtime. `vite` zostaje w `devDependencies` (potrzebny tylko do `npm run build`, który robimy mając devDeps obecne w kroku deploy).

### D5: Zunifikowany origin — frontend i backend razem
W produkcji `node` serwuje `server/public` (frontend) oraz `/api` i `/ws` z jednego procesu/portu. **Dlaczego:** chowając jeden proces za VPN, chowamy oba. **Zasada operacyjna:** w produkcji nie uruchamiać `npm run dev` (Vite na 5174 byłby drugą, osobno wystawioną powierzchnią). Egzekwowane przez runbook i `CLAUDE.md`.

### D6: Runbook jako skill projektowy + barierki w CLAUDE.md
`.claude/skills/deploy/SKILL.md` (name: `deploy`) — widoczny na liście skili po starcie Claude w repo; zawiera operacje status/deploy/restart/stop/bootstrap/health. `CLAUDE.md` — sekcja operacyjna z barierkami bezpieczeństwa (zawsze obecna w kontekście). **Dlaczego skill:** „po odpaleniu Claude w repo" skille same się pojawiają, więc Claude od razu wie, że może go użyć. **Dlaczego też CLAUDE.md:** auto-ładowane barierki, by Claude nigdy przypadkiem nie wystawił usługi.

### D7: Persystencja po reboocie
`pm2 save` (zapis listy procesów) + `pm2 startup` (jednostka systemd wskrzeszająca pm2). Konfiguracja Tailscale Serve jest trwała w `tailscaled` (flaga `--bg`). **Dlaczego:** usługa ma wstawać sama; obie warstwy (pm2 i Serve) przeżywają reboot niezależnie.

## Risks / Trade-offs

- **WebSocket przez Tailscale Serve** → terminal to serce produktu. Serve jest transparentnym reverse-proxy i powinien przepuszczać upgrade `/ws`, ale to **spike do potwierdzenia** zaraz po pierwszym uruchomieniu (otworzyć terminal przez `tailnet:80`). Mitygacja gdyby nie działało: fallback na bezpośredni bind (D1 alt) lub `tailscale serve` z jawnym trybem proxy.
- **`tsx` w runtime** (narzut startu, zależność dev-tool w prod) → akceptowalne dla single-user/single-instance; jeśli zacznie przeszkadzać, droga ucieczki to D3-alt (prekompilacja).
- **Brak auth + YOLO za jedyną warstwą VPN** → jeśli ktoś dostanie się do tailnetu (skradziony klucz, węzeł), ma pełny terminal na serwerze. Mitygacja poza zakresem: Tailscale ACL ograniczające dostęp do tej maszyny/portu; opcjonalny auth aplikacyjny jako druga warstwa (odłożone).
- **Bind loopback a Tailscale Serve** → Serve musi działać na tej samej maszynie co aplikacja (proxy do `127.0.0.1`). To założenie deploymentu (jedna maszyna), nie ograniczenie.
- **Toolchain natywny** → `node-pty`/`better-sqlite3` kompilują się przy `npm ci`; serwer potrzebuje `python3`, `make`, `g++`. Udokumentowane w `DEPLOY.md`.

## Migration Plan

1. `npm ci` (kompiluje moduły natywne; obecność devDeps pozwala na krok 2).
2. `npm run build` (frontend → `server/public`).
3. `pm2 start ecosystem.config.cjs` → `pm2 save` → `pm2 startup`.
4. `tailscale serve --bg --http=80 http://127.0.0.1:3001`.
5. Weryfikacja: `curl 127.0.0.1:3001/health`; otwarcie `http://<maszyna>:80` w tailnecie; **test terminala `/ws`** (spike).

Rollback: `pm2 delete agent-board`; `tailscale serve --http=80 off` (lub reset konfiguracji Serve).

## Open Questions

- Czy `tailscale serve` w tej wersji wymaga włączonego HTTPS/MagicDNS, by serwować również na `--http=80`, czy `http:80` działa samodzielnie? (rozstrzyga spike przy pierwszym uruchomieniu).
- Czy użytkownik chce dodatkowo wariant 443/HTTPS przez Serve (darmowe certy) — poza zakresem v1, łatwo dodać.
