# agent-session Specification

## Purpose

Sesje agenta Claude Code per workspace: uruchamianie w PTY, przechwytywanie i trwałe zapamiętywanie session_id, wznawianie sesji oraz śledzenie stanu runtime.

## Requirements

### Requirement: Uruchomienie sesji Claude Code w PTY per workspace

System SHALL uruchamiać sesję agenta Claude Code w procesie PTY z katalogiem roboczym ustawionym na `worktree_path` workspace’a.

#### Scenario: Start sesji w worktree

- **WHEN** powstaje workspace lub użytkownik startuje sesję
- **THEN** system spawnuje proces `claude` w PTY z `cwd = worktree_path` i ustawia `runtime_status` na `running`

### Requirement: Przechwycenie i zapamiętanie session_id na workspace

System SHALL przechwycić identyfikator sesji Claude Code i trwale zapisać go na workspace (`agent_session_id`), NIE na tasku.

#### Scenario: Zapis session_id po starcie

- **WHEN** sesja Claude Code zostaje uruchomiona i tworzy plik sesji (`~/.claude/projects/<hash-cwd>/<id>.jsonl`)
- **THEN** system wykrywa `session_id` i zapisuje go w polu `agent_session_id` danego workspace’a

#### Scenario: Niepowodzenie przechwycenia session_id

- **WHEN** system nie jest w stanie ustalić `session_id` po starcie sesji
- **THEN** system raportuje to widocznie i pozwala spróbować ponownie, nie pozostawiając workspace’a w błędnym przekonaniu, że sesja jest wznawialna

### Requirement: Wznawianie sesji po session_id

System SHALL umożliwiać wznowienie istniejącej sesji workspace’a przez `claude --resume <agent_session_id>` w katalogu worktree.

#### Scenario: Powrót do sesji

- **WHEN** użytkownik wraca do workspace’a z zapisanym `agent_session_id` i istniejącym worktree
- **THEN** system uruchamia `claude --resume <agent_session_id>` w `worktree_path` i podpina terminal do wznowionej rozmowy

### Requirement: Śledzenie stanu runtime sesji

System SHALL utrzymywać `runtime_status` workspace’a odzwierciedlający stan procesu agenta: `idle`, `running`, `waiting-for-input`, `exited`.

#### Scenario: Zakończenie procesu agenta

- **WHEN** proces agenta kończy działanie
- **THEN** system ustawia `runtime_status` na `exited` i pozostawia `agent_session_id` zapisany do późniejszego wznowienia
