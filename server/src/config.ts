import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync } from "node:fs";

// App data directory (SQLite database). Overridable via AGENT_BOARD_DATA_DIR.
export const DATA_DIR = process.env.AGENT_BOARD_DATA_DIR || join(homedir(), ".agent-board");
mkdirSync(DATA_DIR, { recursive: true });

export const DB_PATH = join(DATA_DIR, "agent-board.db");

export const PORT = Number(process.env.PORT || 3001);

// Listen interface. In production set HOST=127.0.0.1 (loopback) — the app has no
// authorization and runs in YOLO mode, so it must not be reachable outside the tailnet.
// Dev defaults to 0.0.0.0 (convenience: Vite proxy, access from another device on the dev network).
export const HOST = process.env.HOST || "0.0.0.0";

// Claude Code session directory (for deleting history when a workspace is removed).
export const CLAUDE_PROJECTS_DIR = join(homedir(), ".claude", "projects");

// Subdirectory in the project repo where per-workspace worktrees are created.
export const WORKTREES_SUBDIR = ".worktrees";

// Binaria narzędzi (nadpisywalne w testach).
export const CLAUDE_BIN = process.env.AGENT_BOARD_CLAUDE_BIN || "claude";
export const GH_BIN = process.env.AGENT_BOARD_GH_BIN || "gh";

// Default parent directory for repos created from the app (when a project is created
// without pointing at an existing repo). Overridable via AGENT_BOARD_PROJECTS_DIR.
export const PROJECTS_DIR = process.env.AGENT_BOARD_PROJECTS_DIR || join(homedir(), "agent-board-projects");

// "YOLO" mode — the agent doesn't ask for approval on every action (like vibe-kanban).
// Enabled by default; disable with AGENT_BOARD_YOLO=false.
export const YOLO = process.env.AGENT_BOARD_YOLO !== "false";

