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

// Working folders for workspaces that don't use a git repo (repo-less projects, "no code" tasks).
// Overridable via AGENT_BOARD_SCRATCH_DIR.
export const SCRATCH_DIR = process.env.AGENT_BOARD_SCRATCH_DIR || join(DATA_DIR, "scratch");

// Terminal output kept per workspace in terminal_logs. Replay only ever shows the last 256 KB,
// so anything far beyond that just bloats the (synchronous) SQLite database.
export const LOG_CAP_BYTES = Math.max(512 * 1024, Number(process.env.AGENT_BOARD_LOG_CAP_MB || 2) * 1024 * 1024);

// Agent sessions with no terminal activity for this long are stopped (only agents whose
// conversation can be resumed later). 0 disables it.
export const IDLE_STOP_MS = Math.max(0, Number(process.env.AGENT_BOARD_IDLE_STOP_HOURS ?? 24)) * 3600 * 1000;

// "YOLO" mode — the agent doesn't ask for approval on every action (like vibe-kanban).
// Enabled by default; disable with AGENT_BOARD_YOLO=false.
export const YOLO = process.env.AGENT_BOARD_YOLO !== "false";

// Host names (no port, comma-separated) accepted on /mcp besides localhost, e.g. this machine's
// tailnet name when the MCP client runs on another device.
export const MCP_ALLOWED_HOSTS = (process.env.AGENT_BOARD_MCP_ALLOWED_HOSTS || "")
  .split(",")
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);
