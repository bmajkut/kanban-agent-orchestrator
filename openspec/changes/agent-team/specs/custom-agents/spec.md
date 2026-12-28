## Purpose

Rozszerzanie zespołu projektu o agentów definiowanych przez użytkownika, z własnym zachowaniem i wybranym miejscem w cyklu pracy.

## ADDED Requirements

### Requirement: Tworzenie własnego agenta
System SHALL pozwalać dodać do projektu dowolną liczbę agentów z nazwą, instrukcją zachowania, wyzwalaczem, rodzajem wyniku i uprawnieniami. Własny agent MUST mieć te same możliwości edycji instrukcji i ustawień co agent podstawowy.

#### Scenario: Nowy agent
- **WHEN** użytkownik zapisuje poprawnie opisanego agenta
- **THEN** jego karta pojawia się w kolumnie „Zespół”, a agent reaguje na kolejne zdarzenia, bez uruchamiania dla przeszłych

#### Scenario: Niedozwolone połączenie
- **WHEN** użytkownik wybiera wynik niedostępny dla wyzwalacza albo PR przy uprawnieniach tylko do odczytu
- **THEN** system nie zapisuje agenta i wskazuje przyczynę

### Requirement: Wyzwalacze
System SHALL uruchamiać własnego agenta zgodnie z wybranym wyzwalaczem: nowa wersja PR, merge, wdrożenie na staging, harmonogram albo tylko ręcznie. Każdego agenta MUST dać się także uruchomić ręcznie, jeśli jego wyzwalacz nie wymaga PR ani wydania.

#### Scenario: Harmonogram
- **WHEN** nadchodzi termin z harmonogramu
- **THEN** agent uruchamia się raz na aktualnej gałęzi domyślnej

#### Scenario: Pominięte terminy
- **WHEN** aplikacja lub automatyzacja była wyłączona podczas kilku terminów
- **THEN** po wznowieniu agent uruchamia się najwyżej raz

#### Scenario: Poprzednie uruchomienie trwa
- **WHEN** termin nadchodzi podczas pracy tego samego agenta
- **THEN** nie powstaje drugie uruchomienie

#### Scenario: Ręczne uruchomienie ze wskazówką
- **WHEN** użytkownik wybiera „Uruchom” i dopisuje wskazówkę
- **THEN** agent otrzymuje ją wraz ze swoją instrukcją

#### Scenario: Wdrożenie na staging
- **WHEN** wydanie trafia na staging
- **THEN** agent działa po Testerze, a staging pozostaje zablokowany do końca jego pracy

### Requirement: Wynik pracy
System SHALL wykonać z wynikiem tylko to, co użytkownik wybrał: zapisać raport, dodać komentarz w PR, utworzyć issues albo otworzyć draft PR. Raport MUST być zawsze dostępny w historii agenta.

#### Scenario: Issues
- **WHEN** agent zwraca problemy, a jego wynikiem są issues
- **THEN** powstają issues w ramach limitu zgłoszeń na uruchomienie i przechodzą zwykły triage

#### Scenario: PR ze zmianami
- **WHEN** agent zmienia kod, a jego wynikiem jest PR
- **THEN** powstaje osobny task i draft PR, który przechodzi review i czeka na merge użytkownika, a uwagi wracają do tego agenta

#### Scenario: Nic do zrobienia
- **WHEN** agent nie znajduje problemów ani nie wprowadza zmian
- **THEN** nic nie powstaje na GitHubie, a w historii zostaje raport

#### Scenario: Merge PR własnego agenta
- **WHEN** zostaje zmergowany PR otwarty przez agenta działającego po merge
- **THEN** ten agent nie uruchamia się ponownie z tego powodu

### Requirement: Blokowanie PR
System SHALL pozwalać oznaczyć jako blokującego agenta, który komentuje nowe wersje PR. PR MUST NOT zostać uznany za gotowy do merge, dopóki Reviewer i wszyscy włączeni agenci blokujący nie zaakceptują tej samej wersji.

#### Scenario: Uwagi kilku agentów
- **WHEN** Reviewer i agent blokujący zgłaszają uwagi do tej samej wersji
- **THEN** autor PR otrzymuje je razem, a licznik rund rośnie o jeden

#### Scenario: Agent nieblokujący
- **WHEN** uwagi zgłasza agent nieblokujący
- **THEN** pojawiają się w PR, ale nie zatrzymują cyklu

#### Scenario: Agent blokujący zawodzi
- **WHEN** akcja agenta blokującego nie udaje się po wykorzystaniu ponowień
- **THEN** task czeka na użytkownika, a PR nie jest uznany za gotowy

#### Scenario: Wyłączenie agenta blokującego
- **WHEN** użytkownik wyłącza lub usuwa agenta, na którego czeka PR
- **THEN** PR przestaje na niego czekać

### Requirement: Własna etykieta agenta
System SHALL pozwalać nadać etykietę agentowi Triage, Reviewerowi oraz własnym agentom działającym na wersjach PR i po merge. Pusta oznacza zasady zespołu. Agent z własną etykietą MUST brać tylko issues lub PR z nią, a w przypadku PR zespołu także według etykiet issue, z którego powstał. PR zespołu MUST zawsze przejść przez Reviewera.

#### Scenario: Kilku reviewerów
- **WHEN** PR użytkownika ma tylko etykietę jednego z agentów review
- **THEN** sprawdza go tylko ten agent i tylko na jego decyzję czeka PR

#### Scenario: Etykieta dodana po review
- **WHEN** użytkownik dodaje do sprawdzonego PR etykietę kolejnego agenta
- **THEN** ten agent sprawdza bieżącą wersję, a pozostali nie powtarzają pracy

#### Scenario: Brak agenta blokującego
- **WHEN** do PR użytkownika pasują tylko agenci nieblokujący
- **THEN** PR czeka na merge z informacją, że nikt nie musi go zaakceptować

### Requirement: Usunięcie własnego agenta
System SHALL pozwalać usunąć własnego agenta po potwierdzeniu, z zachowaniem historii jego akcji.

#### Scenario: Usunięcie w trakcie pracy
- **WHEN** użytkownik potwierdza usunięcie pracującego agenta
- **THEN** jego trwająca i oczekujące akcje zostają anulowane, karta znika, a wcześniejsze przebiegi pozostają dostępne

#### Scenario: Otwarty PR usuniętego agenta
- **WHEN** PR usuniętego agenta wymaga poprawek
- **THEN** jego task czeka na użytkownika
