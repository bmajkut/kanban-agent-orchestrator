import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync } from "node:fs";

// Katalog danych aplikacji (baza SQLite). Nadpisywalny przez AGENT_BOARD_DATA_DIR.
export const DATA_DIR = process.env.AGENT_BOARD_DATA_DIR || join(homedir(), ".agent-board");
mkdirSync(DATA_DIR, { recursive: true });

export const DB_PATH = join(DATA_DIR, "agent-board.db");

export const PORT = Number(process.env.PORT || 3001);

// Interfejs nasłuchu. W produkcji ustaw HOST=127.0.0.1 (loopback) — aplikacja nie ma
// autoryzacji i działa w trybie YOLO, więc nie może być osiągalna spoza tailnetu.
// Dev domyślnie 0.0.0.0 (wygoda: proxy Vite, dostęp z innego urządzenia w sieci deva).
export const HOST = process.env.HOST || "0.0.0.0";

// Katalog sesji Claude Code (do kasowania historii przy usuwaniu workspace'a).
export const CLAUDE_PROJECTS_DIR = join(homedir(), ".claude", "projects");

// Podkatalog w repo projektu, w którym tworzymy worktree per workspace.
export const WORKTREES_SUBDIR = ".worktrees";

// Binaria narzędzi (nadpisywalne w testach).
export const CLAUDE_BIN = process.env.AGENT_BOARD_CLAUDE_BIN || "claude";
export const GH_BIN = process.env.AGENT_BOARD_GH_BIN || "gh";

// Tryb "YOLO" — agent nie pyta o zgodę na każdy ruch (jak vibe-kanban).
// Domyślnie włączony; wyłącz ustawiając AGENT_BOARD_YOLO=false.
export const YOLO = process.env.AGENT_BOARD_YOLO !== "false";

