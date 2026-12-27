import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.ts";
import { workspaces, tasks, projects } from "../db/schema.ts";
import * as gitSvc from "../git/gitService.ts";
import { agentRunner } from "../agent/agentRunner.ts";
import { killWorkspaceRun } from "../agent/headlessRunner.ts";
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
  branch?: string; // wymagane dla mode 'existing'
  baseBranch?: string; // baza dla nowej gałęzi i dla diffa (domyślnie default_branch projektu)
}

// Maks. automatyzacja: utworzenie workspace'a od razu tworzy worktree.
// mode 'new' (domyślnie): nowa gałąź od base. mode 'existing': worktree na istniejącej gałęzi (kontynuacja pracy).
export async function createWorkspace(taskId: string, opts: CreateWorkspaceOpts = {}) {
  const { task, project } = projectForTask(taskId);
  if (!(await gitSvc.isGitRepo(project.repoPath))) {
    throw new Error("repo projektu jest niedostępne");
  }
  const baseBranch = opts.baseBranch?.trim() || project.defaultBranch;
  let branch: string;
  let worktreePath: string;
  let wsName: string;

  if (opts.mode === "existing") {
    const b = opts.branch?.trim();
    if (!b) throw new Error("wybierz istniejącą gałąź");
    if (!(await gitSvc.branchExists(project.repoPath, b))) throw new Error(`gałąź '${b}' nie istnieje`);
    branch = b;
    wsName = (opts.name && opts.name.trim()) || b;
    // Jeśli gałąź ma już worktree (np. zaczęta wcześniej praca) — adoptujemy istniejący
    // folder i kontynuujemy w nim. Inaczej git odmówiłby `worktree add` (gałąź zajęta).
    const existingWt = await gitSvc.worktreeForBranch(project.repoPath, branch);
    if (existingWt) {
      if (db.select().from(workspaces).where(eq(workspaces.worktreePath, existingWt)).get()) {
        throw new Error(`worktree '${existingWt}' jest już używany przez inny workspace`);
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
      agentType: "claude",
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
    .values({ id, taskId, name: o.name, branch, worktreePath, baseBranch: o.baseBranch, isPrimary: first, agentId: o.agentId, agentAction: o.action })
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

// Archiwizacja: usuń worktree z dysku, zachowaj historię (logi + sesja). Gałąź nietknięta.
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

// Wznowienie (decyzja B): odtwórz worktree na TEJ SAMEJ ścieżce/gałęzi, status active.
export async function resumeWorkspace(id: string) {
  const ws = getWs(id);
  const project = repoForWorkspace(ws);
  const worktreePath = gitSvc.worktreePathFor(project.repoPath, ws.branch);
  await gitSvc.worktreeAddExisting(project.repoPath, worktreePath, ws.branch);
  db.update(workspaces)
    .set({ status: "active", worktreePath, runtimeStatus: "idle" })
    .where(eq(workspaces.id, id))
    .run();
  return getWs(id);
}

// Usunięcie: worktree z dysku + kasacja historii (logi + sesja .jsonl) + opcjonalnie gałąź.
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
  // terminal_logs znikają kaskadowo (FK ON DELETE CASCADE).
  db.delete(workspaces).where(eq(workspaces.id, id)).run();
}

export async function getWorkspaceDiff(id: string) {
  const ws = getWs(id);
  if (!ws.worktreePath) return [];
  return gitSvc.getDiff(ws.worktreePath, ws.baseBranch);
}
