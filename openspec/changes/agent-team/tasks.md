## 1. Spike i podstawy

- [x] 1.1 Sprawdzić na żywo `claude -p` ze `stream-json`, `--json-schema`, `--session-id`, ograniczeniem narzędzi i promptem przez stdin, potem `--resume` tej sesji w `-p` i w PTY; zapisać działające argumenty, format wyniku i błędu limitu użycia oraz potwierdzić działanie na subskrypcji bez klucza API w `design.md`
- [x] 1.2 Dodać skrypt `npm test` oparty na `node --test` z `tsx` i tymczasowym `AGENT_BOARD_DATA_DIR`; weryfikacja: przykładowy test przechodzi i nie dotyka `~/.agent-board`
- [x] 1.3 Dodać tabele `agents`, `agent_jobs`, `agent_job_logs`, `github_issues`, `project_automation`, stan globalny automatyzacji i nowe kolumny `tasks`/`workspaces` w `schema.ts` i `db/index.ts`; weryfikacja: test startu na pustej bazie i na bazie w starym schemacie z danymi

## 2. Sesje nieinteraktywne i workspace'y

- [x] 2.1 Wydzielić wspólny rejestr sesji zapewniający wyłączność na workspace; weryfikacja: test odmawia drugiej sesji, ręczny terminal działa jak dotąd
- [x] 2.2 Napisać runner nieinteraktywny: start, parsowanie strumienia, walidacja wyniku, usunięcie `ANTHROPIC_API_KEY`, limit czasu z zabiciem grupy procesów; weryfikacja: testy z atrapą `claude` dla sukcesu, złego wyniku, błędu, limitu użycia i przekroczenia czasu
- [x] 2.3 Zapisywać czytelny przebieg do `terminal_logs` i zmienić `/ws`, by przy trwającej akcji dawał podgląd bez startu PTY; weryfikacja: podgląd na żywo i po odświeżeniu
- [x] 2.4 Dodać „Przejmij” (API i przycisk); weryfikacja: terminal wznawia rozmowę, a task ma stan `awaiting_human`
- [x] 2.5 Dodać `git fetch`, workspace z `origin/<domyślna>` i na wskazanym SHA oraz oznaczenie agenta i akcji; weryfikacja: test na tymczasowym repo z zajętą gałęzią PR
- [x] 2.6 Dodać tymczasowy worktree i osobny log dla akcji bez taska (Triage); weryfikacja: worktree znika po sukcesie, błędzie i restarcie
- [x] 2.7 Dodać automatyczną archiwizację z ochroną niezacommitowanych zmian i żywych sesji; weryfikacja: testy obu wyjątków

## 3. GitHub

- [x] 3.1 Napisać klienta `gh` (issues z zamykaniem, PR, checki, komentarze, push, draft PR, tag, prerelease) bez użycia powłoki; weryfikacja: testy na atrapie `gh`, w tym treść ze znakami specjalnymi
- [x] 3.2 Dodać znaczniki `kao:job` i `kao:agent` oraz publikację sprawdzającą istniejący efekt; weryfikacja: test ponowienia nie tworzy duplikatu PR, komentarza ani issue
- [x] 3.3 Napisać monitor issues i komentarzy: punkt startowy, zaufani autorzy, zamknięcia, pomijanie komentarzy ze znacznikiem, błędy per projekt; weryfikacja: testy scenariuszy z `github-monitor`
- [x] 3.4 Dodać monitor PR: powiązanie z taskiem, nowe SHA, checki, konflikt, merge, zamknięcie; weryfikacja: testy przejść na nagranych odpowiedziach

## 4. Dyspozytor i role podstawowe

- [x] 4.1 Napisać czystą funkcję przejść stanów z tabeli D1; weryfikacja: testy każdego przejścia i zdarzeń niedozwolonych
- [x] 4.2 Napisać kolejkę: unikalny klucz, priorytety, równoległość, limit PR, ponowienia; weryfikacja: testy limitów i kolejności
- [x] 4.3 Dodać odzyskiwanie po restarcie, wstrzymanie przy limicie użycia oraz globalny i projektowy „stop”; weryfikacja: testy restartu w stanie `running` i `publishing`
- [x] 4.4 Dodać składanie promptów z instrukcji użytkownika i stałego kontraktu, schematy wyników, profile uprawnień i domyślne instrukcje pięciu ról (Triage: prawdziwe błędy najpierw, ostrożność przy przebudowach, duplikaty); weryfikacja: test promptów i argumentów per rola
- [x] 4.5 Podłączyć Triage: task po akceptacji, komentarz przy odmowie, wymóg zgody na duże zmiany; weryfikacja: testy scenariuszy `issue-triage`, w tym zgody od agenta
- [x] 4.6 Dodać ponowny triage po komentarzu i z KAO, odrzucanie nieaktualnego wyniku oraz „Zrealizuj”; weryfikacja: test, że komentarz KAO nie wywołuje pętli
- [x] 4.7 Podłączyć Developera: commity, push, draft PR, brak rezultatu, poprawki w tej samej sesji; weryfikacja: test na lokalnym repo z atrapą agenta
- [x] 4.8 Podłączyć Reviewera: diff i checki w prompcie, wynik związany z SHA, limit rund; weryfikacja: testy nowego commita w trakcie review i limitu rund

## 5. Release i Tester

- [x] 5.1 Dodać konfigurację stagingu i progi wydania oraz tworzenie taska „Wydanie” na ustalonym SHA; weryfikacja: testy progów, ręcznego startu i merge w trakcie wydania
- [x] 5.2 Podłączyć Release: walidacja wersji, komenda z konfiguracji, healthcheck, tag i prerelease, blokada stagingu; weryfikacja: testy sukcesu, błędu i restartu w trakcie wdrożenia
- [x] 5.3 Podłączyć Testera: raport, wynik per issue z wydania, issues ze znacznikiem, limit zgłoszeń, zwolnienie blokady; weryfikacja: test, że zgłoszony błąd wraca do triage
- [x] 5.4 Dodać zamykanie issues z komentarzem (błąd niepotwierdzony, dostarczenie ze stagingiem i bez), `Refs` zamiast `Closes` w PR, powrót niedziałającej poprawki do Developera i triage po ponownym otwarciu; weryfikacja: testy scenariuszy „Zamykanie issues”, w tym otwartego issue po merge

## 6. Własni agenci

- [x] 6.1 Dodać tworzenie, edycję i miękkie usuwanie własnych agentów z walidacją połączeń z tabeli D13 oraz ochronę ról podstawowych; weryfikacja: testy dozwolonych i niedozwolonych połączeń
- [x] 6.2 Dodać wyzwalacze PR, merge i staging; weryfikacja: testy kluczy, kolejności po Testerze i braku pętli po merge własnego PR
- [x] 6.3 Dodać harmonogram i ręczne uruchomienie ze wskazówką; weryfikacja: testy ze sterowanym zegarem dla pominiętych i nakładających się terminów
- [x] 6.4 Dodać wyniki: raport, komentarz, issues, PR z własnym taskiem i poprawkami autora; weryfikacja: test każdego wyniku i braku zmian
- [x] 6.5 Dodać zbiorcze review z agentami blokującymi; weryfikacja: testy wspólnej rundy, awarii i wyłączenia agenta podczas oczekiwania

## 7. API i interfejs

- [x] 7.1 Dodać API automatyzacji, agentów, akcji, decyzji użytkownika, listy issues, triage, wydania i „stop”; weryfikacja: testy endpointów, w tym błędnych danych
- [x] 7.2 Dodać ustawienia automatyzacji projektu z mapowaniem etapów, stagingiem i limitami; weryfikacja: włączenie projektu bez dostępu do GitHuba pokazuje przyczynę
- [x] 7.3 Dodać kolumnę „Zespół” z kartami, historią akcji i pełnoekranowym edytorem instrukcji (Markdown, podgląd stałych zasad, przywrócenie domyślnej, ostrzeżenie o niezapisanych zmianach); weryfikacja: zmieniona instrukcja trafia do następnej akcji, w przeglądarce na desktopie i wąskim ekranie, upuszczenie taska nic nie zmienia
- [x] 7.4 Dodać listę issues z wynikiem triage oraz przyciskami „Triage ponownie” (z opcjonalną wskazówką) i „Zrealizuj”; weryfikacja: oba działają na odrzuconym issue
- [ ] 7.5 Rozszerzyć kartę i widok taska o link GitHub, krok cyklu, wynik triage i przyczynę zatrzymania; weryfikacja: w przeglądarce dla każdego stanu
- [ ] 7.6 Dodać globalny widok „czeka na mnie” z akcjami wznów, zakończ, odeślij oraz globalny „stop”; weryfikacja: decyzja wznawia właściwy krok
- [x] 7.7 Dodać cykliczne odświeżanie boardu; weryfikacja: task z monitora pojawia się bez przeładowania strony i nie przerywa edycji ani przeciągania
- [x] 7.8 Dodać kreator własnego agenta z podpowiedzią dozwolonych wyników i liczbą agentów na wersję PR, przycisk „Uruchom” i usuwanie; weryfikacja: w przeglądarce utworzyć agenta Security blokującego PR i agenta tygodniowego
- [x] 7.9 Dodać etykietę zespołu i własne etykiety agentów oraz przekazywanie pominiętych issues i PR; weryfikacja: testy `labels.test.ts` i okna w przeglądarce
- [x] 7.10 Dodać pytania do agenta o wykonaną pracę; weryfikacja: testy `ask.test.ts` i pytanie do prawdziwego agenta o zamknięty task
- [x] 7.11 Dodać opcjonalny samodzielny merge PR zespołu; weryfikacja: testy `merge.test.ts` i okno w przeglądarce

## 8. Weryfikacja całości i wdrożenie

- [ ] 8.1 Przejść pełną pętlę na testowym repo GitHub z prawdziwymi agentami: issue → triage → PR → review → ręczny merge → staging → test → nowe issue, a osobno odmowa → komentarz użytkownika → ponowny triage → task oraz jeden własny agent blokujący PR; zapisać wynik
- [x] 8.2 Podczas trwającej akcji zrestartować aplikację i użyć „stop”; weryfikacja: brak duplikatów na GitHubie i osieroconych procesów
- [ ] 8.3 Uzupełnić `README.md`, `DEPLOY.md`, `CLAUDE.md` i skill `deploy` o `gh`, kopię bazy, limity, ochronę gałęzi i zakaz obcych autorów bez izolacji; weryfikacja: kroki wykonane na czysto zgodnie z opisem
