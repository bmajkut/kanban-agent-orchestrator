import { and, asc, desc, eq, isNull, ne } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.ts";
import { agentJobs, githubIssues, tasks, workspaces, type AgentJob, type GithubIssue, type Task } from "../db/schema.ts";
import * as gitSvc from "../git/gitService.ts";
import { agentRunner } from "../agent/agentRunner.ts";
import { isLocked } from "../agent/sessionLocks.ts";
import { archiveWorkspace, releaseAgentBranch } from "../services/workspaceService.ts";
import * as github from "./github.ts";
import { afterMergeAgents, reviewersOf } from "./labels.ts";
import { tryMerge } from "./merge.ts";
import { phrases } from "./phrases.ts";
import { activeJobs, cancelJobs, enqueue } from "./queue.ts";
import { coreAgent, endOfStage, getAgent, getAutomation, getProject, getTask, hasStaging, patchData, patchTask, setState, type AutoState } from "./store.ts";

// Reguły cyklu: co dzieje się z taskiem po zdarzeniach z GitHuba i wynikach agentów.

const CHECKS_GRACE_MS = Number(process.env.AGENT_BOARD_CHECKS_GRACE_MS ?? 40_000);

export const getIssue = (id: string) => db.select().from(githubIssues).where(eq(githubIssues.id, id)).get();
export const patchIssue = (id: string, set: Partial<GithubIssue>) => db.update(githubIssues).set(set).where(eq(githubIssues.id, id)).run();
export const issueByNumber = (projectId: string, n: number) =>
  db.select().from(githubIssues).where(and(eq(githubIssues.projectId, projectId), eq(githubIssues.number, n))).get();

export const isTrusted = (projectId: string, author: string) => {
  const a = getAutomation(projectId);
  const list = [a?.login ?? "", ...(a?.trustedAuthors ?? "").split(",")].map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.includes(author.toLowerCase());
};

// Aktywny task = powiązany i jeszcze nie zakończony.
export function activeTaskOf(issue: GithubIssue): Task | undefined {
  const t = issue.taskId ? getTask(issue.taskId) : undefined;
  return t && t.autoState !== "closed" ? t : undefined;
}

export function createTask(projectId: string, v: { title: string; description: string; priority?: string } & Partial<Task>): Task {
  const a = getAutomation(projectId)!;
  const id = nanoid();
  const stageId = a.stageTodo!;
  db.insert(tasks).values({ ...v, id, projectId, stageId, position: endOfStage(stageId) }).run();
  return getTask(id)!;
}

/* ---------------- Triage ---------------- */

export function requestTriage(issue: GithubIssue, why: string, hint?: string): boolean {
  const agent = coreAgent(issue.projectId, "triage");
  if (!agent || activeTaskOf(issue)) return false;
  if (activeJobs(eq(agentJobs.issueId, issue.id)).length) return false;
  const ok = enqueue({
    projectId: issue.projectId,
    agentId: agent.id,
    kind: "triage",
    issueId: issue.id,
    key: `triage:issue:${issue.number}:${why}`,
    payload: { hint: hint?.trim() || null, repeat: issue.triageStatus !== "none" },
  });
  if (ok) patchIssue(issue.id, { triageStatus: "queued" });
  return ok;
}

export function acceptIssue(issue: GithubIssue, triage: any | null, hint?: string | null): Task {
  const existing = activeTaskOf(issue);
  if (existing) return existing;
  const talk = issue.comments.filter((c) => isTrusted(issue.projectId, c.author) && !github.isFromKao(c.body)).map((c) => c.body.trim());
  const description = [
    issue.body.trim(),
    talk.length ? `## Agreed in comments\n\n${talk.join("\n\n---\n\n")}` : "",
    hint ? `## Owner's guidance\n\n${hint}` : "",
    triage?.plan ? `## Plan (Triage)\n\n${triage.plan}` : "",
    triage?.reason ? `## Reasoning (Triage)\n\n${triage.reason}` : "",
  ].filter(Boolean).join("\n\n");
  const task = createTask(issue.projectId, {
    title: issue.title,
    description,
    priority: triage?.priority ?? "medium",
    autoState: "ready",
    autoKind: "issue",
    issueNumber: issue.number,
    issueUrl: issue.url,
    ownerAgentId: coreAgent(issue.projectId, "developer")?.id ?? null,
    autoData: { type: triage?.type ?? null, size: triage?.size ?? null, triageReason: triage?.reason ?? null },
  });
  patchIssue(issue.id, { triageStatus: "accepted", taskId: task.id, triageReason: triage?.reason ?? "Requested by the user", triageResult: triage });
  startDevelopment(task);
  return task;
}

/* ---------------- Realizacja ---------------- */

export function startDevelopment(task: Task, feedback?: string, suffix = ""): boolean {
  if (!task.ownerAgentId) return false;
  return enqueue({ projectId: task.projectId, agentId: task.ownerAgentId, kind: "develop", taskId: task.id, key: `develop:${task.id}${suffix}`, payload: { feedback: feedback ?? null } });
}

export function requestChanges(taskId: string, feedback: string, reason: string, byUser = false): void {
  const task = getTask(taskId)!;
  const a = getAutomation(task.projectId)!;
  const owner = task.ownerAgentId ? getAgent(task.ownerAgentId) : undefined;
  patchData(taskId, { feedback });
  if (!owner) return void setState(taskId, "awaiting_human", `PR feedback: ${reason}`);
  if (owner.deletedAt) return void setState(taskId, "awaiting_human", "The PR needs changes, but its agent has been deleted");
  if (!byUser && task.rounds >= a.maxRounds) return void setState(taskId, "awaiting_human", `Reached the limit of ${a.maxRounds} rework rounds (${reason})`);
  patchTask(taskId, { rounds: byUser ? 0 : task.rounds + 1 });
  if (!setState(taskId, "changes_requested")) return;
  const ok = enqueue({
    projectId: task.projectId,
    agentId: owner.id,
    kind: "rework",
    taskId,
    key: `rework:${taskId}:${task.prSha}:${reason}${byUser ? `:${Date.now()}` : ""}`,
    payload: { feedback, reason },
  });
  if (!ok) setState(taskId, "awaiting_human", `The same problem came back for the same PR version (${reason})`);
}

/* ---------------- Pull requesty ---------------- */

// Labels of the PR and of the issue it came from.
const labelsOf = (task: Task, pr: string[] = task.autoData?.labels ?? []) => [...pr, ...((task.issueNumber && issueByNumber(task.projectId, task.issueNumber)?.labels) || [])];

export function requestReviews(task: Task, suffix = ""): void {
  for (const ag of reviewersOf(task, labelsOf(task))) {
    enqueue({
      projectId: task.projectId,
      agentId: ag.id,
      kind: ag.kind === "core" ? "review" : "custom",
      taskId: task.id,
      key: `review:${ag.id}:pr:${task.prNumber}:${task.prSha}${suffix}`,
      payload: { sha: task.prSha, pr: task.prNumber, gate: ag.kind === "core" || ag.blocking },
    });
  }
}

const reviewJobs = (task: Task) =>
  db.select().from(agentJobs).where(eq(agentJobs.taskId, task.id)).orderBy(asc(agentJobs.createdAt)).all().filter((j) => j.payload.sha === task.prSha);
// The latest review of the current version by each agent whose approval counts.
export function gatesOf(task: Task): AgentJob[] {
  const latest = new Map(reviewJobs(task).filter((j) => j.payload.gate).map((j) => [j.agentId, j]));
  return [...latest.values()].filter((j) => {
    const ag = getAgent(j.agentId);
    return ag && !ag.deletedAt && (ag.kind === "core" || (ag.enabled && ag.blocking));
  });
}

// Zbiorcza decyzja: czekamy na Reviewera i wszystkich włączonych agentów blokujących dla tego samego SHA.
export async function evaluateReviews(taskId: string): Promise<void> {
  const task = getTask(taskId);
  if (!task || task.autoState !== "reviewing" || !task.prSha) return;
  const asked = reviewJobs(task).length > 0;
  const gates = gatesOf(task);
  const due = reviewersOf(task, labelsOf(task));
  if (due.length && !asked) return; // reviews of this version have not been requested yet
  if (due.some((ag) => ag.kind === "core") && !gates.some((j) => j.kind === "review")) return;
  if (gates.some((j) => ["queued", "running", "publishing"].includes(j.status))) return;
  const failed = gates.find((j) => j.status !== "succeeded");
  if (failed) return void setState(taskId, "awaiting_human", `Review failed: ${failed.error ?? "agent error"}`);

  const blocking = gates.filter((j) => isBlockingReview(j.result));
  if (blocking.length) {
    const text = blocking.map((j) => `## ${getAgent(j.agentId)?.name}\n\n${formatReview(j.result)}`).join("\n\n");
    return requestChanges(taskId, text, "uwagi z review");
  }
  const a = getAutomation(task.projectId)!;
  if (task.ownerAgentId) {
    const cwd = getProject(task.projectId)!.repoPath;
    if ((await github.viewPr(cwd, a.repo!, task.prNumber!)).draft) await github.markReady(cwd, a.repo!, task.prNumber!);
  }
  setState(taskId, "awaiting_merge", gates.length ? "PR ready — waiting for your merge" : "No agent has to approve this PR — merging is up to you");
  await tryMerge(taskId);
}

export const isBlockingReview = (r: any) => r?.verdict === "request_changes" || (r?.findings ?? []).some((f: any) => f.severity === "blocking");
export const formatReview = (r: any) =>
  [r.summary, ...(r.findings ?? []).map((f: any) => `- **${phrases(r.summary)[f.severity === "blocking" ? "blocking" : "suggestion"]}**${f.file ? ` \`${f.file}${f.line ? `:${f.line}` : ""}\`` : ""}: ${f.comment}`)].join("\n");

export async function onPrUpdate(taskId: string, pr: github.GhPr): Promise<void> {
  let task = getTask(taskId)!;
  if (pr.state === "merged") return onMerged(task);
  if (pr.state === "closed") {
    if (task.autoState !== "awaiting_human" && task.autoState !== "closed") {
      cancelJobs(eq(agentJobs.taskId, taskId), "PR closed");
      setState(taskId, "awaiting_human", "The PR was closed without merging");
    }
    return;
  }
  if (task.autoData?.staleShas?.includes(pr.sha)) return;
  // Tuż po push GitHub może nie mieć jeszcze zarejestrowanych checków.
  if (pr.checks === "none" && Date.now() - (task.autoData?.pushedAt ?? 0) < CHECKS_GRACE_MS) return;
  const newSha = task.prSha !== pr.sha;
  // A label added later brings in the agents it belongs to, also for a version that is already reviewed.
  const before = task.autoData?.labels ? reviewersOf(task, labelsOf(task)).map((x) => x.id) : null;
  const joined = !!before && reviewersOf(task, labelsOf(task, pr.labels)).some((x) => !before.includes(x.id));
  patchData(taskId, { labels: pr.labels });
  patchTask(taskId, { prSha: pr.sha, prChecks: pr.checks, prUrl: pr.url });
  const st = task.autoState as AutoState;
  if ((newSha || joined) && (st === "awaiting_merge" || (st === "awaiting_human" && !task.ownerAgentId))) setState(taskId, "reviewing");
  task = getTask(taskId)!;
  if (task.autoState !== "reviewing" && task.autoState !== "awaiting_merge") return;
  if (pr.conflicting) return requestChanges(taskId, `The PR conflicts with ${pr.base}. Merge origin/${pr.base} into your branch (merge, no rebase), resolve the conflicts and check that everything works.`, "conflict with the base branch");
  if (pr.checks === "pending") return;
  if (pr.checks === "failure") {
    const a = getAutomation(task.projectId)!;
    const logs = task.ownerAgentId ? await github.failedLogs(getProject(task.projectId)!.repoPath, a.repo!, pr.failedChecks) : "";
    return requestChanges(taskId, `Failed checks: ${pr.failedChecks.map((c) => c.name).join(", ")}.\n${logs}`, "failed checks");
  }
  if (task.autoState === "reviewing") {
    requestReviews(task);
    await evaluateReviews(taskId);
  }
}

export function trackPr(projectId: string, pr: github.GhPr): Task {
  const existing = db.select().from(tasks).where(and(eq(tasks.projectId, projectId), eq(tasks.prNumber, pr.number))).get();
  if (existing) return existing;
  const t = createTask(projectId, {
    title: `PR #${pr.number}: ${pr.title}`,
    description: pr.body,
    autoState: "reviewing",
    autoKind: "pr",
    prNumber: pr.number,
    prUrl: pr.url,
    prSha: pr.sha,
    prChecks: pr.checks,
  });
  setState(t.id, "reviewing");
  return getTask(t.id)!;
}

async function onMerged(task: Task): Promise<void> {
  if (task.autoState === "merged" || task.autoState === "closed") return;
  cancelJobs(eq(agentJobs.taskId, task.id), "PR merged");
  patchTask(task.id, { mergedAt: Date.now() });
  if (!setState(task.id, "merged")) return;
  for (const ag of afterMergeAgents(task, labelsOf(task))) {
    if (ag.id === task.ownerAgentId) continue; // bez pętli po własnym PR
    enqueue({ projectId: task.projectId, agentId: ag.id, kind: "custom", key: `custom:${ag.id}:merge:${task.prNumber}`, payload: { pr: task.prNumber, title: task.title, sourceTaskId: task.id } });
  }
  await tidyWorkspaces(task.id, true);
  if (!hasStaging(getAutomation(task.projectId)!)) await deliver(task.id, null);
}

// Zmiana dostarczona: zamknij issue z komentarzem i zakończ task.
export async function deliver(taskId: string, version: string | null, notes = ""): Promise<void> {
  const t = getTask(taskId);
  if (!t || t.autoState === "closed") return;
  const a = getAutomation(t.projectId)!;
  if (t.issueNumber) {
    const cwd = getProject(t.projectId)!.repoPath;
    const p = phrases(notes || t.description);
    const body = version ? `${p.deliveredIn(version, t.prNumber)}${notes ? `\n\n${notes}` : ""}` : p.delivered(t.prNumber);
    await github.commentOnce(cwd, a.repo!, "issue", t.issueNumber, body, version ? "tester" : "kao", `deliver-${t.id}`, version ?? "merge");
    await github.closeIssue(cwd, a.repo!, t.issueNumber, "completed");
    markIssueClosed(t.projectId, t.issueNumber, "Delivered");
  }
  setState(taskId, "closed");
}

export function markIssueClosed(projectId: string, n: number, reason: string) {
  const i = issueByNumber(projectId, n);
  if (i) patchIssue(i.id, { state: "closed", triageStatus: "closed", triageReason: reason });
}

// Archiwizuje workspace'y agentów. Pomija żywe sesje i niezacommitowaną pracę.
export async function tidyWorkspaces(taskId: string, includeDev: boolean, onlyId?: string): Promise<void> {
  for (const w of db.select().from(workspaces).where(and(eq(workspaces.taskId, taskId), eq(workspaces.status, "active"))).all()) {
    if (!w.agentId || !w.worktreePath || (onlyId && w.id !== onlyId)) continue;
    const dev = w.agentAction === "develop";
    if ((dev && !includeDev) || w.takenOver || agentRunner.isAlive(w.id) || isLocked(w.id)) continue;
    if (dev && (await gitSvc.isDirty(w.worktreePath).catch(() => true))) continue;
    // Reviews, tests and releases leave nothing worth keeping in their folders.
    await archiveWorkspace(w.id, { force: !dev })
      .then(() => releaseAgentBranch(w.id))
      .catch((e) => console.warn(`[team] archiving ${w.id}: ${e.message}`));
  }
}

/* ---------------- Wydania ---------------- */

export const unreleased = (projectId: string) =>
  db.select().from(tasks).where(and(eq(tasks.projectId, projectId), eq(tasks.autoState, "merged"), isNull(tasks.releaseTaskId))).all();

// Staging zajęty: trwa wydanie, nieudane wdrożenie czeka na decyzję albo pracują agenci „po wdrożeniu”.
export function activeRelease(projectId: string): Task | undefined {
  return db
    .select()
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.autoKind, "release"), ne(tasks.autoState, "closed")))
    .orderBy(desc(tasks.createdAt))
    .all()
    .find((t) => t.autoData?.phase !== "done" || activeJobs(eq(agentJobs.taskId, t.id)).length > 0);
}

export async function createRelease(projectId: string): Promise<Task> {
  const a = getAutomation(projectId)!;
  const project = getProject(projectId)!;
  if (!hasStaging(a)) throw new Error("staging is not configured");
  await gitSvc.fetchOrigin(project.repoPath);
  const sha = await gitSvc.revParse(project.repoPath, `origin/${project.defaultBranch}`);
  if (activeRelease(projectId)) throw new Error("another release is in progress — staging is busy");
  const items = unreleased(projectId);
  if (!items.length) throw new Error("there are no merged changes to release");
  const t = createTask(projectId, {
    title: `Release (${items.length} ${items.length === 1 ? "change" : "changes"})`,
    description: items.map((i) => `- ${i.title}${i.issueNumber ? ` (#${i.issueNumber})` : ""} — PR #${i.prNumber}`).join("\n"),
    autoState: "releasing",
    autoKind: "release",
    autoData: { sha, items: items.map((i) => i.id), phase: "preparing" },
  });
  for (const i of items) patchTask(i.id, { releaseTaskId: t.id });
  setState(t.id, "releasing");
  requestRelease(t);
  return getTask(t.id)!;
}

export function requestRelease(t: Task, suffix = "") {
  const ag = coreAgent(t.projectId, "release")!;
  enqueue({ projectId: t.projectId, agentId: ag.id, kind: "release", taskId: t.id, key: `release:${t.id}${suffix}` });
}
export function requestTest(t: Task, suffix = "") {
  const ag = coreAgent(t.projectId, "tester")!;
  enqueue({ projectId: t.projectId, agentId: ag.id, kind: "test", taskId: t.id, key: `test:${t.id}${suffix}` });
}

export async function maybeRelease(projectId: string): Promise<void> {
  const a = getAutomation(projectId)!;
  if (!hasStaging(a) || !coreAgent(projectId, "release")?.enabled || activeRelease(projectId)) return;
  const items = unreleased(projectId);
  if (!items.length) return;
  const oldest = Math.min(...items.map((i) => i.mergedAt ?? Date.now()));
  if (items.length >= a.releaseMinPrs || Date.now() - oldest >= a.releaseMaxAgeH * 3600_000) await createRelease(projectId);
}

// Poprawka nie przeszła testu na stagingu: ten sam task wraca do realizacji na nowej gałęzi.
export function reopenAfterTest(taskId: string, notes: string): void {
  const t = getTask(taskId)!;
  const failures = (t.autoData?.verifyFailures ?? 0) + 1;
  patchData(taskId, { verifyFailures: failures, feedback: notes, devWorkspaceId: null });
  if (failures >= 2 || !t.ownerAgentId) {
    patchTask(taskId, { prNumber: null, prSha: null, prChecks: null, mergedAt: null, releaseTaskId: null });
    return void setState(taskId, "awaiting_human", `The fix does not work on staging: ${notes}`);
  }
  patchTask(taskId, { prNumber: null, prUrl: null, prSha: null, prChecks: null, rounds: 0, mergedAt: null, releaseTaskId: null });
  setState(taskId, "ready");
  startDevelopment(getTask(taskId)!, `The previous fix (already on the main branch) does not work on staging:\n${notes}`, `:v${failures + 1}`);
}

export const requestHuman = (taskId: string, reason: string) => setState(taskId, "awaiting_human", reason);
