## Why

Dziś każdy krok w KAO zaczyna użytkownik: zakłada task, tworzy workspace, otwiera terminal. Celem jest cykl pracy nad projektem, który działa samoczynnie: issue na GitHubie jest oceniane, realizowane, sprawdzane, wydawane na staging i testowane przez zespół agentów, a użytkownik podejmuje tylko kluczowe decyzje (merge, produkcja, sprawy wątpliwe).

## What Changes

- **Zespół per projekt**: przypięta kolumna „Zespół” na boardzie. Każda karta to agent z rolą i instrukcją zachowania, którą użytkownik pisze i zmienia w interfejsie. Pięć ról podstawowych: Triage, Developer, Reviewer, Release, Tester.
- **Własni agenci**: użytkownik dodaje kolejnych członków zespołu, opisuje ich zachowanie i wybiera, kiedy działają, co robią z wynikiem, jakie mają uprawnienia i czy blokują PR.
- **Monitor GitHuba per projekt**: cykliczne odpytywanie bez udziału LLM. Issues trafiają do triage; PR, checki, merge i zamknięcia aktualizują task.
- **Triage przed boardem**: issue staje się taskiem dopiero po akceptacji. Odłożone zostają otwarte na GitHubie z komentarzem wyjaśniającym powód.
- **Ponowny triage**: uruchamia go nowy komentarz użytkownika w issue albo przycisk w KAO. Triage czyta komentarze, więc użytkownik może w nich zlecić realizację i opisać sposób.
- **Zamykanie issues jak w prawdziwym procesie**: gdy weryfikacja nie wykazała błędu albo gdy zmiana została dostarczona i potwierdzona. Zawsze z komentarzem.
- **Dyspozytor w kodzie (nie agent)**: na podstawie zdarzeń zleca akcje, tworzy workspace per akcja, przesuwa taski i pilnuje limitów.
- **Sesje bez nadzoru**: uruchomienia nieinteraktywne z ustrukturyzowanym wynikiem i pewnym statusem końca, z możliwością przejęcia w terminalu.
- **Release i Tester**: wersja na staging skonfigurowaną komendą, testy na stagingu, błędy zgłaszane jako issues, które wracają do triage.
- **Bramki i bezpieczniki**: ręczny merge i produkcja, stan „czeka na mnie”, limity rund, równoległości i otwartych PR, przycisk „stop”.

Poza zakresem: własne etapy w środku cyklu (np. między triage a Developerem), automatyczny merge, wdrożenia produkcyjne, obsługa treści od obcych autorów, izolacja w kontenerach, webhooki, reagowanie na komentarze w PR, rozliczanie kosztów w walucie (agenci działają w ramach subskrypcji Claude).

## Capabilities

### New Capabilities
- `agent-team`: agenci projektu, ich role, instrukcje, uprawnienia i kolumna „Zespół”.
- `custom-agents`: agenci definiowani przez użytkownika, ich wyzwalacze, wyniki, uprawnienia i udział w cyklu.
- `github-monitor`: odpytywanie GitHuba, lista issues, komentarze, śledzenie PR, zaufani autorzy.
- `issue-triage`: ocena issues, tworzenie tasków po akceptacji, komentarze, ponowny triage, zamykanie issues.
- `agent-dispatcher`: kolejka akcji, przejścia cyklu, realizacja, review, bramki, limity i odporność na restart.
- `release-testing`: wydanie na staging, blokada środowiska, testy i zgłaszanie błędów.

### Modified Capabilities
- `task-board`: dyspozytor może przesuwać taski objęte automatyzacją; task ma powiązanie z GitHubem i oznaczenie „czeka na mnie”.
- `agent-session`: dochodzi tryb nieinteraktywny i wyłączność sesji na workspace.
- `agent-workspace`: workspace zna agenta i akcję, z której powstał; workspace na wskazanym commicie.

## Impact

- **Backend**: nowe moduły monitora, dyspozytora, runnera nieinteraktywnego i klienta `gh`; zmiany w `agentRunner.ts`, `workspaceService.ts`, `gitService.ts`, `routes/api.ts`, `index.ts`.
- **Baza**: nowe tabele `agents`, `agent_jobs`, `agent_job_logs`, `github_issues`, `project_automation`; nowe kolumny w `tasks` i `workspaces`. Tylko zmiany addytywne.
- **Frontend**: kolumna „Zespół”, edytor instrukcji agenta, kreator własnego agenta, lista issues z wynikiem triage, ustawienia automatyzacji, widok „czeka na mnie”, podgląd akcji.
- **Zależności na serwerze**: zalogowane `gh` z prawem zapisu do repo oraz `claude` zalogowane na subskrypcję, dostępne dla procesu pm2.
- **Istniejące projekty**: automatyzacja jest domyślnie wyłączona, nic się nie zmienia do czasu jej włączenia.
