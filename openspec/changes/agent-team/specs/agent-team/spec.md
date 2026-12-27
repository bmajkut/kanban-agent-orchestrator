## Purpose

Zespół agentów projektu: role, instrukcje zachowania pisane przez użytkownika i uprawnienia agentów oraz ich prezentacja na boardzie.

## ADDED Requirements

### Requirement: Zespół agentów per projekt
System SHALL pozwalać utworzyć zespół projektu: po jednym agencie dla ról Triage, Developer, Reviewer, Release i Tester, z domyślną instrukcją. Utworzenie zespołu MUST być niezależne od włączenia automatyzacji, która jest domyślnie wyłączona.

#### Scenario: Przygotowanie zespołu
- **WHEN** użytkownik tworzy zespół
- **THEN** powstaje pięciu agentów podstawowych, których instrukcje można zmienić, zanim cokolwiek się uruchomi

#### Scenario: Ponowne włączenie automatyzacji
- **WHEN** użytkownik wyłącza i ponownie włącza automatyzację
- **THEN** agenci i ich instrukcje pozostają bez zmian

#### Scenario: Istniejący projekt po aktualizacji
- **WHEN** aplikacja startuje po aktualizacji z istniejącymi projektami
- **THEN** żaden agent nie jest uruchamiany bez decyzji użytkownika

### Requirement: Definiowanie zachowania agenta
System SHALL pozwalać użytkownikowi swobodnie napisać i zmienić w interfejsie pełną instrukcję zachowania każdego agenta, osobno w każdym projekcie. Instrukcja MUST być częścią każdej akcji tego agenta.

#### Scenario: Zmiana zasad triage
- **WHEN** użytkownik zmienia instrukcję agenta Triage
- **THEN** następna akcja używa nowej treści, a trwająca kończy się na starej

#### Scenario: Pełna jawność
- **WHEN** użytkownik edytuje instrukcję
- **THEN** widzi także stałe zasady systemowe dołączane do agenta, tylko do odczytu

#### Scenario: Powrót do domyślnej
- **WHEN** użytkownik wybiera przywrócenie domyślnej instrukcji i potwierdza
- **THEN** treść agenta zostaje zastąpiona domyślną

#### Scenario: Aktualizacja aplikacji
- **WHEN** nowa wersja aplikacji ma inne instrukcje domyślne
- **THEN** instrukcje istniejących agentów pozostają bez zmian

### Requirement: Ustawienia agenta
System SHALL pozwalać zmienić nazwę, model i limit czasu agenta oraz go włączyć lub wyłączyć.

#### Scenario: Wyłączony agent
- **WHEN** pojawia się praca dla wyłączonego agenta
- **THEN** akcja czeka w kolejce, a karta agenta pokazuje, że jest wyłączony i ile akcji czeka

### Requirement: Trwałość ról podstawowych
System SHALL pozwalać wyłączyć agenta roli podstawowej, ale MUST NOT pozwalać go usunąć ani zmienić jego miejsca w cyklu.

#### Scenario: Próba usunięcia Developera
- **WHEN** użytkownik otwiera agenta roli podstawowej
- **THEN** może go opisać i wyłączyć, ale nie usunąć

### Requirement: Kolumna „Zespół” na boardzie
System SHALL pokazywać agentów projektu, podstawowych i własnych, w przypiętej kolumnie „Zespół”, która nie jest etapem i nie przyjmuje tasków.

#### Scenario: Karta pracującego agenta
- **WHEN** agent wykonuje akcję
- **THEN** karta pokazuje rolę, stan i link do bieżącego przebiegu

#### Scenario: Historia agenta
- **WHEN** użytkownik otwiera kartę agenta
- **THEN** widzi instrukcję oraz ostatnie akcje ze statusem, wynikiem, czasem trwania i linkiem do przebiegu

#### Scenario: Próba upuszczenia taska
- **WHEN** użytkownik upuszcza task na kolumnę „Zespół”
- **THEN** etap taska się nie zmienia

### Requirement: Uprawnienia wynikające z roli
System SHALL uruchamiać role Triage, Reviewer i Release bez możliwości zmiany plików i wykonywania poleceń. Role Developer i Tester MUST pozostać nieaktywne, gdy tryb YOLO jest wyłączony.

#### Scenario: Reviewer próbuje zmienić plik
- **WHEN** agent Reviewer próbuje zapisać plik lub uruchomić polecenie
- **THEN** operacja nie jest możliwa

#### Scenario: YOLO wyłączone
- **WHEN** `AGENT_BOARD_YOLO=false`
- **THEN** akcje Developera i Testera nie startują, a ich karty podają przyczynę
