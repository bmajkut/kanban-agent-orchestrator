## Context

`agent-board` to greenfield’owy, lokalny orchestrator sesji agentów AI nad gitem — alternatywa dla zamkniętego vibe-kanban, skrojona pod Claude Code. Aplikacja działa jako jeden lokalny serwer uruchamiany `npx agent-board`, otwierający UI w przeglądarce. Pracuje na istniejących repozytoriach git wskazanych przez `repo_path` projektu i tworzy izolowane worktree per workspace.

Najtrudniejsze technicznie elementy to: (a) żywy, interaktywny terminal agenta strumieniowany do przeglądarki oraz (b) niezawodne przechwycenie i wznawianie `session_id` Claude Code. Reszta (kanban, CRUD, diff, worktree) to sprawdzone rzemiosło.

## Goals / Non-Goals

**Goals:**
- Lokalny, jednoprocesowy serwer + UI w przeglądarce; zero zależności chmurowych.
- Maksymalna automatyzacja: utworzenie workspace’a od razu tworzy worktree i sesję.
- Żywa, interaktywna sesja Claude Code per workspace, z możliwością powrotu po `session_id`.
- Wiele workspace’ów per task, każdy jako osobny worktree + osobna sesja.
- Bufor logów terminala umożliwiający replay po reconnect/odświeżeniu.
- Cykl życia workspace: active / archived (z odtworzeniem przy wznowieniu) / usunięcie.

**Non-Goals (świadomie poza v1):**
- Merge/PR i operacje gita kierujące pracę z powrotem do repo — użytkownik realizuje je promptami do agenta (`gh`). Aplikacja się w to nie wtrąca.
- Setup scripts przy tworzeniu worktree, powiadomienia, dev server per workspace, wbudowana przeglądarka/QA.
- Multi-agent (tylko Claude Code w v1), MCP, sub-taski, templates, załączniki, tryb zespołowy/chmura.

## Decisions

### D1: Stack TypeScript full-stack
Backend Node/Bun + Hono (HTTP) + `ws` (WebSocket), `node-pty` (PTY), SQLite przez Drizzle + `better-sqlite3`. Frontend React + Vite + `@xterm/xterm` + Tailwind. **Dlaczego:** jeden język end-to-end, idealne dopasowanie `node-pty`/`xterm`, najszybsza budowa. **Alternatywy:** Rust + React (jak vibe-kanban) — wydajniejsze, single binary, ale wolniejszy development; Tauri/Electron — odrzucone na rzecz prostszego modelu „lokalny serwer + przeglądarka".

### D2: session_id na workspace, nie na tasku
`agent_session_id` jest polem workspace’a. Task „pamięta sesje" przez agregację swoich workspace’ów (jeden może być `is_primary`). **Dlaczego:** sesja Claude jest przywiązana do katalogu roboczego (worktree), a task ma wiele worktree → przypisanie sesji do taska byłoby niespójne. **Alternatywa:** session_id na tasku — odrzucona jako sprzeczna z „wiele workspace per task".

### D3: session_id generowany po stronie aplikacji (`--session-id`)  ✅ ZWERYFIKOWANE (Faza 0)
Aplikacja generuje UUID przed startem sesji i przekazuje go do Claude Code przez flagę `--session-id <uuid>`; wznawia przez `--resume <uuid>`. **Nie ma potrzeby obserwacji `~/.claude/projects/`.** Spike (Faza 0) potwierdził empirycznie:
- `claude -p --session-id <uuid> --output-format json` zwraca dokładnie ten `session_id` i tworzy `<uuid>.jsonl`.
- `claude -p --resume <uuid>` w tym samym katalogu odtwarza pełny kontekst rozmowy.
- **`--resume` jest związane z katalogiem roboczym** — uruchomione z innego `cwd` zwraca „No conversation found with session ID". Katalog sesji to `cwd` ze slashami zamienionymi na myślniki (`~/.claude/projects/-home-bartosz-...`).

**Dlaczego:** deterministyczne, eliminuje cały ryzykowny mechanizm przechwytywania ID. **Alternatywa (odrzucona):** obserwacja katalogu i parsowanie najnowszego `*.jsonl` — zbędna złożoność i wyścig.

### D4: PTY bridge z buforem logów
`AgentRunner` trzyma uchwyt PTY per workspace. `pty.onData` → (1) zapis do bufora `terminal_logs`, (2) broadcast po WebSocket do podłączonych klientów. Wejście klienta i `resize` → `pty.write` / `pty.resize`. Przy podłączeniu klient najpierw dostaje replay z bufora, potem strumień na żywo. **Dlaczego:** rozwiązuje pusty ekran po reconnect/odświeżeniu. **Trade-off:** bufor rośnie — ograniczany rozmiarem/rotacją (patrz Risks).

### D5: Cykl życia workspace — archiwizuj / wznów (B) / usuń
- **Archiwizuj:** `git worktree remove`, status `archived`, `worktree_path = null`, zachowanie `terminal_logs` i pliku sesji Claude; gałąź nietknięta.
- **Wznów (decyzja B):** automatyczne odtworzenie worktree na tej samej gałęzi (`git worktree add <path> <branch>`), status `active`, `claude --resume <agent_session_id>`.
- **Usuń:** `git worktree remove`, kasowanie `terminal_logs` i pliku sesji `.jsonl`, usunięcie rekordu, pytanie o usunięcie gałęzi (`git branch -d`, z opcją wymuszenia `-D`).
**Dlaczego B:** spójne z filozofią maksymalnej automatyzacji — powrót do uśpionej sesji jednym kliknięciem.

### D6: Dwie osie stanu
`tasks.stage_id` (pozycja w workflow kanban, sterowana przez użytkownika) jest niezależne od `workspaces.runtime_status` (`idle|running|waiting-for-input|exited`, sterowane przez proces agenta). Brak automatycznego przesuwania kart na podstawie stanu agenta w v1.

### D7: Model danych (SQLite / Drizzle)
```
projects(id, name, repo_path, default_branch, created_at)
stages(id, project_id, name, position)
tasks(id, project_id, stage_id, title, description, position, created_at)
workspaces(id, task_id, name, branch, worktree_path, base_branch,
           agent_type='claude', agent_session_id, runtime_status,
           status /* active|archived */, is_primary, created_at)
terminal_logs(id, workspace_id, chunk, ts)
```

### D8: Worktree na dysku i nazewnictwo gałęzi
Worktree tworzone w `<repo>/.worktrees/<branch>`. Nazwa gałęzi generowana z tytułu taska/nazwy workspace’a (slug), z zapewnieniem unikalności (sufiks przy kolizji). Gałąź bazowa = `base_branch` workspace’a (domyślnie `default_branch` projektu).

### D10: Tryb YOLO (bez potwierdzeń) — jak vibe-kanban
Sesje agenta startują z `--dangerously-skip-permissions` (auto-trust katalogu + akceptacja wszystkich narzędzi), domyślnie włączone; wyłączane przez `AGENT_BOARD_YOLO=false`. **Dlaczego:** workflow vibe-kanban zakładał pracę bez potwierdzania każdego ruchu; pełna automatyzacja. **Trade-off:** agent działa bez bramek bezpieczeństwa w obrębie worktree — akceptowalne, bo worktree jest izolowany, a wyjście do repo (merge/PR) i tak kontroluje użytkownik. Dotyczy nowej sesji i `--resume`. Dodatkowo: opis taska jest seedowany jako pozycyjny pierwszy prompt nowej sesji (`claude --session-id <uuid> "<opis>"`).

### D9: UI wg awesome-design-md (klimat Linear)
Na etapie budowy frontu wykorzystujemy `DESIGN.md` z `VoltAgent/awesome-design-md` (wariant zbliżony do Linear) jako wytyczną stylu (paleta, typografia, gęstość, komponenty). To decyzja stylistyczna, nie wymaganie behawioralne.

## Risks / Trade-offs

- **Niezawodność przechwycenia session_id (kluczowe ryzyko)** → Faza 0 jako spike przed budową reszty; jeśli obserwacja katalogu zawiedzie, fallback na tryb headless/parsowanie. Workspace bez ustalonego `session_id` jest jawnie oznaczany jako niewznawialny.
- **Zależność od zewnętrznego CLI `claude`** (wersjonowanie, format `~/.claude/projects`, flagi `--resume`) → izolacja całej logiki w `AgentAdapter`/`AgentRunner`, aby zmiany CLI dotykały jednego miejsca; przygotowanie pod multi-agent w przyszłości.
- **Rozrost bufora `terminal_logs`** → limit rozmiaru per workspace + rotacja/przycinanie; replay tylko do ostatniego okna.
- **Osierocone worktree** (np. po crashu, ręcznym `rm`) → operacja reconcyliacji: `git worktree prune` + porównanie z rekordami DB; oznaczanie rozjechanych workspace’ów.
- **Wznowienie po archiwizacji a katalog cwd** → Faza 0 potwierdziła, że `--resume` jest związane z katalogiem. Worktree MUSI być odtworzone pod **identyczną ścieżką** (`worktree_path`), inaczej `--resume` nie znajdzie sesji. Ścieżkę worktree zapisujemy stabilnie (`<repo>/.worktrees/<branch>`) i odtwarzamy 1:1.
- **Współbieżny dostęp do tego samego worktree** (dwie sesje) → jeden aktywny proces PTY per workspace; blokada uruchomienia drugiej sesji na tym samym worktree.

## Migration Plan

Greenfield — brak migracji z istniejącego systemu. Inicjalny schemat DB tworzony migracją Drizzle przy pierwszym starcie. Brak danych do przeniesienia z vibe-kanban (świadomie poza zakresem v1).

## Open Questions

- ~~Czy `claude --resume <id>` działa niezależnie od bieżącego `cwd`?~~ **ROZSTRZYGNIĘTE (Faza 0):** nie — wymaga tego samego katalogu. Odtwarzamy worktree pod identyczną ścieżką. Dodatkowo używamy `--session-id` zamiast przechwytywania ID.
- Dokładny mechanizm wykrywania `waiting-for-input` (czy agent czeka na użytkownika) — heurystyka po aktywności PTY czy sygnał z Claude Code? (do ustalenia, ale niekrytyczne dla v1).
- Czy bufor `terminal_logs` trzymać w SQLite (BLOB/wiersze) czy w plikach per workspace — decyzja po pomiarze rozmiaru/wydajności replay.
