import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

const now = sql`(unixepoch())`;

// repo_path / default_branch are "" for a project without a git repository.
export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  repoPath: text("repo_path").notNull(),
  defaultBranch: text("default_branch").notNull(),
  defaultAgentType: text("default_agent_type").notNull().default("claude"),
  baseFromRemote: integer("base_from_remote", { mode: "boolean" }).notNull().default(true),
  branchPrefix: text("branch_prefix").notNull().default(""),
  createdAt: integer("created_at").notNull().default(now),
});

export const stages = sqliteTable("stages", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  name: text("name").notNull(),
  position: integer("position").notNull(),
});

// priority: low | medium | high | urgent
export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  stageId: text("stage_id").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  priority: text("priority").notNull().default("medium"),
  position: integer("position").notNull().default(0),
  createdAt: integer("created_at").notNull().default(now),
});

// kind: worktree (own branch) | detached (worktree without a branch) | scratch (plain folder, no git)
// runtime_status: idle | running | waiting-for-input | exited
// status: active | archived
// branch: for a detached workspace, the ref/commit its worktree is (re)created from
export const workspaces = sqliteTable("workspaces", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull(),
  name: text("name").notNull(),
  kind: text("kind").notNull().default("worktree"),
  branch: text("branch").notNull(),
  worktreePath: text("worktree_path"),
  baseBranch: text("base_branch").notNull(),
  agentType: text("agent_type").notNull().default("claude"),
  agentSessionId: text("agent_session_id"),
  runtimeStatus: text("runtime_status").notNull().default("idle"),
  runtimeStatusAt: integer("runtime_status_at"),
  status: text("status").notNull().default("active"),
  isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull().default(now),
});

export const terminalLogs = sqliteTable("terminal_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  workspaceId: text("workspace_id").notNull(),
  chunk: text("chunk").notNull(),
  ts: integer("ts").notNull().default(now),
});

export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export type Project = typeof projects.$inferSelect;
export type Stage = typeof stages.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type Workspace = typeof workspaces.$inferSelect;
export type TerminalLog = typeof terminalLogs.$inferSelect;
