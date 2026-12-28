import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.ts";
import { workspaces, tasks, projects } from "../db/schema.ts";
import * as gitSvc from "../git/gitService.ts";
import { agentRunner } from "../agent/agentRunner.ts";
import { killWorkspaceRun } from "../agent/headlessRunner.ts";
import { AGENT_TYPES, DEFAULT_AGENT_TYPE } from "../agent/agentTypes.ts";
import { deleteClaudeSession } from "../util/claudeSession.ts";

function projectForTask(taskId: string) {
  const task = db.select().from(tasks).where(eq(tasks.id, taskId)).get();
  if (!task) throw new Error("task not found");
  const project = db.select().from(projects).where(eq(projects.id, task.projectId)).get();
  if (!project) throw new Error("project not found");
  return { task, project };
}

export interface CreateWorkspaceOpts {
  name?: string;
  mode?: "new" | "existing";
  branch?: string; // required for mode 'existing'
  baseBranch?: string; // base for the new branch and for the diff (defaults to the project's default_branch)
  agentType?: string; // which agent CLI to run (see agentTypes.ts); defaults to the project's defaultAgentType
}

// Maximum automation: creating a workspace immediately creates the worktree.
// mode 'new' (default): new branch from base. mode 'existing': worktree on an existing branch (continue prior work).
export async function createWorkspace(taskId: string, opts: CreateWorkspaceOpts = {}) {
  const { task, project } = projectForTask(taskId);
  if (!(await gitSvc.isGitRepo(project.repoPath))) {
    throw new Error("project repo is unavailable");
  }
  const baseBranch = opts.baseBranch?.trim() || project.defaultBranch;
  let branch: string;
  let worktreePath: string;
  let wsName: string;

  if (opts.mode === "existing") {
    const b = opts.branch?.trim();
    if (!b) throw new Error("select an existing branch");
    if (!(await gitSvc.branchExists(project.repoPath, b))) throw new Error(`branch '${b}' does not exist`);
    branch = b;
    wsName = (opts.name && opts.name.trim()) || b;
    // If the branch already has a worktree (e.g. work started earlier) — adopt the existing
    // folder and continue in it. Otherwise git would refuse `worktree add` (branch already checked out).
    const existingWt = await gitSvc.worktreeForBranch(project.repoPath, branch);
    if (existingWt) {
      if (db.select().from(workspaces).where(eq(workspaces.worktreePath, existingWt)).get()) {
        throw new Error(`worktree '${existingWt}' is already used by another workspace`);
      }
      worktreePath = existingWt;
    } else {
      worktreePath = gitSvc.worktreePathFor(project.repoPath, branch);
      await gitSvc.worktreeAddExisting(project.repoPath, worktreePath, branch);
    }
  } else {
    wsName = (opts.name && opts.name.trim()) || task.title;
    branch = await gitSvc.uniqueBranchName(project.repoPath, wsName);
    worktreePath = gitSvc.worktreePathFor(project.repoPath, branch);
    await gitSvc.worktreeAddNew(project.repoPath, worktreePath, branch, baseBranch);
  }

  const agentType = opts.agentType && AGENT_TYPES[opts.agentType] ? opts.agentType : project.defaultAgentType || DEFAULT_AGENT_TYPE;
  const existing = db.select().from(workspaces).where(eq(workspaces.taskId, taskId)).all();
  const id = nanoid();
  db.insert(workspaces)
    .values({
      id,
      taskId,
      name: wsName,
      branch,
      worktreePath,
      baseBranch,
      agentType,
      runtimeStatus: "idle",
      status: "active",
      isPrimary: existing.length === 0,
    })
    .run();

  return db.select().from(workspaces).where(eq(workspaces.id, id)).get();
}

// Workspace akcji zespołu: nowa gałąź dokładnie na wskazanym refie.
export async function createAgentWorkspace(
  taskId: string,
  o: { agentId: string; action: string; name: string; branch: string; ref: string; baseBranch: string },
) {
  const { project } = projectForTask(taskId);
  const branch = (await gitSvc.branchExists(project.repoPath, o.branch)) ? `${o.branch}-${nanoid(5).replace(/[^a-zA-Z0-9]/g, "x")}` : o.branch;
  const worktreePath = gitSvc.worktreePathFor(project.repoPath, branch);
  await gitSvc.worktreeAddAt(project.repoPath, worktreePath, branch, o.ref);
  const id = nanoid();
  const first = !db.select().from(workspaces).where(eq(workspaces.taskId, taskId)).get();
  db.insert(workspaces)
    .values({ id, taskId, name: o.name, branch, worktreePath, baseBranch: o.baseBranch, isPrimary: first, agentType: "claude", agentId: o.agentId, agentAction: o.action })
    .run();
  return getWs(id);
}

export function getWs(id: string) {
  const ws = db.select().from(workspaces).where(eq(workspaces.id, id)).get();
  if (!ws) throw new Error("workspace not found");
  return ws;
}

function repoForWorkspace(ws: { taskId: string }) {
  const { project } = projectForTask(ws.taskId);
  return project;
}

// Archiving: remove the worktree from disk, keep history (logs + session). Branch untouched.
export async function archiveWorkspace(id: string) {
  const ws = getWs(id);
  const project = repoForWorkspace(ws);
  agentRunner.stop(id);
  killWorkspaceRun(id);
  if (ws.worktreePath) {
    await gitSvc.worktreeRemove(project.repoPath, ws.worktreePath).catch(() => {});
  }
  db.update(workspaces)
    .set({ status: "archived", worktreePath: null, runtimeStatus: "idle" })
    .where(eq(workspaces.id, id))
    .run();
  return getWs(id);
}

// Removes the local branch of a finished agent action (review, release, test). Skipped when it holds
// commits of its own that are not on the remote. Resuming the workspace recreates the branch from `branchSha`.
export async function releaseAgentBranch(id: string): Promise<void> {
  const ws = getWs(id);
  if (!ws.agentId || ws.agentAction === "develop" || ws.status !== "archived" || ws.branchSha || !ws.branch.startsWith("kao/")) return;
  const repo = repoForWorkspace(ws).repoPath;
  if (!(await gitSvc.branchExists(repo, ws.branch))) return;
  const sha = await gitSvc.revParse(repo, `refs/heads/${ws.branch}`);
  const untouched = sha.startsWith(ws.branch.match(/-([0-9a-f]{7})(-\d+)?$/)?.[1] ?? "none"); // the name carries the starting commit
  if (!untouched && Number((await gitSvc.git(repo, ["rev-list", "--count", sha, "--not", "--remotes"])).trim())) return;
  await gitSvc.deleteBranch(repo, ws.branch, true);
  db.update(workspaces).set({ branchSha: sha }).where(eq(workspaces.id, id)).run();
}

// Resuming (decision B): recreate the worktree at the SAME path/branch, status active.
export async function resumeWorkspace(id: string) {
  const ws = getWs(id);
  const project = repoForWorkspace(ws);
  const worktreePath = gitSvc.worktreePathFor(project.repoPath, ws.branch);
  if (ws.branchSha && !(await gitSvc.branchExists(project.repoPath, ws.branch))) await gitSvc.worktreeAddAt(project.repoPath, worktreePath, ws.branch, ws.branchSha);
  else await gitSvc.worktreeAddExisting(project.repoPath, worktreePath, ws.branch);
  db.update(workspaces)
    .set({ status: "active", worktreePath, runtimeStatus: "idle", branchSha: null })
    .where(eq(workspaces.id, id))
    .run();
  return getWs(id);
}

// Deletion: worktree from disk + history removal (logs + .jsonl session) + optionally the branch.
export async function deleteWorkspace(id: string, deleteBranch: boolean) {
  const ws = getWs(id);
  const project = repoForWorkspace(ws);
  agentRunner.stop(id);
  killWorkspaceRun(id);
  if (ws.worktreePath) {
    await gitSvc.worktreeRemove(project.repoPath, ws.worktreePath).catch(() => {});
  } else {
    await gitSvc.pruneWorktrees(project.repoPath).catch(() => {});
  }
  if (deleteBranch) {
    await gitSvc.deleteBranch(project.repoPath, ws.branch, true).catch(() => {});
  }
  if (ws.agentSessionId) deleteClaudeSession(ws.agentSessionId);
  // terminal_logs are removed cascadingly (FK ON DELETE CASCADE).
  db.delete(workspaces).where(eq(workspaces.id, id)).run();
}

export async function getWorkspaceDiff(id: string) {
  const ws = getWs(id);
  if (!ws.worktreePath) return [];
  return gitSvc.getDiff(ws.worktreePath, ws.baseBranch);
}
