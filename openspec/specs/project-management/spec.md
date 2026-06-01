# project-management Specification

## Purpose

Zarządzanie projektami w Agent Board: tworzenie, edycja i usuwanie projektów powiązanych z lokalnym repozytorium git oraz walidacja dostępności gita i ścieżki repo.

## Requirements

### Requirement: Tworzenie projektu z katalogiem repo

System SHALL umożliwiać utworzenie projektu z nazwą, ścieżką do katalogu repozytorium na dysku (`repo_path`) oraz gałęzią bazową (`default_branch`).

#### Scenario: Utworzenie poprawnego projektu

- **WHEN** użytkownik podaje nazwę, istniejącą ścieżkę będącą repozytorium git oraz nazwę istniejącej gałęzi
- **THEN** system zapisuje projekt w bazie i pokazuje go na liście projektów

#### Scenario: Ścieżka nie jest repozytorium git

- **WHEN** użytkownik podaje ścieżkę, która nie zawiera repozytorium git
- **THEN** system odrzuca utworzenie i komunikuje, że katalog nie jest repozytorium git

#### Scenario: Gałąź bazowa nie istnieje

- **WHEN** użytkownik podaje `default_branch`, której nie ma w repozytorium
- **THEN** system odrzuca utworzenie i komunikuje brak gałęzi

### Requirement: Edycja i usuwanie projektu

System SHALL umożliwiać edycję nazwy i `default_branch` projektu oraz usunięcie projektu.

#### Scenario: Usunięcie projektu z taskami

- **WHEN** użytkownik usuwa projekt, który ma taski i workspace’y
- **THEN** system prosi o potwierdzenie i po potwierdzeniu usuwa projekt wraz z powiązanymi taskami; istniejące worktree muszą zostać usunięte z dysku przed usunięciem rekordów

### Requirement: Walidacja dostępności gita i repo

System SHALL przy starcie pracy z projektem zweryfikować, że `repo_path` nadal istnieje i jest repozytorium git.

#### Scenario: Katalog repo zniknął

- **WHEN** `repo_path` projektu nie istnieje już na dysku
- **THEN** system oznacza projekt jako niedostępny i blokuje tworzenie nowych workspace’ów do czasu naprawy ścieżki
