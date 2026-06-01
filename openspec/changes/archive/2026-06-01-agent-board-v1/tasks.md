## 0. Faza 0 — Spike: session_id Claude Code (KLUCZOWE RYZYKO)

- [x] 0.1 Prototyp spawnu `claude` — zweryfikowano przez `claude -p` round-trip (PTY w Fazie 3)
- [x] 0.2 ~~Obserwacja katalogu sesji~~ — niepotrzebne: użycie `--session-id <uuid>` generowanego po stronie aplikacji (zweryfikowane: zwraca dokładnie ten id, tworzy `<uuid>.jsonl`)
- [x] 0.3 Zweryfikowano `--resume <uuid>`: wznawia kontekst; **jest związane z cwd** (z innego katalogu „No conversation found")
- [x] 0.4 Fallback zbędny — metoda `--session-id` działa deterministycznie
- [x] 0.5 Udokumentowano w design.md (D3, Risks, Open Questions): `--session-id`/`--resume`, zależność od ścieżki worktree

## 1. Faza 1 — Szkielet: projekt, DB, kanban

- [x] 1.1 Inicjalizacja monorepo (backend + frontend), `package.json`, TypeScript, Vite, Tailwind, skrypt `npx agent-board` startujący serwer i otwierający przeglądarkę
- [x] 1.2 Konfiguracja Drizzle + `better-sqlite3`; schemat: `projects`, `stages`, `tasks`, `workspaces`, `terminal_logs`; migracja inicjalna
- [x] 1.3 Backend: serwer Hono z podstawowymi endpointami i serwowaniem buildu frontendu
- [x] 1.4 `GitService`: walidacja `repo_path` jako repo git i istnienia `default_branch` (capability `project-management`)
- [x] 1.5 API + UI projektów: tworzenie/edycja/usuwanie z walidacją, oznaczanie projektu niedostępnego gdy `repo_path` zniknął
- [x] 1.6 API + UI etapów (`stages`): domyślny zestaw kanban dla nowego projektu, dodawanie/zmiana nazwy/kolejności, blokada usunięcia etapu z taskami
- [x] 1.7 API + UI tasków: tworzenie/edycja/usuwanie, przypisanie do etapu, przenoszenie między etapami (drag&drop) z zachowaniem kolejności
- [x] 1.8 Board kanban renderujący kolumny z `stages` i karty z `tasks`

## 2. Faza 2 — Workspace → automatyczny worktree

- [x] 2.1 `GitService`: generowanie unikalnej nazwy gałęzi (slug + sufiks przy kolizji) i `git worktree add -b <branch> <base>` w `<repo>/.worktrees/<branch>`
- [x] 2.2 API tworzenia workspace’a: atomowo worktree + rekord `workspaces` (`worktree_path`, `branch`, `base_branch`, `status=active`); rollback przy błędzie `worktree add` (brak osieroconych rekordów)
- [x] 2.3 Obsługa wielu workspace’ów per task; oznaczenie `is_primary`
- [x] 2.4 UI: lista workspace’ów na karcie taska + akcja „Nowy workspace" (jedno kliknięcie tworzy worktree)
- [x] 2.5 Reconcyliacja osieroconych worktree: `git worktree prune` + porównanie z rekordami DB

## 3. Faza 3 — Żywa sesja + terminal na żywo + replay

- [x] 3.1 `AgentRunner`: spawn `claude` w `node-pty` z `cwd = worktree_path`, ustawienie `runtime_status=running`
- [x] 3.2 Implementacja przechwytywania `session_id` (metoda wybrana w Fazie 0) i zapis do `workspaces.agent_session_id`; jawne oznaczenie gdy się nie uda
- [x] 3.3 PTY bridge przez WebSocket: `pty.onData` → bufor `terminal_logs` + broadcast; wejście klienta → `pty.write`; `resize` → `pty.resize`
- [x] 3.4 Frontend: terminal `@xterm/xterm` podpięty do WebSocket (wyjście na żywo, wejście, zmiana rozmiaru)
- [x] 3.5 Replay z bufora przy podłączeniu/odświeżeniu/reconnect; limit rozmiaru bufora + rotacja
- [x] 3.6 Wznawianie sesji: `claude --resume <agent_session_id>` w worktree i podpięcie terminala
- [x] 3.7 Śledzenie `runtime_status` (`idle|running|waiting-for-input|exited`); ustawienie `exited` po zakończeniu procesu z zachowaniem `session_id`
- [x] 3.8 Blokada uruchomienia drugiej równoległej sesji na tym samym worktree

## 4. Faza 4 — Diff worktree

- [x] 4.1 `GitService`: obliczanie diffa `base_branch...HEAD` w worktree, z uwzględnieniem zmian niezacommitowanych
- [x] 4.2 API diffa per workspace (lista plików + treść)
- [x] 4.3 UI podglądu diffa z podziałem na pliki, stan „brak zmian"
- [x] 4.4 Wirtualizacja/stopniowe renderowanie dla dużej liczby plików

## 5. Faza 5 — Cykl życia workspace + polish UI

- [x] 5.1 Archiwizacja: `git worktree remove`, `status=archived`, `worktree_path=null`, zachowanie `terminal_logs` i pliku sesji, gałąź nietknięta
- [x] 5.2 Wznowienie z archiwum (decyzja B): odtworzenie worktree na tej samej gałęzi + `--resume` + `status=active`
- [x] 5.3 Usuwanie: `git worktree remove` + kasowanie `terminal_logs` i pliku sesji `.jsonl` + usunięcie rekordu; dialog „usunąć gałąź?" (`git branch -d`/`-D`)
- [x] 5.4 UI akcji workspace’a (Archiwizuj / Wznów / Usuń) ze stosownymi potwierdzeniami
- [x] 5.5 Zastosowanie `DESIGN.md` (awesome-design-md, klimat Linear): paleta, typografia, gęstość, komponenty boardu/terminala/diffa
- [x] 5.6 Przegląd całości pod kątem maksymalnej automatyzacji (minimum klików dla: nowy task → workspace → żywa sesja)
