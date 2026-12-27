## Purpose

Cykliczne śledzenie GitHuba per projekt i śledzenie issues, komentarzy i pull requestów na potrzeby zespołu agentów.

## ADDED Requirements

### Requirement: Cykliczne odpytywanie bez udziału agenta
System SHALL cyklicznie pobierać stan issues, ich komentarzy i PR repozytorium każdego projektu z włączoną automatyzacją, bez uruchamiania agenta i bez wystawiania aplikacji poza tailnet.

#### Scenario: Brak zmian
- **WHEN** od ostatniego odpytania nic się nie zmieniło
- **THEN** nie powstaje żadna akcja agenta

#### Scenario: Błąd GitHuba
- **WHEN** odpytanie się nie powiedzie
- **THEN** system pokazuje błąd i czas ostatniej udanej synchronizacji, ponawia próbę, a pozostałe projekty działają dalej

#### Scenario: Brak dostępu przy włączaniu
- **WHEN** użytkownik włącza automatyzację, a repo nie ma zdalnego GitHuba lub `gh` nie ma do niego dostępu
- **THEN** system odmawia włączenia i podaje przyczynę

### Requirement: Lista issues projektu
System SHALL pokazywać otwarte issues projektu poza boardem, ze stanem triage, jego uzasadnieniem i linkiem do GitHuba.

#### Scenario: Nowe issue
- **WHEN** zaufany autor tworzy issue
- **THEN** issue pojawia się na liście i trafia do triage, ale nie powstaje jeszcze task

#### Scenario: Ponowne odczytanie issue
- **WHEN** to samo issue bez nowych komentarzy zostaje pobrane kolejny raz lub po restarcie
- **THEN** nie powstaje kolejna akcja

#### Scenario: Issue zamknięte na GitHubie
- **WHEN** issue zostaje zamknięte poza KAO
- **THEN** znika z listy otwartych, jego akcje zostają anulowane, a ewentualny task przechodzi do etapu końcowego

### Requirement: Punkt startowy
System SHALL po włączeniu automatyzacji automatycznie kierować do triage tylko issues utworzone później.

#### Scenario: Repo z wieloma starymi issues
- **WHEN** użytkownik włącza automatyzację w repo z otwartymi issues
- **THEN** stare issues są na liście bez triage, a użytkownik może skierować do niego wybrane lub wszystkie

#### Scenario: Zastane issues i PR-y

- **WHEN** użytkownik włącza automatyzację w aplikacji, a repo ma otwarte issues lub PR-y
- **THEN** wybiera osobno, czy zespół ma się nimi zająć
- **AND** pominięte może później zlecić pojedynczo

### Requirement: Zaufani autorzy
System SHALL automatycznie uruchamiać agentów tylko dla issues i PR zaufanych autorów. Domyślnie zaufane jest wyłącznie zalogowane konto `gh`. Komentarze innych osób MUST NOT trafiać do agentów.

#### Scenario: Obcy autor
- **WHEN** issue lub PR tworzy autor spoza listy
- **THEN** jest widoczne na liście, ale nie powstaje task i nie startuje agent, dopóki użytkownik sam tego nie zleci w KAO

### Requirement: Śledzenie pull requestów
System SHALL wiązać PR Developera z taskiem, z którego powstał, oraz tworzyć task dla otwartych PR zaufanych autorów bez powiązania. System MUST śledzić commity, wynik checków, konflikty, merge i zamknięcie.

#### Scenario: PR użytkownika
- **WHEN** zaufany autor otwiera PR niepowiązany z taskiem
- **THEN** powstaje task i akcja Reviewer, a uwagi czekają na użytkownika zamiast trafić do Developera

#### Scenario: Merge
- **WHEN** PR zostaje zmergowany na GitHubie
- **THEN** w projekcie ze stagingiem task czeka na wydanie i potwierdzenie zmiany, a w projekcie bez stagingu przechodzi do etapu końcowego

#### Scenario: PR zamknięty bez merge
- **WHEN** użytkownik zamyka PR bez merge
- **THEN** task zostaje oznaczony „czeka na mnie” i agent nie otwiera PR ponownie
