import { and, eq, inArray, type SQL } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.ts";
import { agentJobs, type AgentJob } from "../db/schema.ts";
import { killRun } from "../agent/headlessRunner.ts";

export type JobKind = "triage" | "develop" | "rework" | "review" | "release" | "test" | "custom" | "ask";
export const ACTIVE = ["queued", "running", "publishing"];

export function enqueue(j: { projectId: string; agentId: string; kind: JobKind; key: string; taskId?: string | null; issueId?: string | null; workspaceId?: string | null; payload?: Record<string, any> }): boolean {
  return (
    db
      .insert(agentJobs)
      .values({
        id: nanoid(),
        projectId: j.projectId,
        agentId: j.agentId,
        kind: j.kind,
        dedupeKey: `${j.projectId}:${j.key}`,
        status: "queued",
        taskId: j.taskId ?? null,
        issueId: j.issueId ?? null,
        workspaceId: j.workspaceId ?? null,
        payload: j.payload ?? {},
        createdAt: Date.now(),
      })
      .onConflictDoNothing()
      .run().changes > 0
  );
}

export const patchJob = (id: string, set: Partial<AgentJob>) => db.update(agentJobs).set(set).where(eq(agentJobs.id, id)).run();
export const activeJobs = (where: SQL) => db.select().from(agentJobs).where(and(where, inArray(agentJobs.status, ACTIVE))).all();

export function cancelJobs(where: SQL, reason: string): void {
  for (const j of activeJobs(where)) {
    patchJob(j.id, { status: "cancelled", error: reason, finishedAt: Date.now() });
    killRun(j.id);
  }
}

// „Stop”: przerwane akcje wracają do kolejki i nie tracą próby. Publikacja (push, deploy) dobiega końca.
export function interruptRunning(where?: SQL): void {
  const st = eq(agentJobs.status, "running");
  for (const j of db.select().from(agentJobs).where(where ? and(where, st) : st).all()) {
    patchJob(j.id, { status: "queued", attempts: Math.max(0, j.attempts - 1), notBefore: 0 });
    killRun(j.id);
  }
}
