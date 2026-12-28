import { and, eq, isNull, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.ts";
import { agentJobs, agentJobLogs, agents, appState, projectAutomation, projects, stages, tasks, terminalLogs, workspaces, type Agent, type Automation, type Task } from "../db/schema.ts";
import { broadcast } from "../agent/logHub.ts";
import { CORE, CORE_ROLES, type CoreRole } from "./roles.ts";

export type AutoState =
  | "ready" | "developing" | "reviewing" | "changes_requested" | "awaiting_merge" | "awaiting_human"
  | "merged" | "closed" | "releasing" | "testing";

/* ---------------- Maszyna stanów ---------------- */

const NEXT: Record<AutoState, AutoState[]> = {
  ready: ["developing", "awaiting_human"],
  developing: ["ready", "reviewing", "awaiting_human"],
  reviewing: ["changes_requested", "awaiting_merge", "awaiting_human", "merged"],
  changes_requested: ["reviewing", "awaiting_human", "merged"],
  awaiting_merge: ["reviewing", "changes_requested", "awaiting_human", "merged"],
  awaiting_human: ["ready", "developing", "reviewing", "changes_requested", "awaiting_merge", "merged", "releasing", "testing"],
  merged: ["ready", "awaiting_human"],
  releasing: ["testing", "awaiting_human"],
  testing: ["awaiting_human"],
  closed: [],
};
export const canTransition = (from: AutoState, to: AutoState) => from === to || (from !== "closed" && to === "closed") || NEXT[from].includes(to);

type StageKey = "stageTodo" | "stageProgress" | "stageReview" | "stageDone";
const STAGE_FOR: Partial<Record<AutoState, StageKey>> = {
  ready: "stageTodo",
  developing: "stageProgress",
  changes_requested: "stageProgress",
  releasing: "stageProgress",
  reviewing: "stageReview",
  awaiting_merge: "stageReview",
  merged: "stageReview",
  testing: "stageReview",
  closed: "stageDone",
};

export const getTask = (id: string) => db.select().from(tasks).where(eq(tasks.id, id)).get();
export const getProject = (id: string) => db.select().from(projects).where(eq(projects.id, id)).get();
export const getAutomation = (projectId: string): Automation | undefined =>
  db.select().from(projectAutomation).where(eq(projectAutomation.projectId, projectId)).get();
// Modification date: moves only when the content, priority or column really changes (not the order in a column).
export const touched = (t: Task, set: Partial<Task>): Partial<Task> =>
  (["title", "description", "priority", "stageId"] as const).some((k) => set[k] !== undefined && set[k] !== t[k]) ? { updatedAt: Math.floor(Date.now() / 1000) } : {};
export const patchTask = (id: string, set: Partial<Task>) => {
  const t = getTask(id);
  if (t) db.update(tasks).set({ ...set, ...touched(t, set) }).where(eq(tasks.id, id)).run();
};
export const patchData = (id: string, set: Record<string, any>) => patchTask(id, { autoData: { ...(getTask(id)?.autoData ?? {}), ...set } });

// Bottom of a column (same rule as moving a card by hand).
export const endOfStage = (stageId: string) => db.select({ n: sql<number>`coalesce(max(${tasks.position}), -1) + 1` }).from(tasks).where(eq(tasks.stageId, stageId)).get()?.n ?? 0;

export function setState(taskId: string, to: AutoState, reason: string | null = null): boolean {
  const t = getTask(taskId);
  if (!t?.autoState) return false;
  if (!canTransition(t.autoState as AutoState, to)) {
    console.warn(`[team] skipped a forbidden transition ${t.autoState} → ${to} (task ${taskId})`);
    return false;
  }
  const key = STAGE_FOR[to];
  const stageId = key ? getAutomation(t.projectId)?.[key] : null;
  patchTask(taskId, { autoState: to, waitReason: reason, ...(stageId && stageId !== t.stageId ? { stageId, position: endOfStage(stageId) } : {}) });
  return true;
}

/* ---------------- Stan globalny ---------------- */

export const getApp = (key: string) => db.select().from(appState).where(eq(appState.key, key)).get()?.value ?? null;
export const setApp = (key: string, value: string) =>
  db.insert(appState).values({ key, value }).onConflictDoUpdate({ target: appState.key, set: { value } }).run();
export const isPaused = () => getApp("paused") === "1";
export const maxConcurrency = () => Number(getApp("max_concurrency") ?? 2);

/* ---------------- Agenci ---------------- */

export const getAgent = (id: string) => db.select().from(agents).where(eq(agents.id, id)).get();
export const listAgents = (projectId: string): Agent[] => {
  const rows = db.select().from(agents).where(and(eq(agents.projectId, projectId), isNull(agents.deletedAt))).all();
  const rank = (a: Agent) => (a.kind === "core" ? CORE_ROLES.indexOf(a.role as CoreRole) : 99);
  return rows.sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt);
};
export const coreAgent = (projectId: string, role: CoreRole) => listAgents(projectId).find((a) => a.kind === "core" && a.role === role);
export const customAgents = (projectId: string, trigger: string) =>
  listAgents(projectId).filter((a) => a.kind === "custom" && a.trigger === trigger && a.enabled);

export function ensureTeam(projectId: string): Agent[] {
  for (const role of CORE_ROLES) {
    const c = CORE[role];
    db.insert(agents)
      .values({ id: nanoid(), projectId, kind: "core", role, name: c.name, instruction: c.instruction, permissions: c.permissions, createdAt: Date.now() })
      .onConflictDoNothing()
      .run();
  }
  ensureAutomation(projectId);
  return listAgents(projectId);
}

// Domyślne mapowanie etapów po nazwach; brak dopasowania = użytkownik musi wskazać sam.
export function ensureAutomation(projectId: string): Automation {
  const cur = getAutomation(projectId);
  if (cur) return cur;
  const st = db.select().from(stages).where(eq(stages.projectId, projectId)).all();
  const id = (n: string) => st.find((s) => s.name === n)?.id ?? null;
  db.insert(projectAutomation)
    .values({ projectId, stageTodo: id("Todo"), stageProgress: id("In Progress"), stageReview: id("In Review"), stageDone: id("Done") })
    .run();
  return getAutomation(projectId)!;
}

export const hasStaging = (a: Automation) => !!(a.stagingDeployCommand.trim() && a.stagingUrl.trim());

/* ---------------- Przebiegi ---------------- */

export function appendLog(jobId: string, workspaceId: string | null, text: string): void {
  const chunk = text.replace(/\r?\n/g, "\r\n");
  db.insert(agentJobLogs).values({ jobId, chunk }).run();
  broadcast(`job:${jobId}`, chunk);
  if (workspaceId && db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).get()) {
    db.insert(terminalLogs).values({ workspaceId, chunk }).run();
    broadcast(`ws:${workspaceId}`, chunk);
  }
}
export const readJobLog = (jobId: string) =>
  db.select().from(agentJobLogs).where(eq(agentJobLogs.jobId, jobId)).all().map((r) => r.chunk).join("").slice(-512 * 1024);

export const getJob = (id: string) => db.select().from(agentJobs).where(eq(agentJobs.id, id)).get();
