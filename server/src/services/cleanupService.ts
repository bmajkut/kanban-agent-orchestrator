import { asc, eq } from "drizzle-orm";
import { join } from "node:path";
import { db } from "../db/index.ts";
import { projects, stages, tasks, workspaces } from "../db/schema.ts";
import * as gitSvc from "../git/gitService.ts";
import { WORKTREES_SUBDIR } from "../config.ts";
import { agentRunner } from "../agent/agentRunner.ts";
import { emitBoardEvent } from "../events.ts";
import { archiveWorkspace, isInside, samePath } from "./workspaceService.ts";

export interface CleanupScan {
  // Active workspaces of tasks in the last stage ("Done").
  doneWorkspaces: { id: string; name: string; taskTitle: string; live: boolean }[];
  // Folders under .worktrees no workspace refers to (left by deleted workspaces or crashes).
  orphanWorktrees: { path: string; branch: string | null; dirty: boolean }[];
  // Local branches this app created for the project's tasks that nothing uses anymore.
  leftoverBranches: { name: string; uniqueCommits: number }[];
  baseRef: string | null;
}

// The slug the previous versions produced (combining marks became dashes: "zespołu" ->
// "zespo-u"), so branches they created are recognized too.
function legacySlugify(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "workspace"
  );
}

function loadProject(projectId: string) {
  const project = db.select().from(projects).where(eq(projects.id, projectId)).get();
  if (!project) throw new Error("project not found");
  const projStages = db.select().from(stages).where(eq(stages.projectId, projectId)).orderBy(asc(stages.position)).all();
  const projTasks = db.select().from(tasks).where(eq(tasks.projectId, projectId)).all();
  const taskIds = new Set(projTasks.map((t) => t.id));
  const wsRows = db.select().from(workspaces).all().filter((w) => taskIds.has(w.taskId));
  return { project, projStages, projTasks, wsRows };
}

export async function scanProject(projectId: string): Promise<CleanupScan> {
  const { project, projStages, projTasks, wsRows } = loadProject(projectId);
  const lastStage = projStages[projStages.length - 1];
  const titleOf = new Map(projTasks.map((t) => [t.id, t.title]));
  const doneTaskIds = new Set(projTasks.filter((t) => lastStage && t.stageId === lastStage.id).map((t) => t.id));
  const doneWorkspaces = wsRows
    .filter((w) => w.status === "active" && doneTaskIds.has(w.taskId))
    .map((w) => ({ id: w.id, name: w.name, taskTitle: titleOf.get(w.taskId) ?? "", live: agentRunner.isAlive(w.id) }));

  const repo = project.repoPath;
  if (!repo || !(await gitSvc.isGitRepo(repo))) return { doneWorkspaces, orphanWorktrees: [], leftoverBranches: [], baseRef: null };

  await gitSvc.pruneWorktrees(repo).catch(() => {});
  const worktrees = await gitSvc.listWorktrees(repo);
  const wtRoot = join(repo, WORKTREES_SUBDIR);
  const orphanWorktrees: CleanupScan["orphanWorktrees"] = [];
  for (const wt of worktrees) {
    if (!isInside(wt.path, wtRoot)) continue;
    if (wsRows.some((w) => w.worktreePath && w.status === "active" && samePath(w.worktreePath, wt.path))) continue;
    orphanWorktrees.push({ path: wt.path, branch: wt.branch || null, dirty: await gitSvc.isDirty(wt.path).catch(() => true) });
  }

  // Branches named like the ones created for this project's tasks/workspaces (optional branch
  // prefix and -N suffix), not checked out anywhere and not used by any workspace.
  const prefix = project.branchPrefix.trim();
  const slugs = new Set<string>();
  for (const s of [...projTasks.map((t) => t.title), ...wsRows.map((w) => w.name)]) {
    slugs.add(gitSvc.slugify(s));
    slugs.add(legacySlugify(s));
  }
  const checkedOut = new Set(worktrees.map((w) => w.branch).filter(Boolean));
  const referenced = new Set(wsRows.filter((w) => w.kind === "worktree").map((w) => w.branch));
  const baseRef = (await gitSvc.refExists(repo, `origin/${project.defaultBranch}`)) ? `origin/${project.defaultBranch}` : project.defaultBranch;
  const leftoverBranches: CleanupScan["leftoverBranches"] = [];
  for (const b of await gitSvc.listBranches(repo)) {
    if (b === project.defaultBranch || checkedOut.has(b) || referenced.has(b)) continue;
    const bare = prefix && b.startsWith(prefix) ? b.slice(prefix.length) : b;
    const m = bare.match(/^(.*?)(?:-(\d{1,2}))?$/);
    if (!slugs.has(bare) && !(m && slugs.has(m[1]))) continue;
    leftoverBranches.push({ name: b, uniqueCommits: await gitSvc.countCommits(repo, `${baseRef}..${b}`) });
  }
  return { doneWorkspaces, orphanWorktrees, leftoverBranches, baseRef };
}

export interface CleanupRequest {
  archive?: string[];
  removeWorktrees?: string[];
  deleteBranches?: string[];
}

// Applies a cleanup — only to items a fresh scan still offers, never to arbitrary paths/branches.
export async function applyCleanup(projectId: string, req: CleanupRequest) {
  const scan = await scanProject(projectId);
  const { project } = loadProject(projectId);
  const results: { kind: string; item: string; ok: boolean; error?: string }[] = [];
  const run = async (kind: string, item: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      results.push({ kind, item, ok: true });
    } catch (e: any) {
      results.push({ kind, item, ok: false, error: e?.message || String(e) });
    }
  };

  for (const id of req.archive ?? []) {
    if (!scan.doneWorkspaces.some((w) => w.id === id)) continue;
    await run("archive", id, () => archiveWorkspace(id));
  }
  for (const path of req.removeWorktrees ?? []) {
    const wt = scan.orphanWorktrees.find((w) => samePath(w.path, path));
    if (!wt) continue;
    await run("worktree", path, () => gitSvc.worktreeRemove(project.repoPath, wt.path));
  }
  for (const name of req.deleteBranches ?? []) {
    if (!scan.leftoverBranches.some((b) => b.name === name)) continue;
    await run("branch", name, () => gitSvc.deleteBranch(project.repoPath, name, true));
  }
  emitBoardEvent({ type: "changed" });
  return results;
}
