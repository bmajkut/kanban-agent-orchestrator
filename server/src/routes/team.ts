import { Hono, type Context } from "hono";
import { and, desc, eq, inArray, isNotNull, or } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.ts";
import { agentJobs, agents, githubIssues, projectAutomation, projects, stages, tasks, type Agent, type Automation } from "../db/schema.ts";
import { YOLO } from "../config.ts";
import * as github from "../team/github.ts";
import { CORE, contractFor, validateCustom, type CoreRole } from "../team/roles.ts";
import { ACTIVE, cancelJobs, enqueue, interruptRunning } from "../team/queue.ts";
import { blockedReason, decide, isActiveInstance, takeOver, tick } from "../team/dispatcher.ts";
import { ignoredPr, syncProject } from "../team/monitor.ts";
import * as cycle from "../team/cycle.ts";
import { ensureAutomation, ensureTeam, getAgent, getApp, getAutomation, getProject, getTask, isPaused, listAgents, maxConcurrency, readJobLog, setApp } from "../team/store.ts";

export const teamApi = new Hono();

class Bad extends Error {}
const must = <T>(v: T | undefined | null, what: string): T => {
  if (v === undefined || v === null) throw new Bad(`${what} nie istnieje`);
  return v;
};
// Wspólna obsługa: { ok, data } albo { ok: false, error }.
const h = (fn: (c: Context, body: any) => unknown) => async (c: Context) => {
  try {
    const body = c.req.method === "GET" ? {} : await c.req.json().catch(() => ({}));
    return c.json({ ok: true, data: (await fn(c, body)) ?? true });
  } catch (e: any) {
    return c.json({ ok: false, error: e.message || "błąd" }, 400);
  }
};
const id = (c: Context) => c.req.param("id")!;
const kick = () => void setImmediate(tick);

/* ---------------- Globalnie ---------------- */

teamApi.get("/team/overview", h(() => {
  const waiting = db
    .select({ id: tasks.id, title: tasks.title, projectId: tasks.projectId, projectName: projects.name, autoState: tasks.autoState, autoKind: tasks.autoKind, waitReason: tasks.waitReason, prUrl: tasks.prUrl, prNumber: tasks.prNumber, issueUrl: tasks.issueUrl, issueNumber: tasks.issueNumber, ownerAgentId: tasks.ownerAgentId, autoData: tasks.autoData })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(inArray(tasks.autoState, ["awaiting_human", "awaiting_merge"]))
    .all()
    .map(({ autoData, ...t }) => ({ ...t, phase: autoData?.phase ?? null }));
  const until = Number(getApp("usage_paused_until") ?? 0);
  return {
    paused: isPaused(),
    maxConcurrency: maxConcurrency(),
    usagePausedUntil: until > Date.now() ? until : null,
    running: db.select().from(agentJobs).where(eq(agentJobs.status, "running")).all().length,
    activeInstance: isActiveInstance(),
    yolo: YOLO,
    waiting,
  };
}));
teamApi.post("/team/stop", h(() => {
  setApp("paused", "1");
  interruptRunning();
}));
teamApi.post("/team/resume", h(() => {
  setApp("paused", "0");
  setApp("usage_paused_until", "0");
  kick();
}));
teamApi.patch("/team/settings", h((_c, b) => {
  const n = Number(b.maxConcurrency);
  if (!Number.isInteger(n) || n < 1 || n > 10) throw new Bad("równoległość musi być liczbą 1–10");
  setApp("max_concurrency", String(n));
  kick();
}));

/* ---------------- Automatyzacja projektu ---------------- */

const STAGE_KEYS = ["stageTodo", "stageProgress", "stageReview", "stageDone"] as const;
const LIMITS: Record<string, [number, number]> = { releaseMinPrs: [1, 100], releaseMaxAgeH: [1, 8760], maxRounds: [1, 20], maxOpenPrs: [1, 50], maxIssuesPerRun: [1, 50] };

teamApi.get("/projects/:id/automation", h((c) => {
  must(getProject(id(c)), "projekt");
  return ensureAutomation(id(c));
}));
teamApi.patch("/projects/:id/automation", h((c, b) => {
  const cur = ensureAutomation(must(getProject(id(c)), "projekt").id);
  const set: Partial<Automation> = {};
  const own = db.select().from(stages).where(eq(stages.projectId, cur.projectId)).all().map((s) => s.id);
  for (const k of STAGE_KEYS) if (b[k] !== undefined) {
    if (!own.includes(b[k])) throw new Bad("wskaż istniejący etap projektu");
    set[k] = b[k];
  }
  for (const [k, [min, max]] of Object.entries(LIMITS)) if (b[k] !== undefined) {
    const n = Number(b[k]);
    if (!Number.isInteger(n) || n < min || n > max) throw new Bad(`${k}: dozwolony zakres ${min}–${max}`);
    (set as any)[k] = n;
  }
  for (const k of ["stagingUrl", "healthcheckUrl"] as const) if (b[k] !== undefined) {
    const v = String(b[k]).trim();
    if (v && !/^https?:\/\//.test(v)) throw new Bad("adres musi zaczynać się od http:// lub https://");
    set[k] = v;
  }
  if (b.stagingDeployCommand !== undefined) set.stagingDeployCommand = String(b.stagingDeployCommand).trim();
  if (b.trustedAuthors !== undefined) set.trustedAuthors = String(b.trustedAuthors).trim();
  if (Object.keys(set).length) db.update(projectAutomation).set(set).where(eq(projectAutomation.projectId, cur.projectId)).run();
  kick();
  return getAutomation(cur.projectId);
}));
teamApi.post("/projects/:id/automation/enable", h(async (c) => {
  const p = must(getProject(id(c)), "projekt");
  ensureTeam(p.id);
  const a = getAutomation(p.id)!;
  if (STAGE_KEYS.some((k) => !a[k])) throw new Bad("najpierw wskaż etapy boardu dla cyklu zespołu");
  const info = await github.repoInfo(p.repoPath).catch((e) => {
    throw new Bad(`brak dostępu do GitHuba: ${e.message}`);
  });
  db.update(projectAutomation).set({ enabled: true, since: a.since ?? new Date().toISOString(), repo: info.repo, login: info.login, lastError: null }).where(eq(projectAutomation.projectId, p.id)).run();
  void syncProject(p.id).then(tick);
  return getAutomation(p.id);
}));
teamApi.post("/projects/:id/automation/disable", h((c) => {
  db.update(projectAutomation).set({ enabled: false }).where(eq(projectAutomation.projectId, id(c))).run();
  interruptRunning(eq(agentJobs.projectId, id(c)));
  return getAutomation(id(c));
}));
const enabledAutomation = (projectId: string) => {
  const a = getAutomation(projectId);
  if (!a?.enabled) throw new Bad("automatyzacja projektu jest wyłączona");
  return a;
};
teamApi.post("/projects/:id/sync", h(async (c) => {
  enabledAutomation(id(c));
  await syncProject(id(c));
  kick();
  return getAutomation(id(c));
}));
teamApi.post("/projects/:id/release", h(async (c) => {
  enabledAutomation(id(c));
  const t = await cycle.createRelease(id(c));
  kick();
  return t;
}));
teamApi.post("/projects/:id/prs/:n/review", h(async (c) => {
  const a = enabledAutomation(id(c));
  const pr = await github.viewPr(getProject(id(c))!.repoPath, a.repo!, Number(c.req.param("n")));
  const t = cycle.trackPr(id(c), pr);
  await cycle.onPrUpdate(t.id, pr);
  kick();
  return getTask(t.id);
}));

/* ---------------- Agenci ---------------- */

function agentView(a: Agent) {
  const jobs = db.select().from(agentJobs).where(and(eq(agentJobs.agentId, a.id), inArray(agentJobs.status, ACTIVE))).all();
  const cur = jobs.find((j) => j.status !== "queued");
  return {
    ...a,
    blocked: blockedReason(a, getAutomation(a.projectId)),
    queued: jobs.filter((j) => j.status === "queued").length,
    current: cur ? { id: cur.id, kind: cur.kind, status: cur.status, workspaceId: cur.workspaceId, taskId: cur.taskId, startedAt: cur.startedAt } : null,
  };
}
teamApi.get("/projects/:id/agents", h((c) => listAgents(id(c)).map(agentView)));
teamApi.post("/projects/:id/team", h((c) => ensureTeam(must(getProject(id(c)), "projekt").id).map(agentView)));

function common(b: any): Partial<Agent> {
  const set: Partial<Agent> = {};
  if (b.name !== undefined) set.name = String(b.name).trim();
  if (b.instruction !== undefined) set.instruction = String(b.instruction);
  if (b.model !== undefined) set.model = String(b.model ?? "").trim() || null;
  if (b.enabled !== undefined) set.enabled = !!b.enabled;
  if (b.timeoutMin !== undefined) {
    const n = Number(b.timeoutMin);
    if (!Number.isInteger(n) || n < 1 || n > 600) throw new Bad("limit czasu: 1–600 minut");
    set.timeoutMin = n;
  }
  if (set.name === "") throw new Bad("podaj nazwę agenta");
  if (set.instruction !== undefined && !set.instruction.trim()) throw new Bad("opisz zachowanie agenta");
  if (set.model && !/^[\w.[\]-]+$/.test(set.model)) throw new Bad("niepoprawna nazwa modelu");
  return set;
}
const customFields = (b: any) => ({
  trigger: b.trigger ?? null,
  schedule: b.trigger === "schedule" ? (b.schedule ?? null) : null,
  output: b.output ?? null,
  permissions: b.permissions,
  blocking: !!b.blocking,
});

teamApi.post("/projects/:id/agents", h((c, b) => {
  const projectId = must(getProject(id(c)), "projekt").id;
  const v = { ...common({ ...b, name: b.name ?? "", instruction: b.instruction ?? "" }), ...customFields(b) };
  const bad = validateCustom(v as any);
  if (bad) throw new Bad(bad);
  ensureTeam(projectId);
  const aid = nanoid();
  db.insert(agents).values({ ...(v as any), id: aid, projectId, kind: "custom", role: "custom", createdAt: Date.now() }).run();
  return agentView(getAgent(aid)!);
}));
const reevaluate = async (projectId: string) => {
  for (const t of db.select().from(tasks).where(and(eq(tasks.projectId, projectId), eq(tasks.autoState, "reviewing"))).all()) await cycle.evaluateReviews(t.id);
};
teamApi.patch("/agents/:id", h(async (c, b) => {
  const a = must(getAgent(id(c)), "agent");
  if (a.deletedAt) throw new Bad("agent został usunięty");
  let set = common(b);
  if (a.kind === "custom") {
    const v = { ...a, ...set, ...customFields({ ...a, ...b }) };
    const bad = validateCustom(v);
    if (bad) throw new Bad(bad);
    set = { ...set, ...customFields({ ...a, ...b }) };
    if (set.schedule !== a.schedule) set.scheduleCursor = Date.now();
  }
  if (Object.keys(set).length) db.update(agents).set(set).where(eq(agents.id, a.id)).run();
  await reevaluate(a.projectId).catch((e) => console.warn("[team]", e.message));
  kick();
  return agentView(getAgent(a.id)!);
}));
teamApi.delete("/agents/:id", h(async (c) => {
  const a = must(getAgent(id(c)), "agent");
  if (a.kind === "core") throw new Bad("agenta podstawowego można wyłączyć, ale nie usunąć");
  db.update(agents).set({ deletedAt: Date.now(), enabled: false }).where(eq(agents.id, a.id)).run();
  const own = db.select().from(tasks).where(and(eq(tasks.ownerAgentId, a.id), inArray(tasks.autoState, ["ready", "developing", "changes_requested"]))).all();
  cancelJobs(eq(agentJobs.agentId, a.id), "agent usunięty");
  for (const t of own) cycle.requestHuman(t.id, "agent prowadzący ten task został usunięty");
  await reevaluate(a.projectId).catch((e) => console.warn("[team]", e.message));
}));
teamApi.get("/agents/:id/rules", h((c) => {
  const a = must(getAgent(id(c)), "agent");
  return { contract: contractFor(a), defaultInstruction: a.kind === "core" ? CORE[a.role as CoreRole].instruction : null };
}));
teamApi.get("/agents/:id/jobs", h((c) =>
  db.select().from(agentJobs).where(eq(agentJobs.agentId, id(c))).orderBy(desc(agentJobs.createdAt)).limit(50).all().map((j) => ({
    id: j.id, kind: j.kind, status: j.status, error: j.error, attempts: j.attempts, taskId: j.taskId, workspaceId: j.workspaceId, result: j.result,
    createdAt: j.createdAt, startedAt: j.startedAt, finishedAt: j.finishedAt,
    subject: j.issueId ? `#${cycle.getIssue(j.issueId)?.number} ${cycle.getIssue(j.issueId)?.title}` : j.taskId ? getTask(j.taskId)?.title : null,
  })),
));
teamApi.post("/agents/:id/run", h((c, b) => {
  const a = must(getAgent(id(c)), "agent");
  if (a.kind !== "custom" || a.deletedAt || !["manual", "schedule", "merged"].includes(a.trigger!)) throw new Bad("tego agenta nie można uruchomić ręcznie");
  enabledAutomation(a.projectId);
  if (!a.enabled) throw new Bad("agent jest wyłączony");
  enqueue({ projectId: a.projectId, agentId: a.id, kind: "custom", key: `custom:${a.id}:manual:${nanoid(6)}`, payload: { hint: String(b.hint ?? "").trim() || null } });
  kick();
}));
teamApi.get("/jobs/:id/log", h((c) => readJobLog(id(c))));

/* ---------------- Issues ---------------- */

teamApi.get("/projects/:id/issues", h((c) => ({
  issues: db.select().from(githubIssues).where(and(eq(githubIssues.projectId, id(c)), or(eq(githubIssues.state, "open"), isNotNull(githubIssues.triageResult)))).orderBy(desc(githubIssues.number)).all()
    .map(({ body, comments, ...i }) => ({ ...i, commentCount: comments.length, taskActive: !!cycle.activeTaskOf({ ...i, body, comments }) })),
  foreignPrs: getAutomation(id(c))?.untrustedPrs ?? [],
})));
const openIssue = (c: Context) => {
  const i = must(cycle.getIssue(id(c)), "issue");
  enabledAutomation(i.projectId);
  if (i.state !== "open") throw new Bad("issue jest zamknięte — otwórz je ponownie na GitHubie");
  if (cycle.activeTaskOf(i)) throw new Bad("issue ma już aktywny task");
  return i;
};
teamApi.post("/issues/:id/triage", h((c, b) => {
  const i = openIssue(c);
  if (!cycle.requestTriage(i, `manual:${nanoid(6)}`, b.hint)) throw new Bad("triage tego issue już trwa");
  kick();
}));
teamApi.post("/issues/:id/accept", h((c, b) => {
  const i = openIssue(c);
  cancelJobs(eq(agentJobs.issueId, i.id), "zlecone przez użytkownika");
  const t = cycle.acceptIssue(i, i.triageResult, String(b.hint ?? "").trim() || null);
  kick();
  return t;
}));
teamApi.post("/projects/:id/issues/triage-all", h((c) => {
  enabledAutomation(id(c));
  const rows = db.select().from(githubIssues).where(and(eq(githubIssues.projectId, id(c)), eq(githubIssues.state, "open"), eq(githubIssues.trusted, true), eq(githubIssues.triageStatus, "none"))).all();
  const n = rows.filter((i) => cycle.requestTriage(i, "manual-all")).length;
  kick();
  return n;
}));

/* ---------------- Decyzje ---------------- */

teamApi.post("/tasks/:id/decision", h(async (c, b) => {
  if (b.action !== "resume" && b.action !== "finish") throw new Bad("nieznana decyzja");
  await decide(id(c), b.action, String(b.comment ?? ""));
  kick();
  return getTask(id(c));
}));
teamApi.post("/workspaces/:id/takeover", h((c) => takeOver(id(c))));

/* ---------------- Haki istniejącego API ---------------- */

export const stageInUse = (stageId: string) =>
  db.select().from(projectAutomation).where(eq(projectAutomation.enabled, true)).all().some((a) => STAGE_KEYS.some((k) => a[k] === stageId));

export function teamOnTaskDelete(taskId: string): void {
  const t = getTask(taskId);
  if (!t?.autoState) return;
  cancelJobs(eq(agentJobs.taskId, taskId), "task usunięty");
  if (t.prNumber) setApp(ignoredPr(t.projectId, t.prNumber), "1");
  if (t.autoKind === "release") {
    // Zmiany wracają do puli niewydanych.
    db.update(tasks).set({ releaseTaskId: null }).where(and(eq(tasks.releaseTaskId, taskId), eq(tasks.autoState, "merged"))).run();
  }
  db.update(githubIssues).set({ taskId: null, triageStatus: "declined", triageReason: "Task usunięty przez użytkownika" }).where(eq(githubIssues.taskId, taskId)).run();
}
export const teamOnProjectDelete = (projectId: string) => cancelJobs(eq(agentJobs.projectId, projectId), "projekt usunięty");
