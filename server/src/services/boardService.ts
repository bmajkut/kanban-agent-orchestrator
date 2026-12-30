import { and, asc, desc, eq, getTableColumns, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.ts";
import { projects, stages, tasks, workspaces, type Project, type Stage, type Task, type Workspace } from "../db/schema.ts";
import * as gitSvc from "../git/gitService.ts";
import { AGENT_TYPES, DEFAULT_AGENT_TYPE } from "../agent/agentTypes.ts";
import { agentRunner } from "../agent/agentRunner.ts";
import { endOfStage, touched } from "../team/store.ts";
import { insertProject } from "./projectService.ts";
import { withLiveGitState } from "./workspaceService.ts";

// Project, task and workspace-list rules shared by REST (/api) and MCP (/mcp).

export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;

// An error meant for the caller (REST: HTTP status, MCP: a failed tool result).
export class BoardError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
  }
}

/* ---------------- Projects ---------------- */

export interface ProjectInput {
  name?: string;
  repoPath?: string;
  defaultBranch?: string;
  defaultAgentType?: string;
  baseFromRemote?: boolean;
  branchPrefix?: string;
}

const validAgent = (id: string | undefined, fallback: string) => (id && AGENT_TYPES[id] ? id : fallback);

export function getProject(id: string): Project {
  const p = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!p) throw new BoardError("project does not exist", 404);
  return p;
}

export const listProjects = (): Project[] => db.select().from(projects).orderBy(asc(projects.createdAt)).all();

async function assertRepo(repoPath: string, defaultBranch: string | undefined): Promise<void> {
  if (!defaultBranch) throw new BoardError("defaultBranch is required for a project with a repository");
  if (!(await gitSvc.isGitRepo(repoPath))) throw new BoardError("Directory is not a git repository");
  if (!(await gitSvc.branchExists(repoPath, defaultBranch))) throw new BoardError(`Branch '${defaultBranch}' does not exist`);
}

// repoPath is optional — a project without a repository runs its agents in plain folders.
export async function createProject(input: ProjectInput): Promise<Project> {
  const name = input.name?.trim();
  if (!name) throw new BoardError("name is required");
  const repoPath = input.repoPath?.trim() || "";
  const defaultBranch = repoPath ? input.defaultBranch?.trim() : "";
  if (repoPath) {
    await assertRepo(repoPath, defaultBranch);
    await gitSvc.ensureWorktreesExcluded(repoPath).catch(() => {});
  }
  return insertProject({
    name,
    repoPath,
    defaultBranch: defaultBranch || "",
    defaultAgentType: validAgent(input.defaultAgentType, DEFAULT_AGENT_TYPE),
    baseFromRemote: input.baseFromRemote ?? true,
    branchPrefix: input.branchPrefix?.trim() ?? "",
  });
}

// A repository can be attached to a project that doesn't have one; an attached one can't be
// swapped (existing worktrees live inside it).
export async function updateProject(id: string, patch: ProjectInput): Promise<Project> {
  const proj = getProject(id);
  const set: Partial<typeof projects.$inferInsert> = {};
  if (patch.name?.trim()) set.name = patch.name.trim();
  if (patch.defaultAgentType) set.defaultAgentType = validAgent(patch.defaultAgentType, proj.defaultAgentType);
  if (typeof patch.baseFromRemote === "boolean") set.baseFromRemote = patch.baseFromRemote;
  if (typeof patch.branchPrefix === "string") set.branchPrefix = patch.branchPrefix.trim();
  const newRepo = patch.repoPath?.trim();
  const branch = patch.defaultBranch?.trim();
  if (!proj.repoPath && newRepo) {
    await assertRepo(newRepo, branch);
    await gitSvc.ensureWorktreesExcluded(newRepo).catch(() => {});
    set.repoPath = newRepo;
    set.defaultBranch = branch;
  } else if (proj.repoPath && branch && branch !== proj.defaultBranch) {
    if (!(await gitSvc.branchExists(proj.repoPath, branch))) throw new BoardError(`Branch '${branch}' does not exist`);
    set.defaultBranch = branch;
  }
  if (Object.keys(set).length) db.update(projects).set(set).where(eq(projects.id, id)).run();
  return getProject(id);
}

/* ---------------- Stages ---------------- */

export const listStages = (projectId: string): Stage[] =>
  db.select().from(stages).where(eq(stages.projectId, projectId)).orderBy(asc(stages.position)).all();

// A project's stage by ID or name (case-insensitive).
export function resolveStage(projectId: string, ref: string): Stage {
  const all = listStages(projectId);
  const byId = all.find((s) => s.id === ref);
  if (byId) return byId;
  const wanted = ref.trim().toLowerCase();
  const byName = all.filter((s) => s.name.trim().toLowerCase() === wanted);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) throw new BoardError(`Stage name '${ref}' is ambiguous — pass its ID`);
  throw new BoardError(`Stage '${ref}' does not exist in this project. Available: ${all.map((s) => s.name).join(", ")}`);
}

function assertStageInProject(projectId: string, stageId: string): void {
  if (!listStages(projectId).some((s) => s.id === stageId)) throw new BoardError("stage does not belong to the task's project");
}

/* ---------------- Tasks ---------------- */

export interface TaskInput {
  title?: string;
  description?: string;
  stageId?: string;
  position?: number;
  priority?: string;
}

const validPriority = (p: string | undefined, fallback: string) => (p && (PRIORITIES as readonly string[]).includes(p) ? p : fallback);

export function getTask(id: string): Task {
  const t = db.select().from(tasks).where(eq(tasks.id, id)).get();
  if (!t) throw new BoardError("task does not exist", 404);
  return t;
}

export const listTasks = (projectId: string, stageId?: string): Task[] =>
  db
    .select()
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), stageId ? eq(tasks.stageId, stageId) : undefined))
    .orderBy(asc(tasks.position))
    .all();

export function createTask(projectId: string, input: TaskInput): Task {
  const title = input.title?.trim();
  if (!title) throw new BoardError("title is required");
  getProject(projectId);
  const stageId = input.stageId || listStages(projectId)[0]?.id;
  if (!stageId) throw new BoardError("project has no stages");
  assertStageInProject(projectId, stageId);
  const id = nanoid();
  db.insert(tasks)
    .values({
      id,
      projectId,
      stageId,
      title,
      description: input.description?.trim() || "",
      priority: validPriority(input.priority, "medium"),
      position: endOfStage(stageId),
    })
    .run();
  return getTask(id);
}

export function updateTask(id: string, patch: TaskInput): Task {
  const t = getTask(id);
  if (patch.stageId) assertStageInProject(t.projectId, patch.stageId);
  const next = {
    title: patch.title?.trim() || t.title,
    description: patch.description ?? t.description,
    stageId: patch.stageId || t.stageId,
    priority: validPriority(patch.priority, t.priority),
    // changing the column without a position (status select) → bottom of the new column
    position: patch.position ?? (patch.stageId && patch.stageId !== t.stageId ? endOfStage(patch.stageId) : t.position),
  };
  db.update(tasks)
    .set({ ...next, ...touched(t, next) })
    .where(eq(tasks.id, id))
    .run();
  return getTask(id);
}

/* ---------------- Workspaces (read) ---------------- */

export const withRuntime = <T extends Workspace>(w: T) => ({
  ...withLiveGitState(w),
  live: agentRunner.isAlive(w.id),
  tokens: agentRunner.tokens(w.id),
  ptySize: agentRunner.getSize(w.id),
});

// Workspace's last activity = most recent terminal log entry (index lookup per workspace).
const lastActivity = sql<number | null>`(SELECT max(ts) FROM terminal_logs WHERE workspace_id = ${workspaces.id})`;

export const workspaceColumns = {
  ...getTableColumns(workspaces),
  taskTitle: tasks.title,
  projectId: projects.id,
  projectName: projects.name,
  lastActivity,
};

// All active workspaces across projects, most recently active first.
export const listActiveWorkspaces = () =>
  db
    .select(workspaceColumns)
    .from(workspaces)
    .innerJoin(tasks, eq(workspaces.taskId, tasks.id))
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(eq(workspaces.status, "active"))
    .orderBy(desc(sql`coalesce(${lastActivity}, ${workspaces.createdAt})`))
    .all()
    .map(withRuntime);
