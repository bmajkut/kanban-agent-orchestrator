## Why

Vibe-kanban (orchestrator sesji agentów AI nad gitem) zakończył działalność, a workflow oparty na nim — kanban tasków, izolowane worktree per workspace, żywa interaktywna sesja agenta i powrót do sesji po ID — pozostaje potrzebny. `agent-board` to lokalna, samodzielna alternatywa skrojona pod pracę z Claude Code: jeden serwer uruchamiany `npx agent-board`, który orkiestruje sesje agenta nad katalogami repo na dysku, z maksymalną automatyzacją tworzenia worktree.

## What Changes

- **Nowa aplikacja od zera** (greenfield): TypeScript full-stack — backend Node/Bun + Hono + WebSocket, frontend React + Vite + xterm.js, SQLite (Drizzle), node-pty do PTY. Forma: lokalny serwer + przeglądarka.
- **Projekty** z przypisanym katalogiem repo na dysku (`repo_path`) i gałęzią bazową (`default_branch`).
- **Kanban tasków** z definiowalnymi etapami (kolumnami) per projekt; domyślny układ kanban.
- **Workspace = git worktree**, wiele workspace’ów per task. Utworzenie workspace **od razu** wykonuje `git worktree add -b <branch>` (maks. automatyzacja).
- **Żywa sesja Claude Code w PTY per workspace** z interaktywnym terminalem na żywo (xterm + WebSocket + node-pty) i buforem logów do replay po reconnect.
- **session_id zapisany na workspace** (nie na tasku) → powrót do sesji przez `claude --resume` w katalogu worktree.
- **Podgląd diffa worktree** (`base...HEAD`).
- **Cykl życia workspace**: `active | archived`. Archiwizuj = usuń worktree z dysku, zachowaj historię rozmowy. Wznów z archiwum = automatyczne odtworzenie worktree na tym samym branchu + `--resume`. Usuń = usuń worktree + skasuj historię + zapytaj o usunięcie brancha.
- **UI wg `VoltAgent/awesome-design-md`** (klimat Linear) — decyzja stylu udokumentowana w design.md.
- **Świadomie poza v1**: merge/PR (użytkownik realizuje promptami do agenta przez `gh`), setup scripts, powiadomienia, dev server per workspace, wbudowana przeglądarka/QA, multi-agent, MCP, sub-taski, templates, załączniki.

## Capabilities

### New Capabilities
- `project-management`: tworzenie/edycja projektów z `repo_path` i `default_branch`; walidacja, że katalog jest repozytorium git.
- `task-board`: taski oraz definiowalne etapy (kolumny) kanban per projekt; przenoszenie tasków między etapami; kolejność.
- `agent-workspace`: workspace jako git worktree, wiele per task, automatyczne `worktree add` przy tworzeniu; cykl życia archiwizuj / wznów / usuń.
- `agent-session`: uruchomienie sesji Claude Code w PTY per workspace, przechwycenie i trwałe zapamiętanie `session_id`, wznawianie przez `--resume`.
- `live-terminal`: dwukierunkowy strumień terminala (stdin/stdout/resize) przez WebSocket do xterm.js, z buforem logów umożliwiającym replay po reconnect.
- `worktree-diff`: podgląd diffa workspace względem gałęzi bazowej (`base...HEAD`).

### Modified Capabilities
<!-- Brak istniejących speców — projekt greenfield. -->

## Impact

- **Kod**: nowa baza kodu (brak istniejącego repo — katalog nie jest jeszcze gitem). Backend (serwer HTTP/WS, GitService, AgentRunner, warstwa DB), frontend (board, terminal, diff viewer).
- **Zależności**: Node ≥ 22, `git` (z obsługą `worktree`), zainstalowany Claude Code CLI (`claude`) na hoście; npm: hono, ws, node-pty, drizzle-orm, better-sqlite3, react, vite, @xterm/xterm, tailwindcss.
- **System plików**: tworzy worktree na dysku (np. `<repo>/.worktrees/<branch>`); czyta pliki sesji Claude Code (`~/.claude/projects/<hash-cwd>/<id>.jsonl`).
- **Ryzyko**: niezawodne przechwycenie `session_id` ze spawnowanego procesu Claude Code (spike Faza 0).
