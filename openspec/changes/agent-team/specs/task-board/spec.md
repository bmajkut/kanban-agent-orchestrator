## MODIFIED Requirements

### Requirement: Rozdzielenie etapu od stanu runtime workspace’a

System SHALL traktować etap kanban taska (`stage_id`) i stan runtime workspace’a jako dwie niezależne osie; zmiana stanu agenta NIE MUSI automatycznie zmieniać etapu taska. Etap taska objętego automatyzacją SHALL zmieniać się wraz z postępem cyklu zespołu, według mapowania etapów projektu.

#### Scenario: Agent zmienia stan, etap pozostaje

- **WHEN** workspace taska nieobjętego automatyzacją zmienia `runtime_status` (np. z running na waiting-for-input)
- **THEN** etap taska na kanbanie pozostaje bez zmian, dopóki użytkownik sam go nie przeniesie

#### Scenario: Postęp cyklu przesuwa task

- **WHEN** task objęty automatyzacją przechodzi do kolejnego kroku cyklu
- **THEN** system przenosi go do etapu przypisanego temu krokowi

#### Scenario: Ręczne przeniesienie taska objętego automatyzacją

- **WHEN** użytkownik przenosi taki task do innego etapu
- **THEN** zmienia się tylko etap, a krok cyklu i zlecone akcje pozostają bez zmian

## ADDED Requirements

### Requirement: Mapowanie etapów

System SHALL przypisywać krokom cyklu (do zrobienia, w toku, review, gotowe) etapy projektu i pozwalać zmienić to przypisanie.

#### Scenario: Własne nazwy etapów

- **WHEN** projekt nie ma domyślnych etapów
- **THEN** włączenie automatyzacji wymaga wskazania etapów przez użytkownika

#### Scenario: Usunięcie przypisanego etapu

- **WHEN** użytkownik usuwa etap używany w mapowaniu włączonej automatyzacji
- **THEN** system blokuje usunięcie i podaje przyczynę

### Requirement: Informacje o automatyzacji na karcie taska

System SHALL pokazywać na karcie taska numer i link issue lub PR, krok cyklu oraz wyraźne oznaczenie „czeka na mnie” z przyczyną.

#### Scenario: Task czeka na użytkownika

- **WHEN** cykl zatrzymuje się na decyzji użytkownika
- **THEN** karta jest wyróżniona i podaje przyczynę
