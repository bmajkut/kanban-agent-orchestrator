import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, relative, resolve, isAbsolute } from "node:path";
import { db, sqlite } from "../db/index.ts";
import { workspaces, tasks, projects, type Project, type Workspace } from "../db/schema.ts";
import * as gitSvc from "../git/gitService.ts";
import { GitError, explainGitError } from "../git/gitService.ts";
import { agentRunner } from "../agent/agentRunner.ts";
import { killWorkspaceRun } from "../agent/headlessRunner.ts";
import { AGENT_TYPES, DEFAULT_AGENT_TYPE } from "../agent/agentTypes.ts";
import { deleteAgentConversation } from "../util/claudeSession.ts";
import { SCRATCH_DIR } from "../config.ts";
import { emitBoardEvent } from "../events.ts";

export type WorkspaceKind = "worktree" | "detached" | "scratch";
export type WorkspaceMode = "new" | "existing" | "detached" | "scratch";

function projectForTask(taskId: string) {
  const task = db.select().from(tasks).where(eq(tasks.id, taskId)).get();
  if (!task) throw new Error("task not found");
  const project = db.select().from(projects).where(eq(projects.id, task.projectId)).get();
  if (!project) throw new Error("project not found");
  return { task, project };
}

export function samePath(a: string, b: string): boolean {
  const norm = (p: string) => {
    const r = resolve(p);
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

export function isInside(child: string, parent: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return !!rel && !rel.startsWith("..") && !isAbsolute(rel);
}

// A folder no workspace uses yet — on disk or recorded for an archived one (whose folder is
// gone but which will be recreated at that same path on resume).
function freePath(path: string): string {
  const taken = (p: string) =>
    existsSync(p) || db.select({ p: workspaces.worktreePath }).from(workspaces).all().some((w) => !!w.p && samePath(w.p, p));
  if (!taken(path)) return path;
  for (let i = 2; i < 1000; i++) if (!taken(`${path}-${i}`)) return `${path}-${i}`;
  return `${path}-${Date.now()}`;
}

function cleanPrefix(prefix: string): string {
  return prefix.trim().replace(/\s+/g, "-").replace(/[^A-Za-z0-9._\/-]/g, "").replace(/^\/+/, "");
}

// The base for new work: origin/<default branch> when the project prefers it (fetched first,
// best effort — offline still works), otherwise the local default branch.
async function defaultBase(project: Project): Promise<string> {
  const local = project.defaultBranch;
  if (!project.baseFromRemote || !(await gitSvc.hasRemote(project.repoPath))) return local;
  await gitSvc.fetchRemote(project.repoPath, local).catch(() => {});
  return (await gitSvc.refExists(project.repoPath, `origin/${local}`)) ? `origin/${local}` : local;
}

// Leaves nothing behind after a failed `git worktree add`.
async function cleanupFailedWorktree(repoPath: string, worktreePath: string) {
  await gitSvc.pruneWorktrees(repoPath).catch(() => {});
  const registered = (await gitSvc.listWorktrees(repoPath).catch(() => [])).some((w) => samePath(w.path, worktreePath));
  if (registered) await gitSvc.worktreeRemove(repoPath, worktreePath).catch(() => {});
  else if (existsSync(worktreePath)) rmSync(worktreePath, { recursive: true, force: true });
}

export interface CreateWorkspaceOpts {
  name?: string;
  // new (default): a new branch from the base · existing: a local or remote branch (continue
  // prior work / someone's PR) · detached: a worktree without its own branch (reviews) ·
  // scratch: a plain folder, no git (always used for projects without a repository)
  mode?: WorkspaceMode;
  branch?: string; // mode existing: the branch (local, or remote like origin/x); mode detached: the ref to check out
  baseBranch?: string; // base for the new branch and for the diff (defaults to origin/<default> or <default>)
  agentType?: string; // which agent CLI to run (see agentTypes.ts); defaults to the project's defaultAgentType
  start?: boolean; // start the agent right away (default true)
}

// Maximum automation: creating a workspace immediately creates its folder and starts the agent.
export async function createWorkspace(taskId: string, opts: CreateWorkspaceOpts = {}) {
  const { task, project } = projectForTask(taskId);
  const mode: WorkspaceMode = project.repoPath ? opts.mode || "new" : "scratch";
  const wsName = opts.name?.trim() || (mode === "existing" && opts.branch?.trim() ? opts.branch.trim() : task.title);

  let kind: WorkspaceKind;
  let branch = "";
  let baseBranch = "";
  let worktreePath: string;

  if (mode === "scratch") {
    kind = "scratch";
    worktreePath = freePath(join(SCRATCH_DIR, gitSvc.slugify(project.name), gitSvc.slugify(wsName)));
    mkdirSync(worktreePath, { recursive: true });
  } else {
    if (!(await gitSvc.isGitRepo(project.repoPath))) {
      throw new GitError("The project's repository is unavailable.", "REPO_UNAVAILABLE", `Expected a git repository at ${project.repoPath}.`);
    }
    await gitSvc.ensureWorktreesExcluded(project.repoPath).catch(() => {});
    baseBranch = opts.baseBranch?.trim() || (await defaultBase(project));
    if (mode === "existing") {
      kind = "worktree";
      ({ branch, worktreePath } = await addExistingBranch(project.repoPath, opts.branch?.trim()));
    } else if (mode === "detached") {
      kind = "detached";
      branch = opts.branch?.trim() || baseBranch;
      worktreePath = freePath(gitSvc.worktreePathFor(project.repoPath, gitSvc.slugify(wsName)));
      try {
        await gitSvc.worktreeAddDetached(project.repoPath, worktreePath, branch);
      } catch (e) {
        await cleanupFailedWorktree(project.repoPath, worktreePath);
        throw explainGitError(e, "Couldn't create the worktree");
      }
    } else {
      kind = "worktree";
      branch = await gitSvc.uniqueBranchName(project.repoPath, cleanPrefix(project.branchPrefix || "") + gitSvc.slugify(wsName));
      worktreePath = freePath(gitSvc.worktreePathFor(project.repoPath, branch));
      try {
        await gitSvc.worktreeAddNew(project.repoPath, worktreePath, branch, baseBranch);
      } catch (e) {
        // `worktree add -b` creates the branch before checking out files — don't leave it behind.
        await gitSvc.deleteBranch(project.repoPath, branch, true).catch(() => {});
        await cleanupFailedWorktree(project.repoPath, worktreePath);
        throw explainGitError(e, "Couldn't create the worktree");
      }
    }
  }

  const agentType = opts.agentType && AGENT_TYPES[opts.agentType] ? opts.agentType : project.defaultAgentType || DEFAULT_AGENT_TYPE;
  const existing = db.select().from(workspaces).where(eq(workspaces.taskId, taskId)).all();
  const id = nanoid();
  db.insert(workspaces)
    .values({
      id,
      taskId,
      name: wsName,
      kind,
      branch,
      worktreePath,
      baseBranch,
      agentType,
      runtimeStatus: "idle",
      status: "active",
      isPrimary: existing.length === 0,
    })
    .run();
  emitBoardEvent({ type: "changed" });

  // In the background — a failure is reported on the workspace's terminal (and its state).
  if (opts.start !== false) agentRunner.start(id).catch(() => {});
  return getWs(id);
}

async function addExistingBranch(repoPath: string, ref?: string): Promise<{ branch: string; worktreePath: string }> {
  if (!ref) throw new GitError("Select an existing branch.", "BAD_REF");
  let branch = ref;
  let remoteRef: string | null = null;
  if (!(await gitSvc.branchExists(repoPath, ref))) {
    // A remote-tracking branch (e.g. a colleague's PR branch): work on a local branch tracking it.
    if (!(await gitSvc.refExists(repoPath, ref))) throw new GitError(`Branch '${ref}' doesn't exist.`, "BAD_REF", "Fetch from origin and try again.");
    branch = ref.replace(/^[^/]+\//, "");
    remoteRef = (await gitSvc.branchExists(repoPath, branch)) ? null : ref;
  }
  // If the branch already has a worktree (e.g. work started earlier) — adopt the existing
  // folder and continue in it. Otherwise git would refuse `worktree add` (branch already checked out).
  const existingWt = await gitSvc.worktreeForBranch(repoPath, branch);
  if (existingWt && samePath(existingWt, repoPath)) {
    throw new GitError(
      `Branch '${branch}' is checked out in the main repository folder.`,
      "BRANCH_IN_USE",
      "Switch the main checkout to another branch, or pick a different branch.",
    );
  }
  if (existingWt) {
    const user = db
      .select()
      .from(workspaces)
      .all()
      .find((w) => w.status === "active" && !!w.worktreePath && samePath(w.worktreePath, existingWt));
    if (user) throw new GitError(`Branch '${branch}' is already used by workspace "${user.name}".`, "BRANCH_IN_USE");
    return { branch, worktreePath: existingWt };
  }
  const worktreePath = freePath(gitSvc.worktreePathFor(repoPath, branch));
  try {
    if (remoteRef) await gitSvc.worktreeAddTracking(repoPath, worktreePath, branch, remoteRef);
    else await gitSvc.worktreeAddExisting(repoPath, worktreePath, branch);
  } catch (e) {
    if (remoteRef) await gitSvc.deleteBranch(repoPath, branch, true).catch(() => {});
    await cleanupFailedWorktree(repoPath, worktreePath);
    throw explainGitError(e, "Couldn't create the worktree");
  }
  return { branch, worktreePath };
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
  emitBoardEvent({ type: "changed" });
  return getWs(id);
}

export function getWs(id: string): Workspace {
  const ws = db.select().from(workspaces).where(eq(workspaces.id, id)).get();
  if (!ws) throw new Error("workspace not found");
  return ws;
}

function repoForWorkspace(ws: { taskId: string }) {
  const { project } = projectForTask(ws.taskId);
  if (!project.repoPath) throw new Error("the project has no repository");
  return project;
}

// What the workspace's folder has checked out right now — agents switch branches on their
// own (e.g. to match a naming convention). Keeps the stored branch in sync with that.
export function withLiveGitState<T extends Workspace>(ws: T): T & { detached: boolean } {
  const detached = ws.kind === "detached";
  if (ws.status !== "active" || !ws.worktreePath || ws.kind === "scratch") return { ...ws, detached };
  const head = gitSvc.readWorktreeHead(ws.worktreePath);
  if (!head) return { ...ws, detached };
  if (ws.kind === "worktree" && head.branch && head.branch !== ws.branch) {
    db.update(workspaces).set({ branch: head.branch }).where(eq(workspaces.id, ws.id)).run();
    return { ...ws, branch: head.branch, detached: false };
  }
  // A detached workspace's stored `branch` is the ref it's recreated from — only shown, not synced.
  return { ...ws, branch: head.branch ?? ws.branch, detached: head.detached };
}

// Archiving: remove the worktree from disk, keep history (logs + conversation) and the branch.
// The folder path is kept too — resuming recreates it at the same place, which is where the
// agent CLIs look up the conversation.
export async function archiveWorkspace(id: string, opts: { force?: boolean } = {}) {
  const ws = getWs(id);
  if (ws.status === "archived") return ws;
  if (ws.kind === "scratch") {
    agentRunner.stop(id, "archived");
    killWorkspaceRun(id);
    db.update(workspaces).set({ status: "archived", runtimeStatus: "idle" }).where(eq(workspaces.id, id)).run();
    emitBoardEvent({ type: "changed" });
    return getWs(id);
  }
  const project = repoForWorkspace(ws);
  let branch = ws.branch;
  if (ws.worktreePath && existsSync(ws.worktreePath)) {
    if (!opts.force) {
      const dirty = await gitSvc.uncommittedCount(ws.worktreePath);
      if (dirty > 0) {
        throw new GitError(
          `"${ws.name}" has ${dirty} uncommitted change${dirty === 1 ? "" : "s"} that archiving would delete.`,
          "DIRTY",
          "Commit them first, or archive anyway.",
        );
      }
    }
    agentRunner.stop(id, "archived");
    killWorkspaceRun(id);
    if (ws.kind === "detached") branch = (await gitSvc.headCommit(ws.worktreePath).catch(() => "")) || ws.branch;
    else branch = gitSvc.readWorktreeHead(ws.worktreePath)?.branch || ws.branch;
    await gitSvc.worktreeRemove(project.repoPath, ws.worktreePath).catch(() => {});
  } else {
    agentRunner.stop(id, "archived");
    killWorkspaceRun(id);
  }
  db.update(workspaces).set({ status: "archived", runtimeStatus: "idle", branch }).where(eq(workspaces.id, id)).run();
  emitBoardEvent({ type: "changed" });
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
  if (ws.status === "active") return ws;
  let worktreePath = ws.worktreePath;
  if (ws.kind === "scratch") {
    if (!worktreePath) throw new Error("workspace has no folder recorded");
    mkdirSync(worktreePath, { recursive: true });
  } else {
    const project = repoForWorkspace(ws);
    // Workspaces archived by older versions have no path recorded — it was always this one.
    worktreePath ||= gitSvc.worktreePathFor(project.repoPath, ws.branch);
    const existedBefore = existsSync(worktreePath);
    try {
      if (ws.kind === "detached") {
        await gitSvc.worktreeAddDetached(project.repoPath, worktreePath, ws.branch);
      } else {
        const existingWt = await gitSvc.worktreeForBranch(project.repoPath, ws.branch);
        if (existingWt && !samePath(existingWt, worktreePath)) {
          throw new GitError(
            `Branch '${ws.branch}' is checked out somewhere else (${existingWt}).`,
            "BRANCH_IN_USE",
            "Check out another branch there, then resume again.",
          );
        }
        // A finished team action's branch may have been released — recreate it where it was.
        if (!existingWt && ws.branchSha && !(await gitSvc.branchExists(project.repoPath, ws.branch))) {
          await gitSvc.worktreeAddAt(project.repoPath, worktreePath, ws.branch, ws.branchSha);
        } else if (!existingWt) {
          await gitSvc.worktreeAddExisting(project.repoPath, worktreePath, ws.branch);
        }
      }
    } catch (e) {
      if (!(e instanceof GitError) && !existedBefore) await cleanupFailedWorktree(project.repoPath, worktreePath);
      throw explainGitError(e, "Couldn't recreate the worktree");
    }
  }
  db.update(workspaces).set({ status: "active", worktreePath, runtimeStatus: "idle", branchSha: null }).where(eq(workspaces.id, id)).run();
  emitBoardEvent({ type: "changed" });
  return getWs(id);
}

// Deletion: folder from disk + history removal (logs + agent conversation) + optionally the branch.
export async function deleteWorkspace(id: string, deleteBranch: boolean) {
  const ws = getWs(id);
  agentRunner.stop(id, "deleted");
  killWorkspaceRun(id);
  if (ws.kind === "scratch") {
    // Only folders this app created — never anything outside its scratch directory.
    if (ws.worktreePath && isInside(ws.worktreePath, SCRATCH_DIR)) rmSync(ws.worktreePath, { recursive: true, force: true });
  } else {
    const { project } = projectForTask(ws.taskId);
    if (project.repoPath) {
      if (ws.worktreePath && ws.status === "active") await gitSvc.worktreeRemove(project.repoPath, ws.worktreePath).catch(() => {});
      else await gitSvc.pruneWorktrees(project.repoPath).catch(() => {});
      if (deleteBranch && ws.kind === "worktree" && ws.branch) {
        await gitSvc.deleteBranch(project.repoPath, ws.branch, true).catch(() => {});
      }
    }
  }
  deleteAgentConversation(ws.agentType, ws.agentSessionId);
  // terminal_logs are removed cascadingly (FK ON DELETE CASCADE).
  db.delete(workspaces).where(eq(workspaces.id, id)).run();
  emitBoardEvent({ type: "changed" });
}

export async function getWorkspaceDiff(id: string) {
  const ws = getWs(id);
  if (ws.kind === "scratch" || ws.status !== "active" || !ws.worktreePath) return [];
  return gitSvc.getDiff(ws.worktreePath, ws.baseBranch || repoForWorkspace(ws).defaultBranch);
}

export interface WorkspaceInfo {
  kind: string;
  path: string | null;
  branch: string | null;
  detached: boolean;
  baseRef: string | null;
  ahead: number;
  behind: number;
  files: number;
  additions: number;
  deletions: number;
  uncommitted: number;
  lastActivity: number | null;
}

export async function getWorkspaceInfo(id: string): Promise<WorkspaceInfo> {
  const ws = withLiveGitState(getWs(id));
  const last = sqlite.prepare("SELECT max(ts) AS ts FROM terminal_logs WHERE workspace_id = ?").get(id) as { ts: number | null };
  const info: WorkspaceInfo = {
    kind: ws.kind,
    path: ws.worktreePath,
    branch: ws.branch || null,
    detached: ws.detached,
    baseRef: ws.baseBranch || null,
    ahead: 0,
    behind: 0,
    files: 0,
    additions: 0,
    deletions: 0,
    uncommitted: 0,
    lastActivity: last?.ts ?? null,
  };
  if (ws.kind === "scratch" || ws.status !== "active" || !ws.worktreePath || !existsSync(ws.worktreePath)) return info;
  return { ...info, ...(await gitSvc.workspaceGitInfo(ws.worktreePath, ws.baseBranch || repoForWorkspace(ws).defaultBranch)) };
}
