import { Hono } from "hono";
import { eq, asc, desc, sql, getTableColumns } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.ts";
import { projects, stages, tasks, workspaces, terminalLogs } from "../db/schema.ts";
import * as gitSvc from "../git/gitService.ts";
import * as wsSvc from "../services/workspaceService.ts";
import * as fsSvc from "../services/fsService.ts";
import { agentRunner } from "../agent/agentRunner.ts";
import { touched } from "../team/store.ts";
import { stageInUse, teamApi, teamOnProjectDelete, teamOnTaskDelete } from "./team.ts";
import { AGENT_TYPES, DEFAULT_AGENT_TYPE } from "../agent/agentTypes.ts";

const DEFAULT_STAGES = ["Todo", "In Progress", "In Review", "Done"];

export const api = new Hono();
api.route("/", teamApi);

const ok = <T>(data: T) => ({ ok: true as const, data });
const err = (message: string) => ({ ok: false as const, error: message });

/* ---------------- Agent types ---------------- */

api.get("/agent-types", (c) => {
  return c.json(ok(Object.values(AGENT_TYPES).map((a) => ({ id: a.id, label: a.label, supportsResume: a.supportsResume }))));
});

/* ---------------- Projects ---------------- */

api.get("/projects", async (c) => {
  const rows = db.select().from(projects).orderBy(asc(projects.createdAt)).all();
  const withAvail = await Promise.all(
    rows.map(async (p) => ({ ...p, available: await gitSvc.isGitRepo(p.repoPath) })),
  );
  return c.json(ok(withAvail));
});

api.get("/projects/:id", (c) => {
  const proj = db.select().from(projects).where(eq(projects.id, c.req.param("id"))).get();
  if (!proj) return c.json(err("project does not exist"), 404);
  return c.json(ok(proj));
});

api.post("/projects", async (c) => {
  const body = await c.req.json<{ name?: string; repoPath?: string; defaultBranch?: string; defaultAgentType?: string }>();
  const name = body.name?.trim();
  const repoPath = body.repoPath?.trim();
  const defaultBranch = body.defaultBranch?.trim();
  if (!name || !repoPath || !defaultBranch) return c.json(err("name, repoPath and defaultBranch are required"), 400);
  if (!(await gitSvc.isGitRepo(repoPath))) return c.json(err("Directory is not a git repository"), 400);
  if (!(await gitSvc.branchExists(repoPath, defaultBranch))) return c.json(err(`Branch '${defaultBranch}' does not exist`), 400);
  const defaultAgentType = body.defaultAgentType && AGENT_TYPES[body.defaultAgentType] ? body.defaultAgentType : DEFAULT_AGENT_TYPE;

  const id = nanoid();
  db.insert(projects).values({ id, name, repoPath, defaultBranch, defaultAgentType }).run();
  DEFAULT_STAGES.forEach((s, i) => db.insert(stages).values({ id: nanoid(), projectId: id, name: s, position: i }).run());
  return c.json(ok(db.select().from(projects).where(eq(projects.id, id)).get()));
});

api.patch("/projects/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ name?: string; defaultBranch?: string; defaultAgentType?: string }>();
  const proj = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!proj) return c.json(err("project does not exist"), 404);
  if (body.defaultBranch && !(await gitSvc.branchExists(proj.repoPath, body.defaultBranch)))
    return c.json(err(`Branch '${body.defaultBranch}' does not exist`), 400);
  db.update(projects)
    .set({
      name: body.name?.trim() || proj.name,
      defaultBranch: body.defaultBranch?.trim() || proj.defaultBranch,
      defaultAgentType: body.defaultAgentType && AGENT_TYPES[body.defaultAgentType] ? body.defaultAgentType : proj.defaultAgentType,
    })
    .where(eq(projects.id, id))
    .run();
  return c.json(ok(db.select().from(projects).where(eq(projects.id, id)).get()));
});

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
  return c.json(ok(await gitSvc.listBranches(proj.repoPath)));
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
    return c.json(err(e.message || "failed to clone repository"), 400);
  }
});

/* ---------------- Stages ---------------- */

api.get("/projects/:id/stages", (c) => {
  const rows = db.select().from(stages).where(eq(stages.projectId, c.req.param("id"))).orderBy(asc(stages.position)).all();
  return c.json(ok(rows));
});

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

api.get("/projects/:id/tasks", (c) => {
  const rows = db.select().from(tasks).where(eq(tasks.projectId, c.req.param("id"))).orderBy(asc(tasks.position)).all();
  return c.json(ok(rows));
});

const PRIORITIES = ["low", "medium", "high", "urgent"];

api.post("/projects/:id/tasks", async (c) => {
  const projectId = c.req.param("id");
  const body = await c.req.json<{ title?: string; description?: string; stageId?: string; priority?: string }>();
  if (!body.title?.trim()) return c.json(err("title is required"), 400);
  const projStages = db.select().from(stages).where(eq(stages.projectId, projectId)).orderBy(asc(stages.position)).all();
  if (projStages.length === 0) return c.json(err("project has no stages"), 400);
  const stageId = body.stageId && projStages.some((s) => s.id === body.stageId) ? body.stageId : projStages[0].id;
  const priority = body.priority && PRIORITIES.includes(body.priority) ? body.priority : "medium";
  const count = db.select({ n: sql<number>`coalesce(max(${tasks.position}), -1) + 1` }).from(tasks).where(eq(tasks.stageId, stageId)).get()?.n ?? 0;
  const id = nanoid();
  db.insert(tasks)
    .values({ id, projectId, stageId, title: body.title.trim(), description: body.description?.trim() || "", priority, position: count })
    .run();
  return c.json(ok(db.select().from(tasks).where(eq(tasks.id, id)).get()));
});

api.get("/tasks/:id", (c) => {
  const t = db.select().from(tasks).where(eq(tasks.id, c.req.param("id"))).get();
  if (!t) return c.json(err("task does not exist"), 404);
  return c.json(ok(t));
});

api.patch("/tasks/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ title?: string; description?: string; stageId?: string; position?: number; priority?: string }>();
  const t = db.select().from(tasks).where(eq(tasks.id, id)).get();
  if (!t) return c.json(err("task does not exist"), 404);
  const next = {
    title: body.title?.trim() || t.title,
    description: body.description ?? t.description,
    stageId: body.stageId || t.stageId,
    priority: body.priority && PRIORITIES.includes(body.priority) ? body.priority : t.priority,
    // changing the column without a position (status select) → bottom of the new column
    position:
      body.position ??
      (body.stageId && body.stageId !== t.stageId
        ? (db.select({ n: sql<number>`coalesce(max(${tasks.position}), -1) + 1` }).from(tasks).where(eq(tasks.stageId, body.stageId)).get()?.n ?? 0)
        : t.position),
  };
  db.update(tasks)
    .set({ ...next, ...touched(t, next) })
    .where(eq(tasks.id, id))
    .run();
  return c.json(ok(db.select().from(tasks).where(eq(tasks.id, id)).get()));
});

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
  return c.json(ok(rows.map((w) => ({ ...w, live: agentRunner.isAlive(w.id), ptySize: agentRunner.getSize(w.id) }))));
});

// All active workspaces (joined through tasks → projects) — global list for jumping into a terminal from the sidebar.
api.get("/workspaces", (c) => {
  // Workspace's last activity = most recent terminal log entry (fallback: created_at).
  const lastActivity = db
    .select({
      workspaceId: terminalLogs.workspaceId,
      lastTs: sql<number>`max(${terminalLogs.ts})`.as("last_ts"),
    })
    .from(terminalLogs)
    .groupBy(terminalLogs.workspaceId)
    .as("last_activity");

  const rows = db
    .select({ ...getTableColumns(workspaces), taskTitle: tasks.title, projectName: projects.name })
    .from(workspaces)
    .innerJoin(tasks, eq(workspaces.taskId, tasks.id))
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(lastActivity, eq(lastActivity.workspaceId, workspaces.id))
    .where(eq(workspaces.status, "active"))
    // Most recently active first.
    .orderBy(desc(sql`coalesce(${lastActivity.lastTs}, ${workspaces.createdAt})`))
    .all();
  return c.json(ok(rows.map((w) => ({ ...w, live: agentRunner.isAlive(w.id), ptySize: agentRunner.getSize(w.id) }))));
});

// A single workspace (joined through task → project) — for deep-linking by ID (page refresh).
api.get("/workspaces/:id", (c) => {
  const w = db
    .select({ ...getTableColumns(workspaces), taskTitle: tasks.title, projectName: projects.name })
    .from(workspaces)
    .innerJoin(tasks, eq(workspaces.taskId, tasks.id))
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(eq(workspaces.id, c.req.param("id")))
    .get();
  if (!w) return c.json(err("workspace does not exist"), 404);
  return c.json(ok({ ...w, live: agentRunner.isAlive(w.id), ptySize: agentRunner.getSize(w.id) }));
});

api.post("/tasks/:id/workspaces", async (c) => {
  try {
    const body = await c.req
      .json<wsSvc.CreateWorkspaceOpts>()
      .catch(() => ({}) as wsSvc.CreateWorkspaceOpts);
    const ws = await wsSvc.createWorkspace(c.req.param("id"), body);
    return c.json(ok(ws));
  } catch (e: any) {
    return c.json(err(e.message || "failed to create workspace"), 400);
  }
});

api.post("/workspaces/:id/archive", async (c) => {
  try {
    return c.json(ok(await wsSvc.archiveWorkspace(c.req.param("id"))));
  } catch (e: any) {
    return c.json(err(e.message), 400);
  }
});

api.post("/workspaces/:id/resume", async (c) => {
  try {
    return c.json(ok(await wsSvc.resumeWorkspace(c.req.param("id"))));
  } catch (e: any) {
    return c.json(err(e.message), 400);
  }
});

api.delete("/workspaces/:id", async (c) => {
  try {
    const deleteBranch = c.req.query("deleteBranch") === "true";
    await wsSvc.deleteWorkspace(c.req.param("id"), deleteBranch);
    return c.json(ok(true));
  } catch (e: any) {
    return c.json(err(e.message), 400);
  }
});

api.get("/workspaces/:id/diff", async (c) => {
  try {
    return c.json(ok(await wsSvc.getWorkspaceDiff(c.req.param("id"))));
  } catch (e: any) {
    return c.json(err(e.message), 400);
  }
});

// Starts (or resumes) the agent session in a PTY. Blocks a 2nd concurrent session on this worktree.
api.post("/workspaces/:id/session/start", async (c) => {
  try {
    const id = c.req.param("id");
    if (agentRunner.isAlive(id)) return c.json(ok({ alreadyRunning: true }));
    await agentRunner.startOrResume(id);
    return c.json(ok({ started: true }));
  } catch (e: any) {
    return c.json(err(e.message), 400);
  }
});
