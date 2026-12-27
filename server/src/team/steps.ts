import { and, asc, eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { agentJobSteps, agentJobs, type AgentJob } from "../db/schema.ts";
import * as cycle from "./cycle.ts";
import { getAgent, getTask } from "./store.ts";

// Readable course of an agent's action: the agent's own words plus every tool call as one step.
export type StepEvent =
  | { type: "text"; text: string }
  | { type: "tool"; id: string; tool: string; title: string; detail: string }
  | { type: "result"; id: string; output: string; failed: boolean };

const MAX_DETAIL = 8_000;
const MAX_OUTPUT = 20_000;
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n… (${s.length - n} more characters)` : s);
const oneLine = (s: string, n = 120) => {
  const l = s.trim().split("\n")[0];
  return l.length > n || s.trim().includes("\n") ? `${l.slice(0, n)}…` : l;
};

function describe(name: string, i: any, cwd: string): { title: string; detail: string } {
  const path = String(i?.file_path ?? i?.notebook_path ?? i?.path ?? "").replace(`${cwd}/`, "");
  const rest = JSON.stringify(i ?? {}, null, 2);
  switch (name) {
    case "Read":
      return { title: `Read ${path}`, detail: "" };
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return { title: `Edited ${path}`, detail: i?.old_string !== undefined ? `${String(i.old_string).replace(/^/gm, "- ")}\n${String(i.new_string).replace(/^/gm, "+ ")}` : rest };
    case "Write":
      return { title: `Wrote ${path}`, detail: String(i?.content ?? "") };
    case "Grep":
    case "Glob":
      return { title: `Searched for ${oneLine(String(i?.pattern ?? ""), 80)}${path ? ` in ${path}` : ""}`, detail: "" };
    case "Bash":
      return { title: i?.description || oneLine(String(i?.command ?? "")), detail: String(i?.command ?? "") };
    case "WebSearch":
      return { title: `Searched the web: ${i?.query ?? ""}`, detail: "" };
    case "WebFetch":
      return { title: `Opened ${i?.url ?? "a page"}`, detail: rest };
  }
  const mcp = name.match(/^mcp__(.+?)__(.+)$/);
  return { title: mcp ? `Used ${mcp[1]}: ${mcp[2].replace(/[-_]/g, " ")}` : `Used ${name}`, detail: rest };
}

// Translates one stream-json event. Steps of nested agents are skipped; the final result is shown from the job.
export function parseSteps(ev: any, cwd = ""): StepEvent[] {
  if (ev.parent_tool_use_id || !Array.isArray(ev.message?.content)) return [];
  const out: StepEvent[] = [];
  for (const c of ev.message.content) {
    if (ev.type === "assistant" && c.type === "text" && c.text.trim()) out.push({ type: "text", text: c.text.trim() });
    if (ev.type === "assistant" && c.type === "tool_use" && c.name !== "StructuredOutput") out.push({ type: "tool", id: c.id, tool: c.name, ...describe(c.name, c.input, cwd) });
    if (ev.type === "user" && c.type === "tool_result") {
      const output = typeof c.content === "string" ? c.content : (c.content ?? []).map((x: any) => x.text ?? "").join("\n");
      out.push({ type: "result", id: c.tool_use_id, output, failed: !!c.is_error });
    }
  }
  return out;
}

export function saveSteps(jobId: string, events: StepEvent[]): void {
  const at = Date.now();
  for (const e of events) {
    if (e.type === "text") db.insert(agentJobSteps).values({ jobId, kind: "text", title: cut(e.text, MAX_DETAIL), at }).run();
    else if (e.type === "tool") db.insert(agentJobSteps).values({ jobId, kind: "tool", toolId: e.id, tool: e.tool, title: e.title, detail: cut(e.detail, MAX_DETAIL), at }).run();
    else
      db.update(agentJobSteps)
        .set({ output: cut(e.output, MAX_OUTPUT), failed: e.failed, finishedAt: at })
        .where(and(eq(agentJobSteps.jobId, jobId), eq(agentJobSteps.toolId, e.id)))
        .run();
  }
}
export const noteStep = (jobId: string, kind: "attempt" | "error", title: string) => void db.insert(agentJobSteps).values({ jobId, kind, title, at: Date.now() }).run();

// Without commands' content and output — those are fetched when a step is opened.
export function activity(job: AgentJob) {
  const task = job.taskId ? getTask(job.taskId) : undefined;
  const issue = task?.issueNumber ? cycle.issueByNumber(job.projectId, task.issueNumber) : undefined;
  const steps = db.select().from(agentJobSteps).where(eq(agentJobSteps.jobId, job.id)).orderBy(asc(agentJobSteps.id)).all();
  return {
    id: job.id, kind: job.kind, status: job.status, error: job.error, attempts: job.attempts, result: job.result,
    createdAt: job.createdAt, startedAt: job.startedAt, finishedAt: job.finishedAt,
    agentName: getAgent(job.agentId)?.name ?? "Agent",
    plan: job.kind === "develop" ? ((issue?.triageResult?.plan as string | undefined) ?? null) : null,
    question: job.kind === "ask" ? (job.payload.question as string) : null,
    steps: steps.map(({ detail, output, jobId: _, toolId: __, ...s }) => ({ ...s, more: !!(detail || output) })),
  };
}
export const workspaceActivity = (workspaceId: string) =>
  db.select().from(agentJobs).where(eq(agentJobs.workspaceId, workspaceId)).orderBy(asc(agentJobs.createdAt)).all().map(activity);
export const getStep = (id: number) => db.select().from(agentJobSteps).where(eq(agentJobSteps.id, id)).get();
