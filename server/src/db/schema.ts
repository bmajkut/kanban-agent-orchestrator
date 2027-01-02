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
  updatedAt: integer("updated_at").notNull().default(now),
  // --- cykl zespołu agentów (null = task ręczny, poza automatyzacją) ---
  autoState: text("auto_state"),
  autoKind: text("auto_kind"), // issue | pr | release | custom
  waitReason: text("wait_reason"),
  issueNumber: integer("issue_number"),
  issueUrl: text("issue_url"),
  prNumber: integer("pr_number"),
  prUrl: text("pr_url"),
  prSha: text("pr_sha"),
  prChecks: text("pr_checks"),
  rounds: integer("rounds").notNull().default(0),
  ownerAgentId: text("owner_agent_id"),
  mergedAt: integer("merged_at"),
  releaseTaskId: text("release_task_id"),
  autoData: text("auto_data", { mode: "json" }).$type<Record<string, any>>(),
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
  agentId: text("agent_id"),
  agentAction: text("agent_action"),
  takenOver: integer("taken_over", { mode: "boolean" }).notNull().default(false),
  branchSha: text("branch_sha"), // the local branch was removed after the action; recreate it from here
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

export const agents = sqliteTable("agents", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  kind: text("kind").notNull(), // core | custom
  role: text("role").notNull(), // triage | developer | reviewer | release | tester | custom
  name: text("name").notNull(),
  instruction: text("instruction").notNull(),
  model: text("model"),
  timeoutMin: integer("timeout_min").notNull().default(60),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  trigger: text("trigger"), // pr_version | merged | staging | schedule | manual (tylko custom)
  schedule: text("schedule"),
  output: text("output"), // report | pr_comment | issues | pull_request (tylko custom)
  permissions: text("permissions").notNull(), // read | full
  blocking: integer("blocking", { mode: "boolean" }).notNull().default(false),
  label: text("label"), // null = the team's label
  scheduleCursor: integer("schedule_cursor"), // ms — ostatni obsłużony termin
  createdAt: integer("created_at").notNull(),
  deletedAt: integer("deleted_at"),
});

// status: queued | running | publishing | succeeded | failed | cancelled
export const agentJobs = sqliteTable("agent_jobs", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  agentId: text("agent_id").notNull(),
  issueId: text("issue_id"),
  taskId: text("task_id"),
  workspaceId: text("workspace_id"),
  kind: text("kind").notNull(), // triage | develop | rework | review | release | test | custom
  dedupeKey: text("dedupe_key").notNull().unique(),
  status: text("status").notNull(),
  attempts: integer("attempts").notNull().default(0),
  publishAttempts: integer("publish_attempts").notNull().default(0),
  notBefore: integer("not_before").notNull().default(0),
  payload: text("payload", { mode: "json" }).$type<Record<string, any>>().notNull(),
  result: text("result", { mode: "json" }).$type<any>(),
  error: text("error"),
  sessionId: text("session_id"),
  pid: integer("pid"),
  createdAt: integer("created_at").notNull(),
  startedAt: integer("started_at"),
  finishedAt: integer("finished_at"),
});

export const agentJobLogs = sqliteTable("agent_job_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jobId: text("job_id").notNull(),
  chunk: text("chunk").notNull(),
});

// kind: text (the agent's words) | tool | attempt | error
export const agentJobSteps = sqliteTable("agent_job_steps", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jobId: text("job_id").notNull(),
  kind: text("kind").notNull(),
  toolId: text("tool_id"),
  tool: text("tool"),
  title: text("title").notNull(),
  detail: text("detail"),
  output: text("output"),
  failed: integer("failed", { mode: "boolean" }).notNull().default(false),
  at: integer("at").notNull(),
  finishedAt: integer("finished_at"),
});

export interface IssueComment {
  id: string;
  author: string;
  body: string;
  createdAt: string;
}

// triage_status: none | queued | accepted | declined | closed | error
export const githubIssues = sqliteTable("github_issues", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  number: integer("number").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  author: text("author").notNull(),
  url: text("url").notNull(),
  state: text("state").notNull(), // open | closed
  trusted: integer("trusted", { mode: "boolean" }).notNull(),
  comments: text("comments", { mode: "json" }).$type<IssueComment[]>().notNull(),
  labels: text("labels", { mode: "json" }).$type<string[]>(),
  lastUserCommentId: text("last_user_comment_id"),
  triageStatus: text("triage_status").notNull().default("none"),
  triageReason: text("triage_reason"),
  triageResult: text("triage_result", { mode: "json" }).$type<any>(),
  taskId: text("task_id"),
  createdAt: text("created_at").notNull(),
});

export const projectAutomation = sqliteTable("project_automation", {
  projectId: text("project_id").primaryKey(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  since: text("since"), // punkt startowy (ISO) — pierwsze włączenie
  repo: text("repo"),
  login: text("login"),
  trustedAuthors: text("trusted_authors").notNull().default(""),
  label: text("label").notNull().default("kao"),
  labelIssues: integer("label_issues", { mode: "boolean" }).notNull().default(true), // only issues with the label
  labelPrs: integer("label_prs", { mode: "boolean" }).notNull().default(true),
  stageTodo: text("stage_todo"),
  stageProgress: text("stage_progress"),
  stageReview: text("stage_review"),
  stageDone: text("stage_done"),
  stagingDeployCommand: text("staging_deploy_command").notNull().default(""),
  stagingUrl: text("staging_url").notNull().default(""),
  healthcheckUrl: text("healthcheck_url").notNull().default(""),
  releaseMinPrs: integer("release_min_prs").notNull().default(3),
  releaseMaxAgeH: integer("release_max_age_h").notNull().default(24),
  maxRounds: integer("max_rounds").notNull().default(3),
  maxOpenPrs: integer("max_open_prs") /* agents working at once in the project (older name of the column) */.notNull().default(3),
  maxIssuesPerRun: integer("max_issues_per_run").notNull().default(5),
  autoMerge: text("auto_merge").notNull().default(""), // "" = only the user merges, otherwise the merge method
  mergeHold: text("merge_hold").notNull().default(".github/, .claude/, deployment/, migrations/, CLAUDE.md, Dockerfile*, .env*"),
  untrustedPrs: text("untrusted_prs", { mode: "json" }).$type<{ number: number; title: string; author: string; url: string; reason?: "author" | "label" | "skipped" }[]>(),
  lastSyncAt: integer("last_sync_at"),
  lastError: text("last_error"),
});

export const appState = sqliteTable("app_state", { key: text("key").primaryKey(), value: text("value").notNull() });

export type Agent = typeof agents.$inferSelect;
export type AgentJob = typeof agentJobs.$inferSelect;
export type GithubIssue = typeof githubIssues.$inferSelect;
export type Automation = typeof projectAutomation.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Stage = typeof stages.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type Workspace = typeof workspaces.$inferSelect;
export type TerminalLog = typeof terminalLogs.$inferSelect;
