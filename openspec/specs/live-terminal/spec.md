# live-terminal Specification

## Purpose

Dwukierunkowy terminal na żywo w przeglądarce: strumieniowanie wyjścia/wejścia procesu agenta przez WebSocket oraz buforowanie logów z replayem po reconnect.

## Requirements

### Requirement: Dwukierunkowy strumień terminala przez WebSocket

System SHALL strumieniować wyjście procesu agenta (stdout/stderr PTY) do terminala w przeglądarce (xterm.js) oraz przekazywać wejście użytkownika (stdin) i zdarzenia zmiany rozmiaru z powrotem do PTY, w czasie rzeczywistym.

#### Scenario: Wyświetlenie wyjścia na żywo

- **WHEN** proces agenta wypisuje dane na wyjście
- **THEN** dane są przesyłane przez WebSocket i renderowane w terminalu przeglądarki bez odświeżania strony

#### Scenario: Interakcja z agentem

- **WHEN** użytkownik wpisuje tekst w terminalu przeglądarki
- **THEN** wejście jest przekazywane do `pty.write`, a agent reaguje jak w lokalnym terminalu (interakcja jak w vibe-kanban)

#### Scenario: Zmiana rozmiaru terminala

- **WHEN** użytkownik zmienia rozmiar okna terminala
- **THEN** system przekazuje nowe wymiary (cols/rows) do PTY, aby układ wyjścia pozostał poprawny

### Requirement: Bufor logów i replay po reconnect

System SHALL buforować wyjście terminala (`terminal_logs`) tak, aby po ponownym otwarciu workspace’a lub odświeżeniu strony użytkownik zobaczył dotychczasową historię, a nie pusty ekran.

#### Scenario: Replay po odświeżeniu

- **WHEN** użytkownik odświeża stronę lub wraca do aktywnego workspace’a
- **THEN** system odtwarza zbuforowane wyjście terminala do bieżącego momentu, a następnie kontynuuje strumień na żywo

#### Scenario: Reconnect WebSocket

- **WHEN** połączenie WebSocket zostaje zerwane i ponownie nawiązane
- **THEN** system wznawia strumień bez utraty wyjścia wyprodukowanego w trakcie rozłączenia (z bufora)
