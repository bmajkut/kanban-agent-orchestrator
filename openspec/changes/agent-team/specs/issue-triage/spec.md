## Purpose

Ocena issues z GitHuba przed wpuszczeniem ich na board, wpływ użytkownika na wynik tej oceny oraz zasady zamykania issues.

## ADDED Requirements

### Requirement: Triage na podstawie instrukcji i rozmowy
System SHALL ocenić każde skierowane issue zgodnie z instrukcją agenta Triage, na podstawie tytułu, treści, komentarzy zaufanych autorów i kodu projektu. Dotyczy to także issues zgłoszonych przez agentów.

#### Scenario: Wskazówki w komentarzu
- **WHEN** użytkownik opisał w komentarzu sposób realizacji
- **THEN** Triage uwzględnia go w ocenie, a po akceptacji wskazówki trafiają do taska

#### Scenario: Język komentarza

- **WHEN** agent napisał uzasadnienie po polsku lub po angielsku
- **THEN** stałe zdania KAO w tym komentarzu są w tym samym języku

### Requirement: Task powstaje dopiero po akceptacji
System SHALL utworzyć dokładnie jeden task dla zaakceptowanego issue, z linkiem, priorytetem, uzasadnieniem i ustaleniami dla Developera.

#### Scenario: Akceptacja
- **WHEN** Triage akceptuje issue
- **THEN** w etapie początkowym powstaje task, który czeka na Developera

#### Scenario: Issue nie nadaje się do realizacji
- **WHEN** Triage odkłada issue, np. jako zbyt dużą zmianę, niejasny opis lub duplikat
- **THEN** task nie powstaje, issue pozostaje otwarte, a system dodaje komentarz z powodem i tym, czego brakuje do realizacji

### Requirement: Zgoda na duże zmiany
System MUST NOT utworzyć taska dla zmiany ocenionej jako duża lub łamiąca zgodność bez wyraźnej zgody użytkownika w komentarzu issue albo w KAO.

#### Scenario: Duża zmiana bez zgody
- **WHEN** Triage akceptuje dużą przebudowę, na którą użytkownik nie wyraził zgody
- **THEN** task nie powstaje, a komentarz w issue prosi o potwierdzenie

#### Scenario: Zgoda w komentarzu
- **WHEN** użytkownik pisze w issue, że należy to zrobić i jak
- **THEN** ponowny triage może zaakceptować zmianę

#### Scenario: Zgoda od agenta
- **WHEN** jedyny komentarz popierający zmianę pochodzi od agenta
- **THEN** nie jest traktowany jako zgoda

### Requirement: Ponowny triage
System SHALL ponowić triage po nowym komentarzu zaufanego autora w issue bez aktywnego taska oraz na polecenie użytkownika w KAO, z opcjonalną wskazówką.

#### Scenario: Komentarz użytkownika
- **WHEN** użytkownik komentuje odrzucone issue
- **THEN** issue wraca do triage z całą rozmową

#### Scenario: Przycisk w KAO
- **WHEN** użytkownik wybiera „Triage ponownie”
- **THEN** triage rusza także wtedy, gdy nie ma nowych komentarzy

#### Scenario: Komentarz systemu
- **WHEN** w issue pojawia się komentarz dodany przez KAO
- **THEN** nie uruchamia triage

#### Scenario: Komentarz bez znaczenia dla oceny
- **WHEN** ponowny triage uznaje, że nic się nie zmieniło
- **THEN** issue pozostaje bez taska i nie pojawia się kolejny komentarz systemu

#### Scenario: Komentarz w trakcie triage
- **WHEN** użytkownik dodaje komentarz podczas trwającej oceny
- **THEN** jej wynik nie jest stosowany, a triage rusza ponownie z nowym komentarzem

#### Scenario: Task usunięty
- **WHEN** użytkownik usuwa task otwartego issue
- **THEN** task nie wraca sam, a issue można ponownie skierować do triage komentarzem lub przyciskiem

### Requirement: Realizacja z pominięciem oceny
System SHALL pozwalać użytkownikowi utworzyć w KAO task z dowolnego otwartego issue mimo odmowy Triage.

#### Scenario: Decyzja użytkownika
- **WHEN** użytkownik wybiera „Zrealizuj” przy odrzuconym issue
- **THEN** powstaje task gotowy dla Developera

### Requirement: Zamykanie issues
System SHALL zamykać issue tylko wtedy, gdy weryfikacja nie potwierdziła zgłoszonego błędu albo gdy zmiana została dostarczona. Zamknięciu MUST towarzyszyć komentarz z uzasadnieniem.

#### Scenario: Triage nie potwierdza błędu
- **WHEN** Triage wykazuje na podstawie kodu, że zgłoszone zachowanie nie jest błędem
- **THEN** task nie powstaje, a issue zostaje zamknięte z komentarzem opisującym, co sprawdzono

#### Scenario: Triage nie ma pewności
- **WHEN** analiza kodu nie rozstrzyga, czy błąd istnieje
- **THEN** issue nie jest zamykane jako niepotwierdzone

#### Scenario: Developer nie odtwarza błędu
- **WHEN** Developer próbuje odtworzyć błąd i go nie stwierdza
- **THEN** PR nie powstaje, issue zostaje zamknięte z opisem prób, a task przechodzi do etapu końcowego

#### Scenario: Dostarczenie ze stagingiem
- **WHEN** Tester potwierdza na stagingu działanie zmiany z danego issue
- **THEN** issue zostaje zamknięte z linkiem do PR i wersją

#### Scenario: Merge przed testem
- **WHEN** PR zostaje zmergowany w projekcie ze stagingiem
- **THEN** issue pozostaje otwarte do potwierdzenia przez Testera

#### Scenario: Dostarczenie bez stagingu
- **WHEN** PR zostaje zmergowany w projekcie bez stagingu
- **THEN** issue zostaje zamknięte z linkiem do PR

#### Scenario: Ponowne otwarcie
- **WHEN** użytkownik ponownie otwiera zamknięte issue
- **THEN** issue wraca do triage z całą rozmową
