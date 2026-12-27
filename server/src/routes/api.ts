import { Hono } from "hono";
import { eq, asc, desc, sql, getTableColumns } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.ts";
import { projects, stages, tasks, workspaces, terminalLogs } from "../db/schema.ts";
import * as gitSvc from "../git/gitService.ts";
import * as wsSvc from "../services/workspaceService.ts";
import { agentRunner } from "../agent/agentRunner.ts";
import { stageInUse, teamApi, teamOnProjectDelete, teamOnTaskDelete } from "./team.ts";

const DEFAULT_STAGES = ["Todo", "In Progress", "In Review", "Done"];

export const api = new Hono();
api.route("/", teamApi);

const ok = <T>(data: T) => ({ ok: true as const, data });
const err = (message: string) => ({ ok: false as const, error: message });

/* ---------------- Projects ---------------- */

api.get("/projects", async (c) => {
  const rows = db.select().from(projects).orderBy(asc(projects.createdAt)).all();
  const withAvail = await Promise.all(
    rows.map(async (p) => ({ ...p, available: await gitSvc.isGitRepo(p.repoPath) })),
  );
  return c.json(ok(withAvail));
});

api.post("/projects", async (c) => {
  const body = await c.req.json<{ name?: string; repoPath?: string; defaultBranch?: string }>();
  const name = body.name?.trim();
  const repoPath = body.repoPath?.trim();
  const defaultBranch = body.defaultBranch?.trim();
  if (!name || !repoPath || !defaultBranch) return c.json(err("name, repoPath i defaultBranch są wymagane"), 400);
  if (!(await gitSvc.isGitRepo(repoPath))) return c.json(err("Katalog nie jest repozytorium git"), 400);
  if (!(await gitSvc.branchExists(repoPath, defaultBranch))) return c.json(err(`Gałąź '${defaultBranch}' nie istnieje`), 400);

  const id = nanoid();
  db.insert(projects).values({ id, name, repoPath, defaultBranch }).run();
  DEFAULT_STAGES.forEach((s, i) => db.insert(stages).values({ id: nanoid(), projectId: id, name: s, position: i }).run());
  return c.json(ok(db.select().from(projects).where(eq(projects.id, id)).get()));
});

api.patch("/projects/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ name?: string; defaultBranch?: string }>();
  const proj = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!proj) return c.json(err("projekt nie istnieje"), 404);
  if (body.defaultBranch && !(await gitSvc.branchExists(proj.repoPath, body.defaultBranch)))
    return c.json(err(`Gałąź '${body.defaultBranch}' nie istnieje`), 400);
  db.update(projects)
    .set({ name: body.name?.trim() || proj.name, defaultBranch: body.defaultBranch?.trim() || proj.defaultBranch })
    .where(eq(projects.id, id))
    .run();
  return c.json(ok(db.select().from(projects).where(eq(projects.id, id)).get()));
});

api.delete("/projects/:id", async (c) => {
  const id = c.req.param("id");
  teamOnProjectDelete(id);
  // Usuń worktree wszystkich workspace'ów projektu przed kasacją rekordów.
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
  if (!proj) return c.json(err("projekt nie istnieje"), 404);
  return c.json(ok(await gitSvc.listBranches(proj.repoPath)));
});

/* ---------------- Stages ---------------- */

api.get("/projects/:id/stages", (c) => {
  const rows = db.select().from(stages).where(eq(stages.projectId, c.req.param("id"))).orderBy(asc(stages.position)).all();
  return c.json(ok(rows));
});

api.post("/projects/:id/stages", async (c) => {
  const projectId = c.req.param("id");
  const body = await c.req.json<{ name?: string }>();
  if (!body.name?.trim()) return c.json(err("name wymagane"), 400);
  const existing = db.select().from(stages).where(eq(stages.projectId, projectId)).all();
  const id = nanoid();
  db.insert(stages).values({ id, projectId, name: body.name.trim(), position: existing.length }).run();
  return c.json(ok(db.select().from(stages).where(eq(stages.id, id)).get()));
});

api.patch("/stages/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ name?: string; position?: number }>();
  const st = db.select().from(stages).where(eq(stages.id, id)).get();
  if (!st) return c.json(err("etap nie istnieje"), 404);
  db.update(stages)
    .set({ name: body.name?.trim() || st.name, position: body.position ?? st.position })
    .where(eq(stages.id, id))
    .run();
  return c.json(ok(db.select().from(stages).where(eq(stages.id, id)).get()));
});

api.delete("/stages/:id", (c) => {
  const id = c.req.param("id");
  const hasTasks = db.select().from(tasks).where(eq(tasks.stageId, id)).all();
  if (hasTasks.length > 0) return c.json(err("Etap zawiera taski — przenieś je najpierw"), 400);
  if (stageInUse(id)) return c.json(err("Etap jest używany przez zespół agentów — zmień mapowanie etapów"), 400);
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
  if (!body.title?.trim()) return c.json(err("title wymagane"), 400);
  const projStages = db.select().from(stages).where(eq(stages.projectId, projectId)).orderBy(asc(stages.position)).all();
  if (projStages.length === 0) return c.json(err("projekt nie ma etapów"), 400);
  const stageId = body.stageId && projStages.some((s) => s.id === body.stageId) ? body.stageId : projStages[0].id;
  const priority = body.priority && PRIORITIES.includes(body.priority) ? body.priority : "medium";
  const count = db.select().from(tasks).where(eq(tasks.stageId, stageId)).all().length;
  const id = nanoid();
  db.insert(tasks)
    .values({ id, projectId, stageId, title: body.title.trim(), description: body.description?.trim() || "", priority, position: count })
    .run();
  return c.json(ok(db.select().from(tasks).where(eq(tasks.id, id)).get()));
});

api.get("/tasks/:id", (c) => {
  const t = db.select().from(tasks).where(eq(tasks.id, c.req.param("id"))).get();
  if (!t) return c.json(err("task nie istnieje"), 404);
  return c.json(ok(t));
});

api.patch("/tasks/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ title?: string; description?: string; stageId?: string; position?: number; priority?: string }>();
  const t = db.select().from(tasks).where(eq(tasks.id, id)).get();
  if (!t) return c.json(err("task nie istnieje"), 404);
  db.update(tasks)
    .set({
      title: body.title?.trim() || t.title,
      description: body.description ?? t.description,
      stageId: body.stageId || t.stageId,
      priority: body.priority && PRIORITIES.includes(body.priority) ? body.priority : t.priority,
      position: body.position ?? t.position,
    })
    .where(eq(tasks.id, id))
    .run();
  return c.json(ok(db.select().from(tasks).where(eq(tasks.id, id)).get()));
});

api.delete("/tasks/:id", async (c) => {
  const id = c.req.param("id");
  const deleteBranches = c.req.query("deleteBranches") === "true";
  teamOnTaskDelete(id);
  // Kaskada: każdy workspace → usunięcie worktree z dysku + historia (+ opcjonalnie gałąź).
  const wss = db.select().from(workspaces).where(eq(workspaces.taskId, id)).all();
  for (const w of wss) await wsSvc.deleteWorkspace(w.id, deleteBranches).catch(() => {});
  db.delete(tasks).where(eq(tasks.id, id)).run();
  return c.json(ok(true));
});

/* ---------------- Workspaces ---------------- */

api.get("/tasks/:id/workspaces", (c) => {
  const rows = db.select().from(workspaces).where(eq(workspaces.taskId, c.req.param("id"))).orderBy(asc(workspaces.createdAt)).all();
  return c.json(ok(rows.map((w) => ({ ...w, live: agentRunner.isAlive(w.id) }))));
});

// Wszystkie aktywne workspace'y (join przez taski → projekty) — globalna lista do skoku do terminala z sidebara.
api.get("/workspaces", (c) => {
  // Ostatnia aktywność workspace'a = najświeższy wpis w logu terminala (fallback: created_at).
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
    // Od góry najświeżej aktywne.
    .orderBy(desc(sql`coalesce(${lastActivity.lastTs}, ${workspaces.createdAt})`))
    .all();
  return c.json(ok(rows.map((w) => ({ ...w, live: agentRunner.isAlive(w.id) }))));
});

// Pojedynczy workspace (join przez task → projekt) — do deep-linku po ID (odświeżenie strony).
api.get("/workspaces/:id", (c) => {
  const w = db
    .select({ ...getTableColumns(workspaces), taskTitle: tasks.title, projectName: projects.name })
    .from(workspaces)
    .innerJoin(tasks, eq(workspaces.taskId, tasks.id))
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(eq(workspaces.id, c.req.param("id")))
    .get();
  if (!w) return c.json(err("workspace nie istnieje"), 404);
  return c.json(ok({ ...w, live: agentRunner.isAlive(w.id) }));
});

api.post("/tasks/:id/workspaces", async (c) => {
  try {
    const body = await c.req
      .json<wsSvc.CreateWorkspaceOpts>()
      .catch(() => ({}) as wsSvc.CreateWorkspaceOpts);
    const ws = await wsSvc.createWorkspace(c.req.param("id"), body);
    return c.json(ok(ws));
  } catch (e: any) {
    return c.json(err(e.message || "nie udało się utworzyć workspace'a"), 400);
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

// Startuje (lub wznawia) sesję agenta w PTY. Blokuje 2. równoległą sesję na tym worktree.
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
