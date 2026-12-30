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
- **WHEN** zaufany autor tworzy issue, które zespół ma brać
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

### Requirement: Etykieta zespołu
System SHALL automatycznie zajmować się tylko issues i PR z etykietą zespołu, domyślnie `kao`. Użytkownik MUST móc zmienić etykietę oraz osobno dla issues i PR wybrać „wszystkie”. Praca rozpoczęta przez zespół (jego PR i issues zgłoszone przez agentów) MUST NOT wymagać etykiety. Etykieta MUST NOT zastępować listy zaufanych autorów.

#### Scenario: Bez etykiety
- **WHEN** zaufany autor tworzy issue lub PR bez wymaganej etykiety
- **THEN** jest widoczne na liście jako pominięte i nie startuje żaden agent

#### Scenario: Dodanie etykiety
- **WHEN** użytkownik dodaje etykietę na GitHubie, także do starszego issue
- **THEN** zespół zajmuje się nim po najbliższym odczycie

#### Scenario: Przekazanie w KAO
- **WHEN** użytkownik zleca w KAO pominięte issue lub PR
- **THEN** system dodaje etykietę na GitHubie i uruchamia agenta

#### Scenario: Zdjęcie etykiety
- **WHEN** użytkownik zdejmuje etykietę
- **THEN** kolejne komentarze i wersje nie uruchamiają agentów, a trwająca akcja dobiega końca

### Requirement: Śledzenie pull requestów
System SHALL wiązać PR Developera z taskiem, z którego powstał, oraz tworzyć task dla otwartych PR zaufanych autorów bez powiązania. System MUST śledzić commity, wynik checków, konflikty, merge i zamknięcie.

#### Scenario: PR użytkownika
- **WHEN** zaufany autor otwiera PR niepowiązany z taskiem, który zespół ma brać
- **THEN** powstaje task i akcja agenta review, a uwagi czekają na użytkownika zamiast trafić do Developera

#### Scenario: Merge
- **WHEN** PR zostaje zmergowany na GitHubie
- **THEN** w projekcie ze stagingiem task czeka na wydanie i potwierdzenie zmiany, a w projekcie bez stagingu przechodzi do etapu końcowego

#### Scenario: PR zamknięty bez merge
- **WHEN** użytkownik zamyka PR bez merge
- **THEN** task zostaje oznaczony „czeka na mnie” i agent nie otwiera PR ponownie

### Requirement: Opieka nad PR do merge
System SHALL reagować na zmiany stanu PR aż do merge lub zamknięcia, także gdy task czeka na użytkownika. System MUST odróżniać błąd kodu od CI, które w ogóle nie wystartowało. PR bez zielonych checków MUST NOT być mergowany automatycznie.

#### Scenario: CI nie wystartowało
- **WHEN** wszystkie nieudane checki nie wykonały żadnego kroku (np. problem z płatnością na GitHubie)
- **THEN** PR trafia do review zamiast do poprawek, powód jest widoczny na tasku, a checki PR-a zespołu są ponawiane po 1, 2, 4, a potem co 6 godzin

#### Scenario: Checki trwają zbyt długo
- **WHEN** checki nie kończą się w ciągu 30 minut
- **THEN** review startuje bez czekania na nie

#### Scenario: Konflikt z główną gałęzią
- **WHEN** PR w review lub czekający na merge zaczyna kolidować z główną gałęzią
- **THEN** Developer rozwiązuje konflikt, nie zużywa to limitu rund, a nowa wersja przechodzi ponowne review

#### Scenario: Przyczyna czekania zniknęła
- **WHEN** task czeka na użytkownika, a checki przeszły, konflikt zniknął, pojawiła się nowa wersja lub PR otwarto ponownie
- **THEN** task sam wraca do review, chyba że użytkownik przejął sesję
