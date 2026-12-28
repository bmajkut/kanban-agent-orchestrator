## ADDED Requirements

### Requirement: Sesja nieinteraktywna

System SHALL uruchamiać akcje zespołu jako sesje bez terminala, które zaczynają się bez udziału użytkownika. Akcja MUST być uznana za udaną tylko wtedy, gdy proces zakończył się poprawnie i zwrócił wynik w oczekiwanym formacie.

#### Scenario: Start bez otwartej przeglądarki

- **WHEN** dyspozytor zleca akcję, a nikt nie ma otwartej aplikacji
- **THEN** sesja startuje w worktree akcji i zapisuje identyfikator sesji na workspace, a dla triage na akcji

#### Scenario: Niepoprawny wynik

- **WHEN** proces kończy się sukcesem, ale wynik nie ma oczekiwanego formatu
- **THEN** akcja jest uznana za nieudaną

#### Scenario: Podgląd na żywo

- **WHEN** użytkownik otwiera workspace trwającej akcji
- **THEN** widzi czytelny przebieg na żywo, tylko do odczytu

#### Scenario: Czytelny przebieg

- **WHEN** agent wykonuje akcję
- **THEN** przebieg pokazuje jego zdania o kolejnych etapach, a polecenia z ich wynikami są zwinięte pod etapem, którego dotyczą
- **AND** wynik akcji jest pokazany jako zwykłe podsumowanie

#### Scenario: Środowisko projektu

- **WHEN** KAO działa z własnymi ustawieniami, np. `NODE_ENV=production` lub `PORT`
- **THEN** sesja agenta i polecenie wdrożenia na staging ich nie dziedziczą

### Requirement: Jedna sesja na workspace

System SHALL dopuszczać najwyżej jedną sesję, terminalową lub nieinteraktywną, w danym workspace.

#### Scenario: Otwarcie workspace'a w trakcie akcji

- **WHEN** użytkownik otwiera workspace, w którym trwa akcja
- **THEN** nie startuje druga sesja

#### Scenario: Akcja przy otwartym terminalu

- **WHEN** dyspozytor ma zlecić akcję w workspace z żywą sesją użytkownika
- **THEN** akcja czeka do zakończenia tej sesji

### Requirement: Przejęcie sesji

System SHALL pozwalać przejąć trwającą lub zakończoną sesję agenta działającego w workspace w terminalu z zachowaniem rozmowy.

#### Scenario: Przejęcie trwającej akcji

- **WHEN** użytkownik wybiera „Przejmij”
- **THEN** akcja zostaje zatrzymana, task oznaczony „czeka na mnie”, a terminal wznawia tę samą sesję

### Requirement: Pytania o wykonaną pracę
System SHALL pozwalać zadać agentowi pytanie o jego pracę z poziomu taska, także po zakończeniu taska i przy wyłączonej automatyzacji. Agent MUST odpowiadać w swojej wcześniejszej rozmowie i tylko z prawem odczytu. Pytanie MUST NOT zmieniać taska, kodu ani niczego na GitHubie.

#### Scenario: Pytanie po zakończeniu
- **WHEN** użytkownik pyta o zakończony task, którego workspace jest zarchiwizowany
- **THEN** odpowiedź pojawia się pod przebiegiem pracy, a workspace wraca potem do archiwum

#### Scenario: Agent pracuje
- **WHEN** pytanie dotyczy workspace’u, w którym agent właśnie pracuje
- **THEN** odpowiedź pojawia się po zakończeniu tej akcji, a inne pracujące agenty jej nie opóźniają

#### Scenario: Nieudana odpowiedź
- **WHEN** agentowi nie uda się odpowiedzieć
- **THEN** błąd jest widoczny przy pytaniu, a stan taska się nie zmienia
