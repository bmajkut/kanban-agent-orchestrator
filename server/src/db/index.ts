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
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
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
function addColumn(table: string, column: string, ddl: string): boolean {
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (cols.some((c) => c.name === column)) return false;
  sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  return true;
}
addColumn("tasks", "priority", "TEXT NOT NULL DEFAULT 'medium'");
// ALTER TABLE rejects DEFAULT (unixepoch()), hence 0 + backfill from the creation date.
sqlite.transaction(() => {
  if (addColumn("tasks", "updated_at", "INTEGER NOT NULL DEFAULT 0")) sqlite.exec("UPDATE tasks SET updated_at = created_at");
})();
addColumn("projects", "default_agent_type", "TEXT NOT NULL DEFAULT 'claude'");
addColumn("projects", "base_from_remote", "INTEGER NOT NULL DEFAULT 1");
addColumn("projects", "branch_prefix", "TEXT NOT NULL DEFAULT ''");
addColumn("workspaces", "kind", "TEXT NOT NULL DEFAULT 'worktree'");
addColumn("workspaces", "runtime_status_at", "INTEGER");

// --- Zespół agentów: tabele i kolumny addytywne (stary kod je ignoruje). ---
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL, instruction TEXT NOT NULL,
    model TEXT, timeout_min INTEGER NOT NULL DEFAULT 60, enabled INTEGER NOT NULL DEFAULT 1,
    trigger TEXT, schedule TEXT, output TEXT, permissions TEXT NOT NULL,
    blocking INTEGER NOT NULL DEFAULT 0, schedule_cursor INTEGER,
    created_at INTEGER NOT NULL, deleted_at INTEGER
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_agents_core ON agents(project_id, role) WHERE kind = 'core';

  CREATE TABLE IF NOT EXISTS agent_jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL, issue_id TEXT, task_id TEXT, workspace_id TEXT,
    kind TEXT NOT NULL, dedupe_key TEXT NOT NULL UNIQUE, status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, publish_attempts INTEGER NOT NULL DEFAULT 0,
    not_before INTEGER NOT NULL DEFAULT 0, payload TEXT NOT NULL, result TEXT, error TEXT,
    session_id TEXT, pid INTEGER, created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_jobs_status ON agent_jobs(status);
  CREATE INDEX IF NOT EXISTS idx_jobs_agent ON agent_jobs(agent_id);

  CREATE TABLE IF NOT EXISTS agent_job_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT NOT NULL REFERENCES agent_jobs(id) ON DELETE CASCADE,
    chunk TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_job_logs ON agent_job_logs(job_id);

  CREATE TABLE IF NOT EXISTS github_issues (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    number INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, author TEXT NOT NULL,
    url TEXT NOT NULL, state TEXT NOT NULL, trusted INTEGER NOT NULL, comments TEXT NOT NULL,
    last_user_comment_id TEXT, triage_status TEXT NOT NULL DEFAULT 'none', triage_reason TEXT,
    triage_result TEXT, task_id TEXT, created_at TEXT NOT NULL,
    UNIQUE(project_id, number)
  );

  CREATE TABLE IF NOT EXISTS project_automation (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 0, since TEXT, repo TEXT, login TEXT,
    trusted_authors TEXT NOT NULL DEFAULT '',
    stage_todo TEXT, stage_progress TEXT, stage_review TEXT, stage_done TEXT,
    staging_deploy_command TEXT NOT NULL DEFAULT '', staging_url TEXT NOT NULL DEFAULT '',
    healthcheck_url TEXT NOT NULL DEFAULT '',
    release_min_prs INTEGER NOT NULL DEFAULT 3, release_max_age_h INTEGER NOT NULL DEFAULT 24,
    max_rounds INTEGER NOT NULL DEFAULT 3, max_open_prs INTEGER NOT NULL DEFAULT 3,
    max_issues_per_run INTEGER NOT NULL DEFAULT 5,
    untrusted_prs TEXT, last_sync_at INTEGER, last_error TEXT
  );

  CREATE TABLE IF NOT EXISTS agent_job_steps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT NOT NULL REFERENCES agent_jobs(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, tool_id TEXT, tool TEXT, title TEXT NOT NULL, detail TEXT, output TEXT,
    failed INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, finished_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_job_steps ON agent_job_steps(job_id);

  CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

function addColumns(table: string, cols: Record<string, string>) {
  const have = new Set((sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
  for (const [name, def] of Object.entries(cols)) {
    if (!have.has(name)) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
  }
}
addColumns("tasks", {
  auto_state: "TEXT", auto_kind: "TEXT", wait_reason: "TEXT", issue_number: "INTEGER", issue_url: "TEXT",
  pr_number: "INTEGER", pr_url: "TEXT", pr_sha: "TEXT", pr_checks: "TEXT", rounds: "INTEGER NOT NULL DEFAULT 0",
  owner_agent_id: "TEXT", merged_at: "INTEGER", release_task_id: "TEXT", auto_data: "TEXT",
});
addColumns("workspaces", { agent_id: "TEXT", agent_action: "TEXT", taken_over: "INTEGER NOT NULL DEFAULT 0", branch_sha: "TEXT" });
addColumns("agents", { label: "TEXT" });
addColumns("github_issues", { labels: "TEXT" });
addColumns("project_automation", { label: "TEXT NOT NULL DEFAULT 'kao'", label_issues: "INTEGER NOT NULL DEFAULT 1", label_prs: "INTEGER NOT NULL DEFAULT 1", auto_merge: "TEXT NOT NULL DEFAULT ''", merge_hold: "TEXT NOT NULL DEFAULT '.github/, .claude/, deployment/, migrations/, CLAUDE.md, Dockerfile*, .env*'" });

export const db = drizzle(sqlite, { schema });
export { sqlite, schema };
