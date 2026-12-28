# task-board Specification

## Purpose

Kanban board per projekt: definiowalne etapy (kolumny), zarządzanie taskami oraz rozdzielenie etapu kanban od stanu runtime workspace’a.

## Requirements

### Requirement: Definiowalne etapy (kolumny) kanban per projekt

System SHALL pozwalać na definiowanie uporządkowanych etapów (kolumn) per projekt; nowy projekt SHALL otrzymywać domyślny zestaw kanban (np. Todo, In Progress, In Review, Done).

#### Scenario: Domyślne etapy nowego projektu

- **WHEN** powstaje nowy projekt
- **THEN** system tworzy domyślne etapy kanban w ustalonej kolejności

#### Scenario: Dodanie, zmiana nazwy i kolejności etapów

- **WHEN** użytkownik dodaje etap, zmienia jego nazwę lub kolejność
- **THEN** system zapisuje zmiany i odzwierciedla nową strukturę kolumn na boardzie

#### Scenario: Usunięcie etapu zawierającego taski

- **WHEN** użytkownik usuwa etap, w którym są taski
- **THEN** system wymaga przeniesienia tasków do innego etapu albo blokuje usunięcie

### Requirement: Taski na boardzie

System SHALL umożliwiać tworzenie, edycję i usuwanie tasków z tytułem i opisem; task MUST należeć do dokładnie jednego etapu.

#### Scenario: Utworzenie taska

- **WHEN** użytkownik tworzy task w projekcie
- **THEN** system zapisuje task z tytułem, opisem i przypisuje go do wskazanego (domyślnie pierwszego) etapu

#### Scenario: Przeniesienie taska między etapami

- **WHEN** użytkownik przenosi task do innego etapu (np. drag&drop)
- **THEN** system aktualizuje `stage_id` taska i zachowuje jego kolejność w nowej kolumnie

### Requirement: Sortowanie tasków w kolumnie

System SHALL umożliwiać niezależne sortowanie każdej kolumny po dacie modyfikacji, dacie utworzenia lub priorytecie, rosnąco albo malejąco; bez wyboru SHALL obowiązywać domyślna kolejność (`position`). Wybór SHALL być pamiętany w przeglądarce.

#### Scenario: Wybór sortowania kolumny

- **WHEN** użytkownik wybiera kryterium sortowania w nagłówku kolumny
- **THEN** taski tej kolumny układają się malejąco wg kryterium, a pozostałe kolumny zachowują swoje sortowanie
- **AND** wybór obowiązuje po odświeżeniu strony

#### Scenario: Aktualizacja daty modyfikacji

- **WHEN** użytkownik zmienia treść, priorytet lub etap taska
- **THEN** system ustawia datę modyfikacji taska na bieżącą
- **AND** zapis bez faktycznej zmiany jej nie przesuwa

### Requirement: Rozdzielenie etapu od stanu runtime workspace’a

System SHALL traktować etap kanban taska (`stage_id`) i stan runtime workspace’a jako dwie niezależne osie; zmiana stanu agenta NIE MUSI automatycznie zmieniać etapu taska.

#### Scenario: Agent zmienia stan, etap pozostaje

- **WHEN** workspace taska zmienia `runtime_status` (np. z running na waiting-for-input)
- **THEN** etap taska na kanbanie pozostaje bez zmian, dopóki użytkownik sam go nie przeniesie
