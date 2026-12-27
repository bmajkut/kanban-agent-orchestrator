## Purpose

Wydawanie zmergowanych zmian na środowisko staging, testowanie ich przez agenta i zamykanie pętli zgłoszeniami błędów.

## ADDED Requirements

### Requirement: Konfiguracja stagingu
System SHALL pozwalać ustawić per projekt komendę wdrożenia, adres stagingu i opcjonalny adres healthchecku. Bez komendy i adresu role Release i Tester MUST pozostać nieaktywne, a reszta zespołu działać.

#### Scenario: Brak konfiguracji
- **WHEN** projekt nie ma ustawionego stagingu
- **THEN** wydania nie powstają, a karty Release i Tester pokazują brak konfiguracji

### Requirement: Uruchomienie wydania
System SHALL tworzyć task „Wydanie” ręcznie na polecenie użytkownika albo automatycznie po osiągnięciu skonfigurowanej liczby zmergowanych PR lub ich maksymalnego wieku.

#### Scenario: Próg osiągnięty
- **WHEN** liczba niewydanych PR lub wiek najstarszego osiąga próg
- **THEN** powstaje jeden task „Wydanie” z listą zmian, ustalony na konkretnym commicie

#### Scenario: Merge w trakcie wydania
- **WHEN** PR zostaje zmergowany po ustaleniu commita wydania
- **THEN** trafia do następnego wydania

### Requirement: Wdrożenie na staging
System SHALL uzyskać od agenta Release wersję i changelog, a następnie wykonać wyłącznie komendę zapisaną w konfiguracji. Tag i prerelease MUST powstać dopiero po udanym wdrożeniu.

#### Scenario: Udane wdrożenie
- **WHEN** komenda kończy się sukcesem, a healthcheck odpowiada
- **THEN** powstaje tag i prerelease z changelogiem oraz akcja Tester

#### Scenario: Nieudane lub przerwane wdrożenie
- **WHEN** komenda zwraca błąd, healthcheck nie odpowiada albo aplikacja restartuje się w trakcie
- **THEN** wdrożenie nie jest ponawiane automatycznie, a task czeka na użytkownika z logiem

#### Scenario: Niepoprawna wersja
- **WHEN** agent proponuje wersję o złym formacie lub już istniejącą
- **THEN** wdrożenie nie startuje, a akcja jest uznana za nieudaną

### Requirement: Wyłączność stagingu
System SHALL dopuszczać jedno wydanie projektu naraz, od początku wdrożenia do końca testów i pracy własnych agentów uruchamianych po wdrożeniu.

#### Scenario: Kolejne wydanie w trakcie testów
- **WHEN** próg wydania zostaje osiągnięty podczas testów poprzedniego
- **THEN** nowe wydanie czeka na ich zakończenie

### Requirement: Testy na stagingu
System SHALL zlecić Testerowi sprawdzenie wydania na adresie stagingu, przekazując wersję, changelog, listę issues zawartych w wydaniu i pozostałe otwarte issues. Tester MUST podać wynik dla każdego issue zawartego w wydaniu.

#### Scenario: Testy bez błędów
- **WHEN** Tester nie znajduje błędów
- **THEN** task „Wydanie” czeka na decyzję użytkownika o produkcji, z raportem z testów

#### Scenario: Zmiana potwierdzona
- **WHEN** Tester potwierdza zmianę z danego issue
- **THEN** issue zostaje zamknięte, a jego task przechodzi do etapu końcowego

#### Scenario: Poprawka nie działa
- **WHEN** Tester stwierdza, że zmiana z danego issue nie działa
- **THEN** issue pozostaje otwarte, a jego task wraca do Developera z raportem; przy drugiej porażce czeka na użytkownika

#### Scenario: Nie da się sprawdzić
- **WHEN** Tester nie może zweryfikować danej zmiany
- **THEN** issue pozostaje otwarte, a task czeka na decyzję użytkownika

#### Scenario: Znalezione błędy
- **WHEN** Tester znajduje błędy niezwiązane z niedziałającą poprawką
- **THEN** system tworzy dla nich issues z krokami odtworzenia i wersją, które przechodzą zwykły triage, a raport trafia do taska

#### Scenario: Zbyt wiele błędów
- **WHEN** Tester zwraca więcej błędów niż limit zgłoszeń
- **THEN** powstają issues dla najpoważniejszych, a pozostałe są tylko w raporcie
