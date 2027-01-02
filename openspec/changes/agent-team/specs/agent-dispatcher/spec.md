## Purpose

Prowadzenie tasków przez cykl pracy zespołu: kolejka akcji, realizacja, review, bramki dla użytkownika oraz limity i odporność na awarie.

## ADDED Requirements

### Requirement: Jednokrotna obsługa zdarzenia
System SHALL trwale zapisywać akcje w kolejce i dla jednego zdarzenia wykonać najwyżej jedną akcję, także po restarcie.

#### Scenario: Zdarzenie wykryte dwa razy
- **WHEN** to samo zdarzenie zostaje wykryte ponownie
- **THEN** nie powstaje druga akcja

#### Scenario: Restart w trakcie akcji
- **WHEN** aplikacja restartuje się podczas pracy agenta
- **THEN** akcja jest ponawiana w tej samej sesji, w ramach limitu prób

#### Scenario: Restart w trakcie publikacji
- **WHEN** aplikacja restartuje się po utworzeniu PR, komentarza lub issue, ale przed zapisaniem tego faktu
- **THEN** system odnajduje istniejący efekt i nie tworzy duplikatu

### Requirement: Kolejność realizacji
System SHALL wybierać zaakceptowane taski według priorytetu, a przy równym priorytecie od najstarszego.

#### Scenario: Pilny błąd
- **WHEN** w kolejce są zadania o niższym priorytecie i pojawia się pilny błąd
- **THEN** pilny błąd rusza jako pierwszy po zwolnieniu miejsca, bez przerywania trwającej pracy

### Requirement: Realizacja kończy się draft PR
System SHALL po udanej akcji Developera wypchnąć gałąź i utworzyć draft PR powiązany z issue.

#### Scenario: Udana realizacja
- **WHEN** Developer kończy pracę z commitami
- **THEN** powstaje draft PR, a task przechodzi do etapu review

#### Scenario: Brak rezultatu
- **WHEN** Developer kończy bez commitów i bez wykazania, że błąd nie występuje, z niezacommitowanymi zmianami lub zgłasza blokadę
- **THEN** PR nie powstaje, a task czeka na użytkownika z podaną przyczyną

### Requirement: Review i poprawki
System SHALL zlecać review każdej nowej wersji PR po zakończeniu checków. Uwagi, błędne checki i konflikt MUST wracać do agenta, który otworzył PR, w tej samej sesji, do limitu rund. Reviewer SHALL dostawać wyniki i logi checków oraz opisywać, co sprawdził.

#### Scenario: Uwagi blokujące
- **WHEN** Reviewer zwraca uwagi blokujące
- **THEN** system publikuje je na PR i zleca Developerowi poprawki

#### Scenario: Rozmowa o uwadze
- **WHEN** Reviewer zgłasza uwagę, także niebędącą blokującą
- **THEN** powstaje osobny wątek na PR, Developer odpowiada na niego poprawką albo uzasadnieniem, a Reviewer zamyka wątek lub pisze, czego brakuje

#### Scenario: Otwarte wątki
- **WHEN** PR zespołu ma otwarty wątek agenta, którego zgoda się liczy
- **THEN** PR nie jest gotowy do merge

#### Scenario: Odmowa zmian bez nowego commita
- **WHEN** Developer uzasadnia, że niczego nie zmienia
- **THEN** Reviewer ocenia odpowiedzi dla tej samej wersji PR

#### Scenario: Pominięta uwaga
- **WHEN** agent kończy pracę bez odpowiedzi na którąś z uwag
- **THEN** wynik nie jest publikowany, a akcja jest ponawiana

#### Scenario: Brak zgody
- **WHEN** agenci nie dochodzą do porozumienia w limicie rund
- **THEN** task czeka na użytkownika ze stanowiskami obu stron, a rozstrzyga jego decyzja w KAO, komentarz w wątku lub zamknięcie wątku na GitHubie

#### Scenario: Review bez uwag
- **WHEN** Reviewer i włączeni agenci blokujący nie mają otwartych uwag, a checki przeszły
- **THEN** PR przestaje być draftem, a task czeka na merge użytkownika

#### Scenario: Nowy commit w trakcie review
- **WHEN** w PR pojawia się nowy commit przed końcem review
- **THEN** wynik dla starego commita nie odblokowuje merge, a nowa wersja przechodzi osobne review

#### Scenario: Limit rund
- **WHEN** liczba powrotów PR do autora osiąga limit
- **THEN** task zostaje oznaczony „czeka na mnie” i kolejne akcje nie startują

### Requirement: Merge za zgodą użytkownika
System MUST NOT wykonywać wdrożenia produkcyjnego ani merge PR użytkownika. PR zespołu SHALL domyślnie czekać na merge użytkownika. Użytkownik MUST móc osobno dla projektu włączyć samodzielny merge i podać pliki, których zmiany zawsze zostają dla niego.

#### Scenario: Samodzielny merge
- **WHEN** merge jest włączony, checki przeszły, a Reviewer i agenci blokujący zaakceptowali aktualną wersję PR zespołu
- **THEN** system scala dokładnie tę wersję wybraną metodą, a cykl biegnie dalej

#### Scenario: Zmiana zastrzeżonych plików
- **WHEN** PR zmienia plik z listy użytkownika
- **THEN** czeka na jego merge, a task podaje powód

#### Scenario: Brak pewności
- **WHEN** PR nie ma checków, jest szkicem, ma nowszą wersję albo otworzył go agent uruchamiany po merge
- **THEN** system go nie scala

#### Scenario: Nieudany merge
- **WHEN** GitHub odmawia merge
- **THEN** powód jest widoczny w tasku, a system ponawia próbę przy następnym odczycie

#### Scenario: PR gotowy
- **WHEN** PR przeszedł review i checki
- **THEN** system tylko powiadamia w widoku „czeka na mnie” i podaje link do PR

### Requirement: Decyzje użytkownika
System SHALL pokazywać listę wszystkich spraw czekających na użytkownika ze wszystkich projektów, z przyczyną, i pozwalać wznowić, zakończyć lub odesłać task z komentarzem.

#### Scenario: Wznowienie zablokowanego taska
- **WHEN** użytkownik odpowiada na blokadę zgłoszoną przez Developera
- **THEN** Developer wznawia pracę w tej samej sesji z tą odpowiedzią

#### Scenario: Odesłanie PR do poprawy
- **WHEN** użytkownik odsyła gotowy PR Developera z komentarzem
- **THEN** Developer otrzymuje komentarz jako poprawkę, a licznik rund zaczyna się od nowa

### Requirement: Limity
System SHALL egzekwować limity agentów pracujących jednocześnie (łącznie i na projekt) oraz czasu akcji. Agenci MUST działać w ramach subskrypcji Claude, bez użycia klucza API.

#### Scenario: Limit pracujących agentów
- **WHEN** taski czekają na checki, merge albo wydanie
- **THEN** nie zajmują miejsca, a limit dotyczy tylko agentów, którzy właśnie pracują

#### Scenario: Zalew nowych zgłoszeń
- **WHEN** w kolejce czeka dużo ocen nowych issues oraz inna praca
- **THEN** najpierw idą poprawki, review i wydania, potem nowe taski, a Triage zajmuje najwyżej około jednej czwartej miejsc; przy jednym miejscu Triage i nowe taski idą na zmianę

#### Scenario: Krok czeka w kolejce
- **WHEN** następny krok taska jeszcze nie ruszył
- **THEN** task pokazuje, co czeka i dlaczego (kolejka, limit Claude, zatrzymanie, ponowienie)

#### Scenario: „Finish” po merge
- **WHEN** użytkownik kończy task, którego PR jest już scalony na GitHubie
- **THEN** task idzie dalej do wydania, testów i zamknięcia issue

#### Scenario: Przekroczony czas
- **WHEN** akcja przekracza limit czasu
- **THEN** proces wraz z potomnymi zostaje zakończony, a akcja uznana za nieudaną

#### Scenario: Wyczerpany limit subskrypcji
- **WHEN** agent kończy się z powodu limitu użycia subskrypcji
- **THEN** cała kolejka czeka na odnowienie limitu i rusza sama, bez zużywania prób, a przyczyna jest widoczna

#### Scenario: Wyczerpane próby
- **WHEN** akcja nie udaje się po wykorzystaniu ponowień
- **THEN** task zostaje oznaczony „czeka na mnie” z ostatnim błędem

### Requirement: Zatrzymanie automatyzacji
System SHALL udostępniać „stop” globalnie i per projekt. Stan MUST przetrwać restart.

#### Scenario: Globalny stop
- **WHEN** użytkownik naciska „stop”
- **THEN** trwające akcje agentów zostają przerwane, nowe nie startują, a ręczne sesje w terminalu działają dalej

#### Scenario: Wznowienie
- **WHEN** użytkownik wznawia automatyzację
- **THEN** przerwane akcje wracają do kolejki
