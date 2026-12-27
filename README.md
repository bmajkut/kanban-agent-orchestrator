# agent-board

Lokalny orchestrator sesji agentów AI (Claude Code) nad gitem — alternatywa dla [vibe-kanban](https://github.com/BloopAI/vibe-kanban).

Kanban tasków → każdy task ma wiele **workspace’ów**, każdy workspace to **git worktree** z **żywą, interaktywną sesją Claude Code** w terminalu. Podgląd diffa, powrót do sesji po ID, maksymalna automatyzacja (utworzenie workspace’a od razu tworzy worktree i odpala agenta z opisem taska jako pierwszym promptem).

```
PROJECT (repo na dysku) ─┬─ TASK ─┬─ WORKSPACE = worktree + sesja Claude (PTY)
                         │        ├─ WORKSPACE = worktree + sesja Claude
   kanban, etapy         │        └─ ...
   definiowalne          └─ TASK ─ ...
```

## ⚠️ Bezpieczeństwo — przeczytaj przed wystawieniem

Aplikacja **nie ma żadnej autoryzacji** i uruchamia agenta w trybie **YOLO**
(`--dangerously-skip-permissions` — Claude wykonuje polecenia bez pytania o zgodę).

> **Kto dosięgnie portu, ma na Twoim serwerze interaktywny terminal z auto-akceptacją.**
> Uruchamiaj wyłącznie za VPN (Tailscale). Nigdy nie wystawiaj publicznie ani na `0.0.0.0` w produkcji.

Pełna procedura bezpiecznego uruchomienia: **[DEPLOY.md](./DEPLOY.md)**. Skrót dla Claude Code: skill **`deploy`** (`.claude/skills/deploy/SKILL.md`) + barierki w **[CLAUDE.md](./CLAUDE.md)**.

## Funkcje

- Projekty z przypisanym katalogiem repo git i gałęzią bazową
- Kanban z definiowalnymi etapami; taski z opisem i priorytetem (opis = pierwszy prompt agenta)
- Wiele workspace’ów per task; workspace = git worktree (nowa lub istniejąca gałąź)
- Żywy terminal Claude Code (xterm + WebSocket + PTY) z bufrem/replay
- Podgląd diffa worktree (`base...HEAD` + niezacommitowane)
- Cykl życia workspace: archiwizuj (zwolnij dysk, zachowaj historię) / wznów / usuń
- Kaskadowe usuwanie taska (worktree + historia, opcjonalnie gałęzie)
- Powrót do sesji agenta po `session_id` (`--resume`)
- **Zespół agentów** per projekt, który sam prowadzi cykl pracy nad repo na GitHubie (niżej)

## Zespół agentów

Kolumna „Zespół” na boardzie. Monitor co 2 minuty odczytuje GitHuba (`gh`), a dyspozytor w backendzie uruchamia agentów nieinteraktywnie (`claude -p`, w ramach subskrypcji):

```
issue → Triage → task → Developer → draft PR → Reviewer ⇄ poprawki → Twój merge
      → Release (staging) → Tester → zamknięcie issue / nowe issues
```

1. **Utwórz zespół** na boardzie i opisz zachowanie agentów (karta agenta → „Zachowanie”).
2. W **Automatyzacja** sprawdź etapy, opcjonalnie ustaw staging, i kliknij **Włącz**.
3. Sprawy do decyzji zbiera widok **Czeka na mnie**. Przycisk **Stop** zatrzymuje wszystkich agentów.

- Issue odłożone przez Triage zostaje na GitHubie z komentarzem. Twój nowy komentarz albo „Triage ponownie” uruchamia kolejną ocenę.
- Własnych agentów dodaje „+ Agent”: wybierasz, kiedy działają, co robią z wynikiem i czy blokują PR.
- KAO nigdy nie robi merge ani wdrożenia na produkcję.

> **Bezpieczeństwo:** Developer, Tester i agenci z pełnymi uprawnieniami działają na Twoim koncie systemowym. Zaufanymi autorami mogą być tylko osoby, którym dał(a)byś dostęp do serwera. Włącz na GitHubie ochronę gałęzi głównej. Repo otwarte na obcych wymaga wcześniej izolacji agentów.

## Stack

TypeScript full-stack: **Node + Hono + WebSocket + node-pty**, **SQLite (Drizzle)**, **React + Vite + @xterm/xterm + Tailwind**. W produkcji backend serwuje zbudowany frontend (jeden origin).

## Wymagania

- Node ≥ 22, `git` (z obsługą worktree)
- **Claude Code CLI** (`claude`) zalogowany na hoście
- Dla zespołu agentów: **GitHub CLI** (`gh`) zalogowane, z prawem zapisu do repo, oraz `git push` do `origin` bez pytania o hasło
- Do kompilacji modułów natywnych (`node-pty`, `better-sqlite3`): `python3`, `make`, `g++`

## Szybki start (dev)

```bash
npm install
npm run dev        # backend :3001 + Vite :5174 (proxy /api, /ws)
```
Testy: `npm test` (atrapy `gh` i `claude`, osobna baza). Otwórz http://localhost:5174 → utwórz projekt (wskaż katalog swojego repo) → task → workspace.

## Produkcja (serwer, za Tailscale, port 80)

Skrót — szczegóły i weryfikacja w **[DEPLOY.md](./DEPLOY.md)**:

```bash
npm ci && npm run build
pm2 start ecosystem.config.cjs && pm2 save && pm2 startup
tailscale serve --bg --http=80 http://127.0.0.1:3001
```

## Konfiguracja (env)

| Zmienna | Domyślnie | Opis |
|---|---|---|
| `PORT` | `3001` | port nasłuchu |
| `HOST` | `0.0.0.0` (dev) | **w produkcji ustaw `127.0.0.1`** (loopback za Tailscale) |
| `AGENT_BOARD_DATA_DIR` | `~/.agent-board` | katalog bazy SQLite |
| `AGENT_BOARD_YOLO` | `true` | tryb bez potwierdzeń agenta; `false` przywraca bramki |

## Status

Zbudowane i przetestowane (kanban, workspace/worktree, terminal, diff, lifecycle). Deployment pm2+Tailscale: konfiguracja i runbook gotowe; spike WebSocket przez Tailscale Serve do potwierdzenia przy pierwszym uruchomieniu na serwerze (patrz DEPLOY.md).

Projekt prowadzony w workflow [OpenSpec](https://github.com/Fission-AI/OpenSpec) — specyfikacje w `openspec/specs/`, historia zmian w `openspec/changes/archive/`.
