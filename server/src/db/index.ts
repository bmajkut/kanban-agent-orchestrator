import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema.ts";
import { DB_PATH } from "../config.ts";

const sqlite = new Database(DB_PATH);
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");

// Idempotent DDL — the schema is created on startup (v1, no separate migrations).
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    repo_path TEXT NOT NULL,
    default_branch TEXT NOT NULL,
    default_agent_type TEXT NOT NULL DEFAULT 'claude',
    base_from_remote INTEGER NOT NULL DEFAULT 1,
    branch_prefix TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS stages (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    position INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    stage_id TEXT NOT NULL REFERENCES stages(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'medium',
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'worktree',
    branch TEXT NOT NULL,
    worktree_path TEXT,
    base_branch TEXT NOT NULL,
    agent_type TEXT NOT NULL DEFAULT 'claude',
    agent_session_id TEXT,
    runtime_status TEXT NOT NULL DEFAULT 'idle',
    runtime_status_at INTEGER,
    status TEXT NOT NULL DEFAULT 'active',
    is_primary INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS terminal_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    chunk TEXT NOT NULL,
    ts INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
  CREATE INDEX IF NOT EXISTS idx_workspaces_task ON workspaces(task_id);
  CREATE INDEX IF NOT EXISTS idx_logs_workspace ON terminal_logs(workspace_id);
  -- "last activity" per workspace (sidebar ordering) and newest-first replay/pruning.
  CREATE INDEX IF NOT EXISTS idx_logs_ws_ts ON terminal_logs(workspace_id, ts);
  CREATE INDEX IF NOT EXISTS idx_logs_ws_id ON terminal_logs(workspace_id, id);
`);

// Light migrations: add columns missing from databases created by older versions.
function addColumn(table: string, column: string, ddl: string) {
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}
addColumn("tasks", "priority", "TEXT NOT NULL DEFAULT 'medium'");
addColumn("projects", "default_agent_type", "TEXT NOT NULL DEFAULT 'claude'");
addColumn("projects", "base_from_remote", "INTEGER NOT NULL DEFAULT 1");
addColumn("projects", "branch_prefix", "TEXT NOT NULL DEFAULT ''");
addColumn("workspaces", "kind", "TEXT NOT NULL DEFAULT 'worktree'");
addColumn("workspaces", "runtime_status_at", "INTEGER");

export const db = drizzle(sqlite, { schema });
export { sqlite, schema };
