import { and, desc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { db } from "../db/index.ts";
import { agentJobs, type AgentJob, type Task } from "../db/schema.ts";
import { getApp, getAutomation, getTask, isPaused, maxConcurrency } from "./store.ts";

// Who works next. A team first finishes what it has started, then takes on new work, and keeps assessing new
// issues on the side: a flood of them may neither stop the other work nor wait until all of it is done.

type Kind = "finish" | "new" | "triage";
export const kindOf = (j: AgentJob): Kind =>
  j.kind === "triage" ? "triage" : j.kind === "develop" || (j.kind === "custom" && !j.taskId && !j.payload.sha) ? "new" : "finish";

const PRIO: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
const ORDER: Record<Kind, number> = { finish: 0, new: 10, triage: 20 };
const rank = (j: AgentJob) => ORDER[kindOf(j)] + (j.kind === "develop" ? (PRIO[(j.taskId && getTask(j.taskId)?.priority) || "medium"] ?? 2) : 2);
export const inOrder = (jobs: AgentJob[]) =>
  jobs.map((j) => ({ j, r: rank(j) })).sort((a, b) => a.r - b.r || a.j.createdAt - b.j.createdAt).map((x) => x.j);

// Places Triage may take while other work waits.
const share = (places: number) => Math.max(1, Math.floor(places / 4));

// Picks jobs for the free places. Only agents that really work take a place: a task waiting for checks, a merge or
// a release takes none. `start` says whether the job can start now, and reserves what it needs.
export function choose(queued: AgentJob[], start: (j: AgentJob) => boolean): AgentJob[] {
  const working = db.select().from(agentJobs).where(and(eq(agentJobs.status, "running"), ne(agentJobs.kind, "ask"))).all();
  const places = (projectId: string) => Math.min(maxConcurrency(), getAutomation(projectId)?.maxOpenPrs ?? 1);
  const lastKind = new Map<string, Kind>();
  const wasTriage = (projectId: string) => {
    if (!lastKind.has(projectId)) {
      const last = db.select().from(agentJobs).where(and(eq(agentJobs.projectId, projectId), ne(agentJobs.kind, "ask"), isNotNull(agentJobs.startedAt))).orderBy(desc(agentJobs.startedAt)).limit(1).get();
      lastKind.set(projectId, last ? kindOf(last) : "new");
    }
    return lastKind.get(projectId) === "triage";
  };
  const triages = (projectId?: string) => working.filter((j) => j.kind === "triage" && (!projectId || j.projectId === projectId)).length;
  // With a single place the two take turns.
  const triageTurn = (j: AgentJob) => (places(j.projectId) === 1 ? !wasTriage(j.projectId) : triages(j.projectId) < share(places(j.projectId))) && (maxConcurrency() === 1 || triages() < share(maxConcurrency()));

  const sorted = inOrder(queued);
  const of = (k: Kind) => sorted.filter((j) => kindOf(j) === k);
  const groups: [AgentJob[], (j: AgentJob) => boolean][] = [[of("finish"), () => true], [of("triage"), triageTurn], [of("new"), () => true], [of("triage"), () => true]];
  const out: AgentJob[] = [];
  const next = () => {
    for (const [jobs, fits] of groups)
      for (const j of jobs) {
        if (out.includes(j) || working.filter((w) => w.projectId === j.projectId).length >= places(j.projectId)) continue;
        if (fits(j) && start(j)) return j;
      }
  };
  while (working.length < maxConcurrency()) {
    const j = next();
    if (!j) break;
    out.push(j);
    working.push(j);
    lastKind.set(j.projectId, kindOf(j));
  }
  return out;
}

/* ---------------- What the user sees ---------------- */

export interface Queued {
  what: string; // kind of work, or why the PR came back
  ahead: number; // jobs of this project that go first, without Triage
  hold: "stopped" | "limit" | "retry" | null;
  until: number | null;
}
// Tasks whose next step waits in the queue, so that waiting does not look like nothing happening.
export function withQueue<T extends Task>(list: T[]): (T & { queue?: Queued })[] {
  if (!list.some((t) => t.autoState && t.autoState !== "closed")) return list;
  const now = Date.now();
  const limit = Number(getApp("usage_paused_until") ?? 0);
  const queued = inOrder(db.select().from(agentJobs).where(and(eq(agentJobs.status, "queued"), inArray(agentJobs.projectId, [...new Set(list.map((t) => t.projectId))]))).all().filter((j) => j.kind !== "ask" && j.kind !== "triage"));
  return list.map((t) => {
    const j = queued.find((x) => x.taskId === t.id);
    if (!j || !getAutomation(t.projectId)?.enabled) return t;
    const ahead = queued.filter((x) => x.projectId === t.projectId).indexOf(j);
    const hold = isPaused() ? "stopped" : limit > now ? "limit" : j.notBefore > now ? "retry" : null;
    return { ...t, queue: { what: j.payload.reason ?? j.kind, ahead, hold, until: hold === "limit" ? limit : hold === "retry" ? j.notBefore : null } };
  });
}
