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
import { holding, openThreads, positions, syncThreads, talkSize, threadsOf } from "./threads.ts";
import { activeJobs, cancelJobs, enqueue } from "./queue.ts";
import { coreAgent, endOfStage, getAgent, getAutomation, getProject, getTask, hasStaging, patchData, patchTask, setState, type AutoState } from "./store.ts";

// Reguły cyklu: co dzieje się z taskiem po zdarzeniach z GitHuba i wynikach agentów.

const CHECKS_GRACE_MS = Number(process.env.AGENT_BOARD_CHECKS_GRACE_MS ?? 40_000);
const CHECKS_WAIT_MS = 30 * 60_000; // after that the review starts without waiting for the checks
const HOUR = 3600_000;
// Reasons of rework that can go away on their own, without a new commit.
const CONFLICT = "conflict with the base branch";
const CHECKS = "failed checks";
const CLOSED = "closed";
export const REVIEW = "review remarks";
export const FEEDBACK = "owner's feedback";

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
  patchData(taskId, { feedback, problem: { reason, sha: task.prSha } });
  if (!owner) return void setState(taskId, "awaiting_human", `PR feedback: ${reason}`);
  if (owner.deletedAt) return void setState(taskId, "awaiting_human", "The PR needs changes, but its agent has been deleted");
  // Conflicts come from other people's merges, so they do not use up the agent's rounds.
  const counts = !byUser && reason !== CONFLICT;
  if (counts && task.rounds >= a.maxRounds) return void setState(taskId, "awaiting_human", `Reached the limit of ${a.maxRounds} rework rounds (${reason})${reason === REVIEW ? `. ${holdingOf(task).some((t) => t.messages.some((m) => m.by === "author")) ? "The agents did not agree" : "The review still has new remarks"}, so you decide: write what to do, or resolve the conversation on GitHub.\n\n${positions(holdingOf(task))}` : ""}`);
  patchTask(taskId, { rounds: byUser ? 0 : task.rounds + (counts ? 1 : 0) });
  if (!setState(taskId, "changes_requested")) return;
  const ok = enqueue({
    projectId: task.projectId,
    agentId: owner.id,
    kind: "rework",
    taskId,
    key: `rework:${taskId}:${task.prSha}:${reason}${byUser ? `:${Date.now()}` : reason === REVIEW ? `:${talkSize(task)}` : ""}`,
    payload: { feedback, reason },
  });
  if (!ok) setState(taskId, "awaiting_human", `The same problem came back for the same PR version (${reason})`);
}

/* ---------------- Pull requesty ---------------- */

// Labels of the PR and of the issue it came from.
const labelsOf = (task: Task, pr: string[] = task.autoData?.labels ?? []) => [...pr, ...((task.issueNumber && issueByNumber(task.projectId, task.issueNumber)?.labels) || [])];

// Open remarks that keep the PR from being ready. On the user's own PR only the blocking ones do.
export const holdingOf = (task: Task) => holding(task, labelsOf(task)).filter((t) => task.ownerAgentId || t.severity === "blocking");

// The same version again, but only for the agents whose remarks have got an answer.
export function continueReview(task: Task): void {
  const waiting = new Set(openThreads(task).map((t) => t.agentId));
  requestReviews(task, `:t${talkSize(task)}`, (id) => waiting.has(id));
}

export function requestReviews(task: Task, suffix = "", only: (agentId: string) => boolean = () => true): void {
  for (const ag of reviewersOf(task, labelsOf(task)).filter((x) => only(x.id))) {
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

function readyReason(task: Task): string {
  const left = openThreads(task).length;
  const text = `${gatesOf(task).length ? "PR ready — waiting for your merge" : "No agent has to approve this PR — merging is up to you"}${left ? `. Suggestions still open: ${left}` : ""}`;
  if (task.prChecks === "blocked") return `${text}. The checks did not run: ${task.autoData?.ciBlocked}`;
  return task.prChecks === "pending" ? `${text}. The checks are still running` : text;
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

  if (holdingOf(task).length) return requestChanges(taskId, "", REVIEW);
  // Reviews made before remarks had conversations.
  const blocking = threadsOf(task).length ? [] : gates.filter((j) => isBlockingReview(j.result));
  if (blocking.length) {
    const text = blocking.map((j) => `## ${getAgent(j.agentId)?.name}\n\n${formatReview(j.result)}`).join("\n\n");
    return requestChanges(taskId, text, REVIEW);
  }
  const a = getAutomation(task.projectId)!;
  if (task.ownerAgentId) {
    const cwd = getProject(task.projectId)!.repoPath;
    if ((await github.viewPr(cwd, a.repo!, task.prNumber!)).draft) await github.markReady(cwd, a.repo!, task.prNumber!);
  }
  // Approved: a later conflict or new version starts counting its rounds from zero.
  patchTask(taskId, { rounds: 0 });
  setState(taskId, "awaiting_merge", readyReason(getTask(taskId)!));
  await tryMerge(taskId);
}

export const isBlockingReview = (r: any) => r?.verdict === "request_changes" || (r?.findings ?? []).some((f: any) => f.severity === "blocking");
export const formatReview = (r: any) =>
  [r.summary, ...(r.findings ?? []).map((f: any) => `- **${phrases(r.summary)[f.severity === "blocking" ? "blocking" : "suggestion"]}**${f.file ? ` \`${f.file}${f.line ? `:${f.line}` : ""}\`` : ""}: ${f.comment}`)].join("\n");

// The PR waits for the user, but what it was waiting for has changed on GitHub.
function movedOn(task: Task, pr: github.GhPr, checks: github.Checks, newSha: boolean, talked: boolean): boolean {
  if (task.autoState !== "awaiting_human") return false;
  if (db.select().from(workspaces).where(and(eq(workspaces.taskId, task.id), eq(workspaces.takenOver, true))).get()) return false;
  const problem = task.autoData?.problem as { reason: string; sha: string } | null | undefined;
  if (newSha || problem?.reason === CLOSED || (talked && problem?.reason === REVIEW)) return true;
  if (problem?.sha !== pr.sha) return false;
  return (problem.reason === CHECKS && (checks === "success" || checks === "blocked")) || (problem.reason === CONFLICT && pr.mergeable);
}

// CI that could not start is tried again after 1, 2, 4 and then every 6 hours, or when the user resumes the task.
async function retryChecks(task: Task, pr: github.GhPr, now: boolean): Promise<void> {
  if (!task.ownerAgentId) return;
  const last = task.autoData?.ciRetry?.sha === pr.sha ? task.autoData.ciRetry : { sha: pr.sha, n: 0, at: Date.now() };
  const due = now || Date.now() - last.at >= Math.min(2 ** last.n, 6) * HOUR;
  patchData(task.id, { ciRetry: due ? { sha: pr.sha, n: last.n + 1, at: Date.now() } : last });
  if (due) await github.rerunFailed(getProject(task.projectId)!.repoPath, getAutomation(task.projectId)!.repo!, pr.failedChecks).catch((e) => console.warn(`[team] checks of PR #${pr.number}: ${e.message}`));
}

export async function onPrUpdate(taskId: string, pr: github.GhPr, byUser = false): Promise<void> {
  let task = getTask(taskId)!;
  if (pr.state === "merged") return onMerged(task);
  if (pr.state === "closed") {
    if (task.autoState === "closed" || (task.autoState === "awaiting_human" && task.autoData?.problem?.reason === CLOSED)) return;
    cancelJobs(eq(agentJobs.taskId, taskId), "PR closed");
    patchData(taskId, { problem: { reason: CLOSED, sha: pr.sha } });
    setState(taskId, "awaiting_human", "The PR was closed without merging");
    return;
  }
  if (task.autoData?.staleShas?.includes(pr.sha)) return;
  // Tuż po push GitHub może nie mieć jeszcze zarejestrowanych checków.
  if (pr.checks === "none" && Date.now() - (task.autoData?.pushedAt ?? 0) < CHECKS_GRACE_MS) return;
  const cwd = getProject(task.projectId)!.repoPath;
  const repo = getAutomation(task.projectId)!.repo!;
  const ciBlocked = pr.checks === "failure" ? await github.whyNotStarted(cwd, repo, pr.failedChecks) : null;
  const checks = ciBlocked ? "blocked" : pr.checks;
  const talked = await syncThreads(cwd, repo, taskId, (author) => isTrusted(task.projectId, author)).catch((e) => (console.warn(`[team] threads of PR #${pr.number}: ${e.message}`), false));
  task = getTask(taskId)!;
  if (task.autoData?.staleShas?.includes(pr.sha)) return; // the agent pushed a new version in the meantime
  const newSha = task.prSha !== pr.sha;
  const newChecks = task.prChecks !== checks;
  // A label added later brings in the agents it belongs to, also for a version that is already reviewed.
  const before = task.autoData?.labels ? reviewersOf(task, labelsOf(task)).map((x) => x.id) : null;
  const joined = !!before && reviewersOf(task, labelsOf(task, pr.labels)).some((x) => !before.includes(x.id));
  const back = movedOn(task, pr, checks, newSha, talked);
  const pending = task.autoData?.pending?.sha === pr.sha ? task.autoData.pending : { sha: pr.sha, since: Date.now() };
  patchData(taskId, { labels: pr.labels, ciBlocked, ...(checks === "pending" ? { pending } : {}) });
  patchTask(taskId, { prSha: pr.sha, prChecks: checks, prUrl: pr.url });
  if (back) {
    patchData(taskId, { problem: null });
    if (newSha || talked) patchTask(taskId, { rounds: 0 });
  }
  if (back || ((newSha || joined) && task.autoState === "awaiting_merge") || (joined && task.autoState === "awaiting_human" && !task.ownerAgentId)) setState(taskId, "reviewing");
  task = getTask(taskId)!;
  if (task.autoState !== "reviewing" && task.autoState !== "awaiting_merge") return;
  if (pr.conflicting) return requestChanges(taskId, `The PR conflicts with ${pr.base}. Merge origin/${pr.base} into your branch (merge, no rebase), resolve the conflicts and check that everything works.`, CONFLICT, byUser);
  if (checks === "failure") {
    const logs = task.ownerAgentId ? await github.failedLogs(cwd, repo, pr.failedChecks) : "";
    return requestChanges(taskId, `Failed checks: ${pr.failedChecks.map((c) => c.name).join(", ")}.\n${logs}`, CHECKS, byUser);
  }
  if (checks === "blocked") await retryChecks(task, pr, byUser);
  if (task.autoState === "awaiting_merge") {
    if (newChecks) setState(taskId, "awaiting_merge", readyReason(task));
    return;
  }
  if (checks === "pending" && Date.now() - pending.since < CHECKS_WAIT_MS) {
    if (!reviewJobs(task).length) patchTask(taskId, { waitReason: "The review starts when the checks finish" });
    return;
  }
  patchTask(taskId, { waitReason: null });
  // A review that failed or was cancelled earlier would otherwise block this version for good.
  const redo = byUser || (back && gatesOf(task).some((j) => j.status === "failed" || j.status === "cancelled"));
  if (back && talked && !newSha && holdingOf(task).length) continueReview(task);
  else requestReviews(task, redo ? `:r${Date.now()}` : "");
  await evaluateReviews(taskId);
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
  if (task.autoState === "awaiting_human" && task.mergedAt) return; // released, but the Tester needs the user's decision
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
  patchData(taskId, { threads: [] }); // they belong to the merged PR
  setState(taskId, "ready");
  startDevelopment(getTask(taskId)!, `The previous fix (already on the main branch) does not work on staging:\n${notes}`, `:v${failures + 1}`);
}

export const requestHuman = (taskId: string, reason: string) => setState(taskId, "awaiting_human", reason);
