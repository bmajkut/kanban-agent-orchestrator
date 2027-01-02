import { Hono, type Context } from "hono";
import { eq, asc, desc } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.ts";
import { projects, stages, tasks, workspaces } from "../db/schema.ts";
import * as gitSvc from "../git/gitService.ts";
import { explainGitError } from "../git/gitService.ts";
import * as wsSvc from "../services/workspaceService.ts";
import * as fsSvc from "../services/fsService.ts";
import * as cleanupSvc from "../services/cleanupService.ts";
import * as board from "../services/boardService.ts";
import { withRuntime, workspaceColumns } from "../services/boardService.ts";
import { serializeProject } from "../services/projectService.ts";
import { agentRunner } from "../agent/agentRunner.ts";
import { withQueue } from "../team/schedule.ts";
import { touched } from "../team/store.ts";
import { stageInUse, teamApi, teamOnProjectDelete, teamOnTaskDelete } from "./team.ts";
import { AGENT_TYPES } from "../agent/agentTypes.ts";

export const api = new Hono();
api.route("/", teamApi);

const ok = <T>(data: T) => ({ ok: true as const, data });
const err = (message: string, extra: { code?: string; hint?: string; details?: string } = {}) => ({
  ok: false as const,
  error: message,
  ...extra,
});
// Error response that keeps a GitError's code/hint/details for the UI.
const fail = (c: Context, e: any, fallback: string, status: 400 | 404 | 500 = 400) =>
  c.json(err(e?.message || fallback, { code: e?.code, hint: e?.hint, details: e?.details }), status);

// Rejections from boardService that a route didn't handle itself.
api.onError((e, c) => {
  if (e instanceof board.BoardError) return fail(c, e, e.message, e.status);
  console.error(e);
  return c.json(err("internal server error"), 500);
});

/* ---------------- Agent types ---------------- */

api.get("/agent-types", (c) => {
  return c.json(ok(Object.values(AGENT_TYPES).map((a) => ({ id: a.id, label: a.label, supportsResume: a.supportsResume }))));
});

/* ---------------- Projects ---------------- */

api.get("/projects", async (c) => {
  return c.json(ok(await Promise.all(board.listProjects().map(serializeProject))));
});

api.get("/projects/:id", async (c) => {
  const proj = db.select().from(projects).where(eq(projects.id, c.req.param("id"))).get();
  if (!proj) return c.json(err("project does not exist"), 404);
  return c.json(ok(await serializeProject(proj)));
});

api.post("/projects", async (c) => c.json(ok(await serializeProject(await board.createProject(await c.req.json())))));

api.patch("/projects/:id", async (c) => c.json(ok(await serializeProject(await board.updateProject(c.req.param("id"), await c.req.json())))));

api.delete("/projects/:id", async (c) => {
  const id = c.req.param("id");
  teamOnProjectDelete(id);
  // Remove the worktree of every workspace in the project before deleting the records.
  const projectTasks = db.select().from(tasks).where(eq(tasks.projectId, id)).all();
  for (const t of projectTasks) {
    const wss = db.select().from(workspaces).where(eq(workspaces.taskId, t.id)).all();
    for (const w of wss) await wsSvc.deleteWorkspace(w.id, false).catch(() => {});
  }
  db.delete(projects).where(eq(projects.id, id)).run();
  return c.json(ok(true));
});

api.get("/projects/:id/branches", async (c) => {
  const proj = db.select().from(projects).where(eq(projects.id, c.req.param("id"))).get();
  if (!proj) return c.json(err("project does not exist"), 404);
  if (!proj.repoPath || !(await gitSvc.isGitRepo(proj.repoPath))) return c.json(ok({ local: [], remote: [] }));
  const [local, remote] = await Promise.all([gitSvc.listBranches(proj.repoPath), gitSvc.listRemoteBranches(proj.repoPath)]);
  return c.json(ok({ local, remote }));
});

api.post("/projects/:id/fetch", async (c) => {
  const proj = db.select().from(projects).where(eq(projects.id, c.req.param("id"))).get();
  if (!proj) return c.json(err("project does not exist"), 404);
  if (!proj.repoPath) return c.json(err("the project has no repository"), 400);
  try {
    await gitSvc.fetchRemote(proj.repoPath, undefined, 120_000);
    const [local, remote] = await Promise.all([gitSvc.listBranches(proj.repoPath), gitSvc.listRemoteBranches(proj.repoPath)]);
    return c.json(ok({ local, remote }));
  } catch (e) {
    return fail(c, explainGitError(e, "git fetch failed"), "git fetch failed");
  }
});

// The fix offered for a LONG_PATHS error ("Filename too long" when checking out a worktree).
api.post("/projects/:id/long-paths", async (c) => {
  const proj = db.select().from(projects).where(eq(projects.id, c.req.param("id"))).get();
  if (!proj?.repoPath) return c.json(err("project does not exist or has no repository"), 404);
  try {
    await gitSvc.setLocalConfig(proj.repoPath, "core.longpaths", "true");
    return c.json(ok(true));
  } catch (e) {
    return fail(c, explainGitError(e, "Couldn't change the repository config"), "failed");
  }
});

api.get("/projects/:id/cleanup", async (c) => {
  try {
    return c.json(ok(await cleanupSvc.scanProject(c.req.param("id"))));
  } catch (e) {
    return fail(c, e, "cleanup scan failed");
  }
});

api.post("/projects/:id/cleanup", async (c) => {
  try {
    const body = await c.req.json<cleanupSvc.CleanupRequest>().catch(() => ({}) as cleanupSvc.CleanupRequest);
    return c.json(ok(await cleanupSvc.applyCleanup(c.req.param("id"), body)));
  } catch (e) {
    return fail(c, e, "cleanup failed");
  }
});

/* ---------------- Filesystem (repo path picker / local repo creation) ---------------- */

api.get("/fs/browse", async (c) => {
  return c.json(ok(await fsSvc.browse(c.req.query("path"))));
});

api.post("/fs/init-repo", async (c) => {
  try {
    const body = await c.req.json<{ path?: string; name?: string; defaultBranch?: string }>();
    const defaultBranch = body.defaultBranch?.trim() || "main";
    const path = body.path?.trim() || fsSvc.defaultRepoPath(body.name || "project");
    if (await gitSvc.isGitRepo(path)) return c.json(err("directory is already a git repository"), 400);
    await gitSvc.initRepo(path, defaultBranch);
    return c.json(ok({ repoPath: path, defaultBranch }));
  } catch (e: any) {
    return c.json(err(e.message || "failed to initialize repository"), 400);
  }
});

api.post("/fs/clone-repo", async (c) => {
  try {
    const body = await c.req.json<{ url?: string; path?: string; name?: string }>();
    const url = body.url?.trim();
    if (!url) return c.json(err("url is required"), 400);
    const path = body.path?.trim() || fsSvc.defaultRepoPath(body.name || gitSvc.repoNameFromUrl(url));
    if (fsSvc.pathExists(path)) return c.json(err(`'${path}' already exists`), 400);
    await gitSvc.cloneRepo(url, path);
    const defaultBranch = (await gitSvc.currentBranch(path)) || (await gitSvc.listBranches(path))[0] || "main";
    return c.json(ok({ repoPath: path, defaultBranch }));
  } catch (e: any) {
    return fail(c, explainGitError(e, "git clone failed"), "failed to clone repository");
  }
});

/* ---------------- Stages ---------------- */

api.get("/projects/:id/stages", (c) => c.json(ok(board.listStages(c.req.param("id")))));

api.post("/projects/:id/stages", async (c) => {
  const projectId = c.req.param("id");
  const body = await c.req.json<{ name?: string }>();
  if (!body.name?.trim()) return c.json(err("name is required"), 400);
  const existing = db.select().from(stages).where(eq(stages.projectId, projectId)).all();
  const id = nanoid();
  db.insert(stages).values({ id, projectId, name: body.name.trim(), position: existing.length }).run();
  return c.json(ok(db.select().from(stages).where(eq(stages.id, id)).get()));
});

api.patch("/stages/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ name?: string; position?: number }>();
  const st = db.select().from(stages).where(eq(stages.id, id)).get();
  if (!st) return c.json(err("stage does not exist"), 404);
  db.update(stages)
    .set({ name: body.name?.trim() || st.name, position: body.position ?? st.position })
    .where(eq(stages.id, id))
    .run();
  return c.json(ok(db.select().from(stages).where(eq(stages.id, id)).get()));
});

api.delete("/stages/:id", (c) => {
  const id = c.req.param("id");
  const hasTasks = db.select().from(tasks).where(eq(tasks.stageId, id)).all();
  if (hasTasks.length > 0) return c.json(err("Stage contains tasks — move them first"), 400);
  if (stageInUse(id)) return c.json(err("Stage is used by the agent team — change the stage mapping first"), 400);
  db.delete(stages).where(eq(stages.id, id)).run();
  return c.json(ok(true));
});

/* ---------------- Tasks ---------------- */

// Every task across projects (newest first) — for the quick switcher.
api.get("/tasks", (c) => {
  const rows = db
    .select({ id: tasks.id, title: tasks.title, projectId: tasks.projectId, stageId: tasks.stageId, projectName: projects.name, stageName: stages.name })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(stages, eq(tasks.stageId, stages.id))
    .orderBy(desc(tasks.createdAt))
    .all();
  return c.json(ok(rows));
});

api.get("/projects/:id/tasks", (c) => c.json(ok(withQueue(board.listTasks(c.req.param("id"))))));

api.post("/projects/:id/tasks", async (c) => c.json(ok(board.createTask(c.req.param("id"), await c.req.json()))));

api.get("/tasks/:id", (c) => c.json(ok(withQueue([board.getTask(c.req.param("id"))])[0])));

api.patch("/tasks/:id", async (c) => c.json(ok(board.updateTask(c.req.param("id"), await c.req.json()))));

// Order of a column: put `taskId` into stage `:id` at `index` (0 = top) and renumber the
// column 0..n-1 in one transaction. Moves between columns and within a column alike.
api.post("/stages/:id/move-task", async (c) => {
  const stageId = c.req.param("id");
  const body = await c.req.json<{ taskId?: string; index?: number }>();
  const st = db.select().from(stages).where(eq(stages.id, stageId)).get();
  if (!st) return c.json(err("stage does not exist"), 404);
  const t = body.taskId ? db.select().from(tasks).where(eq(tasks.id, body.taskId)).get() : undefined;
  if (!t || t.projectId !== st.projectId) return c.json(err("task does not exist in this project"), 404);
  const column = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.stageId, stageId))
    .orderBy(asc(tasks.position), asc(tasks.createdAt))
    .all()
    .map((r) => r.id)
    .filter((id) => id !== t.id);
  const index = Math.max(0, Math.min(column.length, Math.floor(Number(body.index) || 0)));
  column.splice(index, 0, t.id);
  db.transaction((tx) => {
    column.forEach((id, position) => tx.update(tasks).set({ stageId, position, ...(id === t.id ? touched(t, { stageId }) : {}) }).where(eq(tasks.id, id)).run());
  });
  return c.json(ok(db.select().from(tasks).where(eq(tasks.id, t.id)).get()));
});

api.delete("/tasks/:id", async (c) => {
  const id = c.req.param("id");
  const deleteBranches = c.req.query("deleteBranches") === "true";
  teamOnTaskDelete(id);
  // Cascade: each workspace → remove its worktree from disk + history (+ optionally the branch).
  const wss = db.select().from(workspaces).where(eq(workspaces.taskId, id)).all();
  for (const w of wss) await wsSvc.deleteWorkspace(w.id, deleteBranches).catch(() => {});
  db.delete(tasks).where(eq(tasks.id, id)).run();
  return c.json(ok(true));
});

/* ---------------- Workspaces ---------------- */

api.get("/tasks/:id/workspaces", (c) => {
  const rows = db.select().from(workspaces).where(eq(workspaces.taskId, c.req.param("id"))).orderBy(asc(workspaces.createdAt)).all();
  return c.json(ok(rows.map(withRuntime)));
});

// All active workspaces (joined through tasks → projects) — the global list behind the sidebar,
// the board's status chips and attention tracking.
api.get("/workspaces", (c) => c.json(ok(board.listActiveWorkspaces())));

// A single workspace (joined through task → project) — for deep-linking by ID (page refresh).
api.get("/workspaces/:id", (c) => {
  const w = db
    .select(workspaceColumns)
    .from(workspaces)
    .innerJoin(tasks, eq(workspaces.taskId, tasks.id))
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(eq(workspaces.id, c.req.param("id")))
    .get();
  if (!w) return c.json(err("workspace does not exist"), 404);
  return c.json(ok(withRuntime(w)));
});

api.post("/tasks/:id/workspaces", async (c) => {
  try {
    const body = await c.req
      .json<wsSvc.CreateWorkspaceOpts>()
      .catch(() => ({}) as wsSvc.CreateWorkspaceOpts);
    const ws = await wsSvc.createWorkspace(c.req.param("id"), body);
    return c.json(ok(withRuntime(ws)));
  } catch (e) {
    return fail(c, e, "failed to create workspace");
  }
});

api.post("/workspaces/:id/archive", async (c) => {
  try {
    return c.json(ok(await wsSvc.archiveWorkspace(c.req.param("id"), { force: c.req.query("force") === "true" })));
  } catch (e) {
    return fail(c, e, "failed to archive workspace");
  }
});

api.post("/workspaces/:id/resume", async (c) => {
  try {
    return c.json(ok(await wsSvc.resumeWorkspace(c.req.param("id"))));
  } catch (e) {
    return fail(c, e, "failed to resume workspace");
  }
});

api.delete("/workspaces/:id", async (c) => {
  try {
    const deleteBranch = c.req.query("deleteBranch") === "true";
    await wsSvc.deleteWorkspace(c.req.param("id"), deleteBranch);
    return c.json(ok(true));
  } catch (e) {
    return fail(c, e, "failed to delete workspace");
  }
});

api.get("/workspaces/:id/diff", async (c) => {
  try {
    return c.json(ok(await wsSvc.getWorkspaceDiff(c.req.param("id"))));
  } catch (e) {
    return fail(c, e, "failed to compute diff");
  }
});

api.get("/workspaces/:id/info", async (c) => {
  try {
    return c.json(ok(await wsSvc.getWorkspaceInfo(c.req.param("id"))));
  } catch (e) {
    return fail(c, e, "failed to read workspace info");
  }
});

// Starts the agent: continues the previous conversation when possible; { fresh: true } starts
// a new one seeded with the task description. A no-op while the agent is running.
api.post("/workspaces/:id/session/start", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ fresh?: boolean }>().catch(() => ({}) as { fresh?: boolean });
  try {
    await agentRunner.start(id, { fresh: !!body.fresh });
    return c.json(ok(agentRunner.state(id)));
  } catch (e) {
    return fail(c, e, "failed to start the agent");
  }
});

api.post("/workspaces/:id/session/stop", (c) => {
  const id = c.req.param("id");
  agentRunner.stop(id);
  return c.json(ok(agentRunner.state(id)));
});

api.post("/workspaces/:id/session/restart", async (c) => {
  const id = c.req.param("id");
  try {
    await agentRunner.restart(id);
    return c.json(ok(agentRunner.state(id)));
  } catch (e) {
    return fail(c, e, "failed to restart the agent");
  }
});
