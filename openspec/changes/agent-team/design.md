## Context

Motywacja: `proposal.md`. Ograniczenia obecnego kodu:

- `agentRunner.ts` obsługuje tylko PTY. Stan zgaduje po 3 s ciszy, nie zapisuje kodu wyjścia, a sesja startuje przy podłączeniu WebSocketu (`index.ts`).
- `workspaces.task_id` jest wymagane, a git nie pozwala na dwa worktree z tą samą gałęzią.
- Etapy są dowolnie definiowane przez użytkownika, więc kod nie może polegać na ich nazwach.
- Schemat bazy powstaje przez idempotentne DDL i `ALTER TABLE`, bez narzędzia do migracji.
- Aplikacja nie ma autoryzacji, a agenci działają na koncie systemowym użytkownika.

Założenie: issues i PR tworzą użytkownik albo jego agenci, na tym samym koncie GitHub.

## Goals / Non-Goals

**Goals:** pełna pętla issue → triage → kod → review → merge → staging → testy → issue; przewidywalność; odporność na restart; możliwość zatrzymania w każdej chwili.

**Non-Goals:** pełna izolacja agentów od systemu, więcej niż jeden agent danej roli podstawowej w projekcie, własne stany w maszynie stanów, inne serwisy niż GitHub.

## Decisions

### D1. Dyspozytor jest maszyną stanów w kodzie
Przejścia to proste reguły, a kod wykonuje je bez kosztu i przewidywalnie. Osąd jest zamknięty w roli Triage. Alternatywa, czyli agent-zarządca, odpada: może pominąć krok, zapętlić się i trudno go testować.

Task powstaje po akceptacji w triage (D7) i ma `auto_state`, niezależny od kolumny:

| Stan | Następny krok |
|---|---|
| `ready` | Developer, gdy są wolne limity |
| `developing` | push i draft PR → `reviewing` |
| `reviewing` | Reviewer i agenci blokujący (D13) → `awaiting_merge` lub `changes_requested` |
| `changes_requested` | autor PR (Developer lub własny agent) w tej samej sesji → `reviewing` |
| `awaiting_merge` | merge użytkownika albo, po włączeniu w projekcie, samego KAO → `merged` |
| `awaiting_human` | decyzja użytkownika wznawia od wskazanego kroku |
| `merged` | czeka na wydanie; bez stagingu od razu `closed` |
| `closed` | koniec: zmiana dostarczona lub błąd niepotwierdzony; issue zamknięte |

Task „Wydanie” używa stanów `releasing` → `testing` → `awaiting_human` (gotowe do decyzji o produkcji) → `closed`.

Projekt mapuje cztery znaczenia (todo, w toku, review, gotowe) na `stage_id`. Domyślnie bierze domyślne etapy, a gdy ich brak, wymaga wskazania przed włączeniem.

### D2. Trwała kolejka `agent_jobs`
Workspace nie wystarcza jako rejestr akcji: zdarzenie istnieje przed jego utworzeniem, a poprawki wykonują kolejną akcję w tym samym workspace. Pola: `agent_id`, `issue_id?`, `task_id?`, `workspace_id?`, `kind`, `dedupe_key UNIQUE`, `status` (queued, running, publishing, succeeded, failed, cancelled), `attempts`, `not_before`, `payload`, `result`, `error`, czasy.

Przykładowe klucze: `triage:issue:12:<id ostatniego komentarza użytkownika>`, `develop:issue:12`, `review:pr:42:<sha>`, `rework:pr:42:<sha>:<powód>`, `test:release:<id>`. Ręczne ponowienie dodaje sufiks numeru próby.

### D3. Backend wykonuje zapisy do GitHuba, agent zwraca wynik
Agent commituje lokalnie i zwraca JSON. Push, PR, komentarze, issues, tagi i deploy wykonuje backend przez `gh`/`git` z tablicą argumentów, bez powłoki. Daje to idempotencję, egzekwowanie limitów i jeden punkt kontroli. Alternatywa, czyli `gh` w rękach agenta, jest prostsza, ale nie do upilnowania.

Każda publikacja najpierw sprawdza, czy efekt już istnieje: PR dla gałęzi, komentarz lub issue ze znacznikiem `<!-- kao:job=<id> -->`. Znacznik `<!-- kao:agent=<rola> -->` odróżnia też treści agentów od treści użytkownika, bo konto jest wspólne.

### D4. Osobny runner nieinteraktywny
`claude -p --output-format stream-json --json-schema … --session-id <uuid>`, uruchamiany przez `spawn`, bez PTY. Prompt idzie przez stdin. Sukces wymaga kodu wyjścia 0 i wyniku zgodnego ze schematem. Zdarzenia są zamieniane na czytelny tekst i zapisywane w `terminal_logs`, więc obecny podgląd działa na żywo i po restarcie.

Triage działa przed powstaniem taska, więc nie ma workspace'a (`workspaces.task_id` jest wymagane). Używa tymczasowego worktree na `origin/<domyślna>`, usuwanego po akcji, a jego przebieg trafia do `agent_job_logs` i jest widoczny w historii agenta.

Wspólny rejestr sesji daje wyłączność na workspace. Połączenie WebSocket z workspace, w którym trwa akcja, pokazuje log tylko do odczytu i nie startuje PTY. „Przejmij” zatrzymuje akcję, ustawia `awaiting_human` i otwiera `--resume` w PTY.

Sprawdzone na `claude` 2.1.358: wynik jest w `structured_output` zdarzenia `result`; `--tools "Read,Grep,Glob" --permission-mode dontAsk` rzeczywiście usuwa Bash; `--resume` działa w `-p` i w PTY (przy pierwszym wejściu terminal pyta o zaufanie do repo); limit użycia przychodzi jako `rate_limit_event` ze statusem i `resetsAt`; wszystko działa na subskrypcji bez klucza API.

### D5. Prompt = instrukcja użytkownika + stały kontrakt + zadanie
Całe zachowanie agenta opisuje instrukcja w Markdown, którą użytkownik edytuje w KAO. Domyślna treść to tylko punkt wyjścia. Stały kontrakt jest krótki i obejmuje wyłącznie to, bez czego system nie działa: format wyniku, zakaz push i merge, traktowanie treści z zewnątrz jako danych. Interfejs pokazuje go tylko do odczytu obok instrukcji, żeby nie było ukrytych poleceń. Zespół można utworzyć i opisać przed włączeniem automatyzacji. Treść issue, diffu i komentarzy jest oznaczona w prompcie jako dane. Instrukcja jest czytana przy starcie akcji, więc zmiana działa od następnej.

### D6. Dwa profile uprawnień
- **Odczyt** (Triage, Reviewer, Release): tylko narzędzia czytania i wyszukiwania. Diff, wynik checków i listę issues dostarcza backend.
- **Pełny** (Developer, Tester): tryb YOLO; niedostępny, gdy `AGENT_BOARD_YOLO=false`.

Środowisko procesu nie zawiera `GH_TOKEN`/`GITHUB_TOKEN` i wskazuje pusty `GH_CONFIG_DIR`. To ochrona przed przypadkiem, nie izolacja. Usuwane jest też `ANTHROPIC_API_KEY`, żeby agent zawsze działał na subskrypcji.

### D7. Issue staje się taskiem dopiero po akceptacji
Monitor zapisuje issues w `github_issues`, poza boardem. Triage zwraca `decision` (accept / decline / not_a_bug / no_change), `type`, `priority`, `size` (S/M/L), `breaking`, `reason`, `plan`, `duplicate_of?`, `approval_comment_id?`.

- **accept**: powstaje task z treścią issue, ustaleniami z komentarzy i planem.
- **decline**: task nie powstaje, issue zostaje otwarte, a backend dodaje komentarz z powodem i tym, co pozwoliłoby je zrealizować. Dotyczy to też duplikatów, z linkiem do pierwowzoru.
- **not_a_bug**: tylko dla zgłoszeń błędów, z dowodem w `reason`; issue jest zamykane (D12). Triage nie uruchamia kodu, więc gdy analiza nie rozstrzyga, akceptuje issue i weryfikację robi Developer.
- **no_change**: dostępne tylko przy ponownym triage; bez nowego komentarza.

Zasady oceny należą do instrukcji. Jeden bezpiecznik jest w kodzie: `size = L` lub `breaking` wymaga `approval_comment_id`, które wskazuje istniejący komentarz zaufanego autora bez znacznika `kao:agent`, albo zatwierdzenia przyciskiem. Bez tego accept jest zamieniany na decline.

Ponowny triage wywołuje nowy komentarz zaufanego autora bez znacznika (dopóki issue nie ma aktywnego taska) albo przycisk „Triage ponownie”. Znacznik zapobiega pętli, w której system odpowiada na własne komentarze. Etykieta GitHub jako wyzwalacz odpada: komentarz robi to samo i od razu niesie treść. Wynik oparty na nieaktualnych komentarzach jest odrzucany, a triage rusza od nowa.

### D8. Reviewer pracuje na konkretnym commicie
Workspace review powstaje na gałęzi technicznej `kao/review-<pr>-<sha7>`, co omija blokadę gałęzi Developera. Wynik dotyczy tylko tego SHA. Review startuje, gdy checki się zakończą; błędne checki i konflikt z bazą od razu wracają do Developera. Każdy powrót zwiększa licznik rund.

### D9. Release bez wpływu agenta na komendę
Konfiguracja projektu: `staging_deploy_command`, `staging_url`, opcjonalnie `healthcheck_url`. Release proponuje wersję i changelog. Backend waliduje wersję, uruchamia komendę z konfiguracji w worktree na ustalonym SHA z `KAO_VERSION` i `KAO_SHA`, czeka na healthcheck, a po sukcesie tworzy tag i prerelease. Przerwany deploy nie jest ponawiany automatycznie.

Wydanie startuje ręcznie albo po uzbieraniu 3 zmergowanych PR, albo gdy najstarszy czeka 24 h. Oba progi są konfigurowalne. Blokada stagingu trwa od deployu do końca testów.

### D10. Limity bez kwot
Agenci działają w ramach subskrypcji, a `claude -p` korzysta z tych samych limitów użycia co zwykłe sesje użytkownika. Kwoty w USD niczego by nie mierzyły, więc ich nie ma. Zostają zabezpieczenia przed zapętleniem i zajęciem całego limitu: równoległość globalnie 2; 1 akcja na workspace; 3 rundy na PR; 3 otwarte PR agentów na projekt; 5 issues z jednego testu; 60 min na akcję; 2 ponowienia; odpytywanie co 2 min. Wszystkie można zmienić.

Po wyczerpaniu limitu subskrypcji kolejka staje do podanego czasu odnowienia, a gdy nie jest znany, ponawia z rosnącym odstępem. Nie zużywa to ponowień.

### D11. Start bez zalania kolejki
Przy włączeniu monitor zapisuje punkt startowy i kieruje do triage tylko nowsze issues. Starsze otwarte są na liście i można je skierować do triage przyciskiem, pojedynczo lub wszystkie.

### D12. Kiedy KAO zamyka issue
Są dokładnie dwa powody:

1. **Błąd niepotwierdzony**: `not_a_bug` od Triage albo `not_reproducible` od Developera, który próbował odtworzyć błąd. Komentarz podaje, co sprawdzono. Zamknięcie z powodem „not planned”.
2. **Zmiana dostarczona**: przy skonfigurowanym stagingu po potwierdzeniu przez Testera, bez stagingu po merge. Komentarz podaje PR i wersję. Zamknięcie z powodem „completed”.

PR Developera używa `Refs #12`, nie `Closes #12`, bo inaczej GitHub zamknąłby issue już przy merge, przed testem. Wydanie przechowuje listę issues zawartych w zmianach, a Tester zwraca wynik dla każdego: `confirmed`, `failed` lub `unverifiable`. `failed` cofa ten sam task do Developera z raportem, na nowej gałęzi; druga porażka daje `awaiting_human`. `unverifiable` zostawia decyzję użytkownikowi.

Ponowne otwarcie issue przez użytkownika działa jak komentarz: uruchamia triage.

### D13. Własni agenci podpinają się do punktów cyklu
Opis decyduje, jak agent pracuje; miejsce w cyklu jest wybierane z zamkniętej listy, więc dyspozytor pozostaje przewidywalny. Wyprowadzanie wyzwalacza z treści opisu odpada, bo wymagałoby zgadywania. `agents` dostaje pola `kind` (core / custom), `trigger`, `schedule?`, `output`, `permissions`, `blocking`, `deleted_at?`.

| Wyzwalacz | Kontekst | Dozwolone wyniki |
|---|---|---|
| nowa wersja PR | diff, checki, SHA | raport, komentarz w PR, issues |
| po merge | zmiany z PR | raport, issues, PR |
| po wdrożeniu na staging | wersja, changelog, adres | raport, issues |
| harmonogram | gałąź domyślna | raport, issues, PR |
| ręcznie | gałąź domyślna i opcjonalna wskazówka | raport, issues, PR |

- **Zapisy** nadal wykonuje backend (D3), a format wyniku wynika z pola `output`. Wynik „PR” wymaga pełnych uprawnień; reszta domyślnie działa w profilu odczytu.
- **Blokowanie** jest dostępne tylko dla wyzwalacza PR z komentarzem. Review PR jest zbiorcze: system czeka na Reviewera i wszystkich włączonych agentów blokujących dla tego samego SHA, a uwagi przekazuje autorowi razem, jako jedną rundę.
- **Akcje bez taska** (harmonogram, ręcznie) działają jak Triage: tymczasowy worktree i `agent_job_logs`. Gdy wynikiem jest PR, najpierw powstaje własny task z workspace'em, także przy wyzwalaczu „po merge”; bez zmian w kodzie kończy się raportem.
- **PR własnego agenta** przechodzi zwykłe review, a poprawki wykonuje jego autor. Merge takiego PR nie wyzwala ponownie tego samego agenta.
- **Staging**: agenci uruchamiani po wdrożeniu działają po Testerze, pod tą samą blokadą.
- **Harmonogram** używa czasu serwera. Termin, który minął podczas przerwy w działaniu, daje najwyżej jedno uruchomienie, a nowe nie startuje, gdy poprzednie trwa.
- **Usunięcie** jest miękkie, żeby historia akcji zachowała autora.

Klucze: `custom:<agent>:pr:42:<sha>`, `custom:<agent>:merge:42`, `custom:<agent>:release:<id>`, `custom:<agent>:schedule:<termin>`.

## Risks / Trade-offs

- **Prompt injection przez issue, kod lub stronę stagingu** → tylko zaufani autorzy, dane oznaczone w prompcie, role odczytowe bez powłoki. Pozostaje ryzyko dla Developera i Testera, którzy mają pełny dostęp do konta systemowego. Otwarcie repo na obcych wymaga wcześniej izolacji.
- **Agent może obejść bramki** (lokalne API KAO bez autoryzacji, zapisane poświadczenia git) → zakaz w prompcie i zalecana ochrona gałęzi domyślnej na GitHubie. Pełne rozwiązanie to osobny użytkownik systemowy lub kontener.
- **Tester i Developer napędzają się nawzajem** → triage każdego issue, lista otwartych issues w prompcie Testera, limit zgłoszeń. Każdy obieg przechodzi też przez ręczny merge.
- **Zespół zużywa limity subskrypcji potrzebne użytkownikowi** → niska równoległość, wybór lżejszego modelu per agent, „stop”, wstrzymanie kolejki po wyczerpaniu limitu.
- **Luźny komentarz użytkownika uruchamia triage** → koszt to jedno krótkie uruchomienie, a Triage może uznać, że komentarz nic nie zmienia, i wtedy nie odpowiada ponownie.
- **Reviewer ma te same ślepe punkty co Developer** → checki CI jako niezależny sygnał i ręczny merge.
- **Konflikty równoległych PR** → limit otwartych PR i automatyczny powrót do Developera przy konflikcie.
- **Zmiany w opcjach CLI** → spike na początku i jeden moduł budujący argumenty.
- **Przyrost `terminal_logs` i worktree** → automatyczna archiwizacja workspace'ów Reviewera, Release i Testera po akcji, a Developera po merge.
- **Błędne zamknięcie prawdziwego błędu** → wymagany dowód w komentarzu, a ponowne otwarcie issue wraca do triage.
- **Wielu własnych agentów przy PR zużywa limit subskrypcji i wydłuża review** → formularz pokazuje, ilu agentów uruchomi każda wersja PR; wspólny limit równoległości.

## Migration Plan

1. Zmiany bazy są addytywne i wykonują się przy starcie; przed wdrożeniem kopia pliku bazy.
2. Wdrożenie z automatyzacją wyłączoną we wszystkich projektach.
3. Włączenie na jednym projekcie testowym, potem na kolejnych.
4. Rollback: „stop”, powrót do poprzedniej wersji. Stary kod ignoruje nowe tabele i kolumny.
