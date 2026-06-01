# worktree-diff Specification

## Purpose

Podgląd diffa zmian workspace’a względem gałęzi bazowej, z podziałem na pliki i wydajnym renderowaniem przy dużej liczbie plików.

## Requirements

### Requirement: Podgląd diffa worktree względem gałęzi bazowej

System SHALL pokazywać diff zmian workspace’a względem jego gałęzi bazowej (`base...HEAD`), z podziałem na pliki.

#### Scenario: Wyświetlenie diffa

- **WHEN** użytkownik otwiera widok diffa workspace’a
- **THEN** system liczy diff `base_branch...HEAD` w katalogu worktree i renderuje go z podziałem na zmienione pliki

#### Scenario: Brak zmian

- **WHEN** workspace nie ma zmian względem gałęzi bazowej
- **THEN** system pokazuje czytelny stan „brak zmian"

#### Scenario: Niezacommitowane zmiany w worktree

- **WHEN** w worktree są zmiany niezacommitowane (working tree / staging)
- **THEN** system uwzględnia je w podglądzie diffa, tak aby odzwierciedlać faktyczny stan pracy agenta

### Requirement: Wydajność diffa dla wielu plików

System SHALL renderować diff w sposób użyteczny także przy dużej liczbie zmienionych plików (np. wirtualizacja listy), bez zacinania interfejsu.

#### Scenario: Duży diff

- **WHEN** diff obejmuje wiele plików
- **THEN** interfejs pozostaje responsywny, a pliki ładują/renderują się stopniowo
