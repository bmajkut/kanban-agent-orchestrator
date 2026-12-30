import type { Agent, AgentJob, Task } from "../db/schema.ts";
import * as github from "./github.ts";
import { reviewersOf } from "./labels.ts";
import { phrases } from "./phrases.ts";
import { getTask, patchData } from "./store.ts";

// Review remarks as conversations: a remark, the author's answer, the reviewer's verdict on the answer.
// The task keeps them in autoData.threads; every message is also published in a thread on the PR.

export interface Message {
  by: "reviewer" | "author" | "owner";
  text: string;
  verdict?: "fixed" | "declined" | "resolved" | "open";
  sha?: string;
  jobId?: string;
  ghId?: number;
  at: number;
}
export interface Thread {
  n: number;
  agentId: string;
  agent: string;
  severity: "blocking" | "suggestion";
  file?: string;
  line?: number;
  status: "open" | "resolved";
  byOwner?: boolean; // resolved by the user on GitHub
  sha: string;
  ghId?: number; // the first comment of the thread
  messages: Message[];
}

export const threadsOf = (task: Task | undefined): Thread[] => task?.autoData?.threads ?? [];
export const openThreads = (task: Task | undefined): Thread[] => threadsOf(task).filter((t) => t.status === "open");
export const awaitsAuthor = (t: Thread) => t.status === "open" && t.messages.at(-1)!.by !== "author";
// Changes with every message: a new round of the conversation about the same version is new work.
export const talkSize = (task: Task) => threadsOf(task).reduce((n, t) => n + t.messages.length, 0);

// Open remarks of the agents whose approval counts. A removed or switched-off agent does not hold the PR.
export function holding(task: Task, labels: string[]): Thread[] {
  const gate = new Set(reviewersOf(task, labels).filter((a) => a.kind === "core" || a.blocking).map((a) => a.id));
  return openThreads(task).filter((t) => gate.has(t.agentId));
}

function edit(taskId: string, fn: (threads: Thread[]) => void): void {
  const threads = structuredClone(threadsOf(getTask(taskId)));
  fn(threads);
  patchData(taskId, { threads });
}

/* ---------------- Text for agents and the user ---------------- */

const place = (t: Thread) => (t.file ? ` (${t.file}${t.line ? `:${t.line}` : ""})` : "");
const WHO = { reviewer: "Reviewer", author: "Author", owner: "Owner" };
const VERDICT = { fixed: " [fixed]", declined: " [not changing]", resolved: " [accepted]", open: " [still open]" };
const say = (m: Message, max = Infinity) => `${WHO[m.by]}${m.verdict ? VERDICT[m.verdict] : ""}: ${m.text.length > max ? `${m.text.slice(0, max)}…` : m.text}`;

export const describe = (threads: Thread[]) =>
  threads.map((t) => `### Remark ${t.n} from ${t.agent}, ${t.severity}${place(t)}\n${t.messages.map((m) => say(m)).join("\n\n")}`).join("\n\n");

// Both positions, for the user who has to settle a dispute.
export const positions = (threads: Thread[]) =>
  threads
    .map((t) => {
      const last = (by: Message["by"]) => t.messages.filter((m) => m.by === by).at(-1);
      return `Remark ${t.n}${place(t)}\n${[last("reviewer"), last("author")].filter((m) => !!m).map((m) => say(m, 400)).join("\n")}`;
    })
    .join("\n\n");

/* ---------------- Results of agents ---------------- */

// Which remarks the agent was asked about but left without an answer.
export function unanswered(job: AgentJob, r: any): number[] {
  if (job.kind !== "review" && ["blocked", "not_reproducible"].includes(r?.status)) return [];
  const given = (job.payload.sha ? r?.threads : r?.replies) ?? [];
  const open = new Set(openThreads(job.taskId ? getTask(job.taskId) : undefined).map((t) => t.n));
  return ((job.payload.remarks as number[] | undefined) ?? []).filter((n) => open.has(n) && !given.some((x: any) => x.id === n && String(x.comment ?? "").trim()));
}

// Both records can be repeated for the same job without adding anything twice.
export function recordReview(taskId: string, job: AgentJob, agent: Agent, r: any): void {
  edit(taskId, (threads) => {
    const at = Date.now();
    if (threads.some((t) => t.messages.some((m) => m.jobId === job.id))) return;
    for (const v of r.threads ?? []) {
      const t = threads.find((x) => x.n === v.id && x.agentId === agent.id && x.status === "open");
      if (!t) continue;
      t.messages.push({ by: "reviewer", text: v.comment, verdict: v.resolved ? "resolved" : "open", sha: job.payload.sha, jobId: job.id, at });
      if (v.resolved) t.status = "resolved";
    }
    let found = (r.findings ?? []) as any[];
    // "Changes requested" always has to leave something the author can answer.
    if (r.verdict === "request_changes" && !found.some((f) => f.severity === "blocking") && !threads.some((t) => t.agentId === agent.id && t.status === "open"))
      found = found.length ? found.map((f) => ({ ...f, severity: "blocking" })) : [{ severity: "blocking", comment: r.summary }];
    for (const f of found)
      threads.push({
        n: threads.length + 1,
        agentId: agent.id,
        agent: agent.name,
        severity: f.severity === "blocking" ? "blocking" : "suggestion",
        file: f.file || undefined,
        line: f.line > 0 ? f.line : undefined,
        status: "open",
        sha: job.payload.sha,
        messages: [{ by: "reviewer", text: f.comment, jobId: job.id, at }],
      });
  });
}

export function recordReplies(taskId: string, job: AgentJob, r: any, sha: string): void {
  edit(taskId, (threads) => {
    for (const v of r.replies ?? []) {
      const t = threads.find((x) => x.n === v.id && x.status === "open");
      if (!t || !job.payload.remarks?.includes(t.n) || t.messages.some((m) => m.jobId === job.id)) continue;
      t.messages.push({ by: "author", text: v.comment, verdict: v.action === "declined" ? "declined" : "fixed", sha, jobId: job.id, at: Date.now() });
    }
  });
}

// The user's decision given in KAO: both agents have to see it in every open conversation.
export const ownerSays = (taskId: string, text: string) => {
  if (openThreads(getTask(taskId)).length) edit(taskId, (threads) => threads.filter((t) => t.status === "open").forEach((t) => t.messages.push({ by: "owner", text, at: Date.now() })));
};

/* ---------------- GitHub ---------------- */

// Publishes what the job said. Safe to repeat: each message is looked up by its marker first.
export async function publishThreads(cwd: string, repo: string, taskId: string, job: AgentJob, agent: Agent): Promise<void> {
  const task = getTask(taskId)!;
  const mine = threadsOf(task).filter((t) => t.messages.some((m) => m.jobId === job.id));
  if (!mine.length) return;
  const remote = await github.reviewThreads(cwd, repo, task.prNumber!);
  for (const t of mine) {
    const i = t.messages.findIndex((m) => m.jobId === job.id);
    const m = t.messages[i];
    const p = phrases(m.text);
    const part = `r${t.n}`;
    const has = (x: github.GhThread) => x.comments.some((c) => c.body.includes(github.jobMarker(job.id, part)));
    if (i === 0) {
      const head = `**${agent.name} · ${p[t.severity]}**`;
      const ghId = remote.find(has)?.comments[0].id ?? (await github.openThread(cwd, repo, task.prNumber!, { sha: t.sha, file: t.file, line: t.line, body: `${head}\n\n${m.text}`, role: agent.role, jobId: job.id, part }));
      edit(taskId, (all) => void (all.find((x) => x.n === t.n)!.ghId = ghId));
      continue;
    }
    const there = remote.find((x) => x.comments[0]?.id === t.ghId);
    if (!there) continue; // deleted on GitHub; KAO still has the conversation
    const title = m.verdict === "fixed" ? p.fixedIn(m.sha!.slice(0, 7)) : m.verdict === "declined" ? p.declined : m.verdict === "resolved" ? p.accepted : p.stillOpen;
    if (!has(there)) await github.replyToThread(cwd, repo, task.prNumber!, t.ghId!, `**${agent.name} · ${title}**\n\n${m.text}`, agent.role, job.id, part);
    if (m.verdict === "resolved" && !there.resolved) await github.resolveThread(cwd, there.id);
  }
}

// What the user did in the threads on GitHub: a resolved conversation is settled, a comment is another voice in it.
export async function syncThreads(cwd: string, repo: string, taskId: string, trusted: (author: string) => boolean): Promise<boolean> {
  const task = getTask(taskId)!;
  if (!openThreads(task).some((t) => t.ghId)) return false;
  const remote = await github.reviewThreads(cwd, repo, task.prNumber!);
  let changed = false;
  edit(taskId, (threads) => {
    for (const t of threads) {
      const there = t.status === "open" && t.ghId ? remote.find((x) => x.comments[0]?.id === t.ghId) : undefined;
      if (!there) continue;
      for (const c of there.comments) {
        if (github.isFromKao(c.body) || !trusted(c.author) || t.messages.some((m) => m.ghId === c.id)) continue;
        t.messages.push({ by: "owner", text: c.body.trim(), ghId: c.id, at: Date.now() });
        changed = true;
      }
      if (there.resolved) {
        Object.assign(t, { status: "resolved", byOwner: true });
        changed = true;
      }
    }
  });
  return changed;
}

