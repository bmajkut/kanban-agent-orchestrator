## ADDED Requirements

### Requirement: Workspace akcji agenta

System SHALL automatycznie tworzyć workspace dla akcji zespołu związanych z taskiem i pokazywać, który agent i dlaczego go otworzył. Poprawki do PR MUST używać workspace'a, w którym powstał ten PR.

#### Scenario: Nowa akcja

- **WHEN** dyspozytor uruchamia pierwszą akcję Developera dla taska
- **THEN** powstaje workspace na nowej gałęzi z aktualnej zdalnej gałęzi domyślnej, oznaczony agentem i akcją

#### Scenario: Poprawki po review

- **WHEN** PR wraca do Developera
- **THEN** praca toczy się w tym samym workspace i tej samej sesji, a zarchiwizowany workspace jest najpierw odtwarzany

### Requirement: Workspace na wskazanym commicie

System SHALL tworzyć workspace review i wydania na dokładnie wskazanym commicie, także gdy gałąź PR jest używana przez inny workspace.

#### Scenario: Review w trakcie istnienia workspace'a Developera

- **WHEN** Reviewer sprawdza PR, którego gałąź ma otwarty worktree
- **THEN** powstaje osobny workspace na commicie z PR, a worktree Developera pozostaje nietknięty

### Requirement: Automatyczna archiwizacja

System SHALL archiwizować workspace'y Reviewera, Release i Testera po udanej akcji, a Developera po merge PR. Workspace z niezacommitowanymi zmianami lub żywą sesją użytkownika MUST pozostać aktywny.

#### Scenario: Zakończone review

- **WHEN** akcja Reviewera kończy się sukcesem
- **THEN** worktree znika z dysku, a przebieg pozostaje dostępny

#### Scenario: Niezapisana praca

- **WHEN** workspace Developera ma po merge niezacommitowane zmiany
- **THEN** nie jest archiwizowany automatycznie

#### Scenario: Lokalna gałąź po akcji

- **WHEN** archiwizowany jest workspace review, wydania lub testów bez własnych, niewypchniętych commitów
- **THEN** jego lokalna gałąź znika, a wznowienie workspace'a odtwarza ją z tego samego commita
