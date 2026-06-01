# agent-workspace Specification

## Purpose

Workspace’y per task: tworzenie wielu izolowanych workspace’ów z automatycznym worktree, ich archiwizacja, wznawianie i usuwanie.

## Requirements

### Requirement: Wiele workspace’ów per task

System SHALL umożliwiać tworzenie wielu workspace’ów dla jednego taska; każdy workspace MUST być powiązany z dokładnie jednym taskiem.

#### Scenario: Drugi workspace dla taska

- **WHEN** task ma już jeden workspace, a użytkownik tworzy kolejny
- **THEN** system tworzy nowy, niezależny workspace z własnym worktree i własną sesją

### Requirement: Automatyczne tworzenie worktree przy utworzeniu workspace’a

System SHALL przy tworzeniu workspace’a automatycznie wykonać `git worktree add` z nową gałęzią (`-b <branch>`) opartą o gałąź bazową, bez dodatkowych kroków od użytkownika (maksymalna automatyzacja).

#### Scenario: Utworzenie workspace’a tworzy worktree

- **WHEN** użytkownik tworzy workspace dla taska
- **THEN** system tworzy gałąź i worktree na dysku (np. `<repo>/.worktrees/<branch>`), zapisuje `worktree_path`, `branch` i `base_branch`, a workspace pojawia się jako `active`

#### Scenario: Kolizja nazwy gałęzi

- **WHEN** wygenerowana nazwa gałęzi już istnieje
- **THEN** system nadaje unikalną nazwę (np. z sufiksem) albo prosi użytkownika o inną nazwę, nie nadpisując istniejącej gałęzi

#### Scenario: Niepowodzenie `git worktree add`

- **WHEN** polecenie `git worktree add` zwraca błąd
- **THEN** system nie zapisuje workspace’a jako `active`, raportuje błąd i nie pozostawia osieroconego rekordu ani połowicznego worktree

### Requirement: Archiwizacja workspace’a

System SHALL umożliwiać archiwizację workspace’a: usunięcie worktree z dysku (`git worktree remove`) przy zachowaniu historii rozmowy (bufor terminala oraz plik sesji Claude Code). Po archiwizacji status workspace’a MUST być `archived`, a `worktree_path` oznaczony jako nieobecny.

#### Scenario: Archiwizacja zwalnia dysk i zachowuje historię

- **WHEN** użytkownik archiwizuje workspace
- **THEN** system usuwa worktree z dysku, zachowuje bufor logów i `agent_session_id`, ustawia status `archived` i pozostawia gałąź nietkniętą

### Requirement: Wznowienie zarchiwizowanego workspace’a

System SHALL umożliwiać wznowienie zarchiwizowanego workspace’a poprzez automatyczne odtworzenie worktree na tej samej gałęzi i wznowienie sesji agenta (`--resume`), bez ręcznych kroków.

#### Scenario: Wznów z archiwum

- **WHEN** użytkownik klika „Wznów" na zarchiwizowanym workspace
- **THEN** system odtwarza worktree na tej samej gałęzi, ustawia status `active` i wznawia sesję agenta z zapamiętanego `agent_session_id`

### Requirement: Usunięcie workspace’a

System SHALL umożliwiać usunięcie workspace’a: usunięcie worktree z dysku, skasowanie historii rozmowy (bufor logów i plik sesji Claude Code) oraz zapytanie, czy usunąć również gałąź.

#### Scenario: Usunięcie z zachowaniem gałęzi

- **WHEN** użytkownik usuwa workspace i wybiera „nie usuwaj gałęzi"
- **THEN** system usuwa worktree i całą historię rozmowy, usuwa rekord workspace’a, ale gałąź pozostaje w repozytorium

#### Scenario: Usunięcie wraz z gałęzią

- **WHEN** użytkownik usuwa workspace i wybiera „usuń gałąź"
- **THEN** system usuwa worktree, historię i gałąź (`git branch -d`, a po potwierdzeniu wymuszenia `-D` gdy gałąź niezmergowana)
