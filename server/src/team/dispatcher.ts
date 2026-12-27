import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.ts";
import { agentJobs, agents, githubIssues, projectAutomation, tasks, workspaces, type Agent, type AgentJob, type Automation, type Project, type Task, type Workspace } from "../db/schema.ts";
import { YOLO, WORKTREES_SUBDIR } from "../config.ts";
import * as gitSvc from "../git/gitService.ts";
import { agentRunner } from "../agent/agentRunner.ts";
import { killAllNow, killOrphan, runHeadless } from "../agent/headlessRunner.ts";
import { isLocked } from "../agent/sessionLocks.ts";
import { createAgentWorkspace, getWs, resumeWorkspace } from "../services/workspaceService.ts";
import * as github from "./github.ts";
import { buildPrompt, external, lastDue, schemaFor } from "./roles.ts";
import { cancelJobs, enqueue, patchJob } from "./queue.ts";
import { appendLog, customAgents, getAgent, getApp, getAutomation, getJob, getProject, getTask, hasStaging, isPaused, maxConcurrency, patchData, patchTask, setApp, setState } from "./store.ts";
import * as cycle from "./cycle.ts";
import { syncSoon } from "./monitor.ts";

const MAX_ATTEMPTS = 3; // pierwsza próba + 2 ponowienia
const MAX_PUBLISH = 5;
const MAX_INLINE_DIFF = 120_000;
const inflight = new Set<string>();
let shuttingDown = false;
let active = false;
export const isActiveInstance = () => active;

interface Prepared {
  cwd: string;
  prompt: string;
  workspace?: Workspace;
}
interface Ctx {
  job: AgentJob;
  agent: Agent;
  project: Project;
  auto: Automation;
}
// Problem, którego ponowienie nie rozwiąże — od razu do użytkownika.
class NeedsHuman extends Error {}

/* ---------------- Wybór pracy ---------------- */

export function blockedReason(agent: Agent, auto: Automation | undefined): string | null {
  if (!agent.enabled) return "agent wyłączony";
  if (agent.permissions === "full" && !YOLO) return "wymaga trybu YOLO (AGENT_BOARD_YOLO)";
  if ((agent.role === "release" || agent.role === "tester") && auto && !hasStaging(auto)) return "brak konfiguracji stagingu";
  return null;
}

const PRIO: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

export function pickJobs(now = Date.now()): AgentJob[] {
  if (isPaused()) return [];
  if (Number(getApp("usage_paused_until") ?? 0) > now) return [];
  let free = maxConcurrency() - db.select().from(agentJobs).where(eq(agentJobs.status, "running")).all().length;
  if (free <= 0) return [];
  const queued = db.select().from(agentJobs).where(eq(agentJobs.status, "queued")).all().filter((j) => j.notBefore <= now && !inflight.has(j.id));
  const rank = (j: AgentJob) => (j.kind === "develop" ? 10 + (PRIO[(j.taskId && getTask(j.taskId)?.priority) || "medium"] ?? 2) : 0);
  queued.sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt);

  const out: AgentJob[] = [];
  const starting = new Map<string, number>();
  const busyWs = new Set<string>();
  for (const j of queued) {
    if (free <= 0) break;
    const auto = getAutomation(j.projectId);
    const agent = getAgent(j.agentId);
    if (!auto?.enabled || !agent || agent.deletedAt || blockedReason(agent, auto)) continue;
    const wsId = j.workspaceId ?? ((j.kind === "develop" || j.kind === "rework") && j.taskId ? getTask(j.taskId)?.autoData?.devWorkspaceId : null);
    if (wsId && (isLocked(wsId) || agentRunner.isAlive(wsId) || busyWs.has(wsId))) continue;
    if (j.kind === "develop") {
      const open = db.select().from(tasks).where(and(eq(tasks.projectId, j.projectId), inArray(tasks.autoState, ["developing", "reviewing", "changes_requested", "awaiting_merge"]))).all();
      const n = open.filter((t) => t.ownerAgentId && t.id !== j.taskId).length + (starting.get(j.projectId) ?? 0);
      if (n >= auto.maxOpenPrs) continue;
      starting.set(j.projectId, (starting.get(j.projectId) ?? 0) + 1);
    }
    if (wsId) busyWs.add(wsId);
    out.push(j);
    free--;
  }
  return out;
}

/* ---------------- Przygotowanie akcji ---------------- */

const tmpPath = (p: Project, jobId: string) => join(p.repoPath, WORKTREES_SUBDIR, `kao-tmp-${jobId.replace(/[^a-zA-Z0-9]/g, "x")}`);
const originRef = (p: Project) => `origin/${p.defaultBranch}`;

async function tempWorktree(c: Ctx): Promise<string> {
  const path = tmpPath(c.project, c.job.id);
  if (existsSync(path)) await gitSvc.worktreeRemove(c.project.repoPath, path);
  await gitSvc.fetchOrigin(c.project.repoPath);
  await gitSvc.worktreeAddDetached(c.project.repoPath, path, originRef(c.project));
  return path;
}

async function agentWorkspace(c: Ctx, taskId: string, action: string, name: string, branch: string, ref: string, baseBranch: string): Promise<Workspace> {
  if (c.job.workspaceId) {
    const w = db.select().from(workspaces).where(eq(workspaces.id, c.job.workspaceId)).get();
    if (w) return w.status === "archived" ? resumeWorkspace(w.id) : w;
  }
  const w = await createAgentWorkspace(taskId, { agentId: c.agent.id, action, name, branch, ref, baseBranch });
  patchJob(c.job.id, { workspaceId: w.id });
  return w;
}

const issueText = (title: string, body: string) => external("zgloszenie", `${title}\n\n${body}`);
const openIssuesList = (projectId: string, except?: number) =>
  db.select().from(githubIssues).where(and(eq(githubIssues.projectId, projectId), eq(githubIssues.state, "open"))).all()
    .filter((i) => i.number !== except)
    .map((i) => `#${i.number} ${i.title}`)
    .join("\n") || "(brak)";

async function prepare(c: Ctx): Promise<Prepared> {
  const { job, agent, project, auto } = c;
  const repo = project.repoPath;
  switch (job.kind) {
    case "triage": {
      const row = cycle.getIssue(job.issueId!)!;
      const fresh = await github.viewIssue(repo, auto.repo!, row.number);
      const comments = fresh.comments.filter((x) => cycle.isTrusted(project.id, x.author));
      const last = comments.filter((x) => !github.isFromKao(x.body)).at(-1)?.id ?? null;
      cycle.patchIssue(row.id, { title: fresh.title, body: fresh.body, comments: fresh.comments, lastUserCommentId: last });
      patchJob(job.id, { payload: { ...job.payload, seenCommentId: last } });
      const talk = comments.map((x) => `[id: ${x.id}] ${github.isFromKao(x.body) ? "KAO (agent)" : `właściciel (${x.author})`}, ${x.createdAt}:\n${x.body}`).join("\n\n");
      return {
        cwd: await tempWorktree(c),
        prompt: `Oceń issue #${row.number}.${job.payload.repeat ? " To ponowna ocena: uwzględnij nowe komentarze." : ""}

${issueText(fresh.title, fresh.body)}

## Rozmowa
${talk ? external("komentarze", talk) : "(brak komentarzy)"}
${job.payload.hint ? `\n## Wskazówka właściciela przekazana w KAO (traktuj jak jego zgodę; approval_comment_id="kao")\n${job.payload.hint}\n` : ""}
## Pozostałe otwarte issues
${external("issues", openIssuesList(project.id, row.number))}`,
      };
    }

    case "develop":
    case "rework": {
      const task = getTask(job.taskId!)!;
      const feedback = job.payload.feedback as string | null;
      await gitSvc.fetchOrigin(repo);
      let ws: Workspace | undefined;
      const devId = task.autoData?.devWorkspaceId as string | undefined;
      if (devId) ws = db.select().from(workspaces).where(eq(workspaces.id, devId)).get();
      if (ws?.status === "archived") ws = await resumeWorkspace(ws.id);
      if (!ws) {
        if (job.kind === "rework") throw new NeedsHuman("nie ma już workspace'a, w którym powstał ten PR");
        const name = task.issueNumber ? `#${task.issueNumber} ${task.title}` : task.title;
        ws = await agentWorkspace(c, task.id, "develop", name, `kao/${task.issueNumber ? `issue-${task.issueNumber}-` : ""}${gitSvc.slugify(task.title)}`, originRef(project), originRef(project));
        patchData(task.id, { devWorkspaceId: ws.id });
      }
      patchJob(job.id, { workspaceId: ws.id });
      patchJob(job.id, { payload: { ...job.payload, startSha: job.payload.startSha ?? (await gitSvc.revParse(ws.worktreePath!, "HEAD")) } });
      if (job.kind === "develop") setState(task.id, "developing");
      const head = job.kind === "rework" ? `PR #${task.prNumber} wymaga poprawek. Popraw kod i zacommituj zmiany.` : "Zrealizuj poniższe zadanie.";
      return {
        cwd: ws.worktreePath!,
        workspace: ws,
        prompt: `${head}
Gałąź bazowa: ${originRef(project)} (już pobrana).${agent.kind === "core" ? `\nTyp zadania: ${task.autoData?.type ?? "nieokreślony"}.` : ""}

${issueText(task.title, task.description)}
${feedback ? `\n## Do uwzględnienia\n${external("uwagi", feedback)}` : ""}`,
      };
    }

    case "review":
      return prepareReview(c);

    case "release": {
      const task = getTask(job.taskId!)!;
      const { sha } = task.autoData as { sha: string };
      await gitSvc.fetchOrigin(repo);
      const ws = await agentWorkspace(c, task.id, "release", task.title, `kao/release-${sha.slice(0, 7)}`, sha, sha);
      const tags = (await gitSvc.git(repo, ["tag", "--sort=-creatordate"])).split("\n").slice(0, 15).join("\n");
      return {
        cwd: ws.worktreePath!,
        workspace: ws,
        prompt: `Przygotuj wydanie z commita ${sha}: ustal wersję i napisz changelog.\n\n## Ostatnie tagi\n${tags.trim() || "(brak — to pierwsze wydanie)"}\n\n## Zmiany w wydaniu\n${external("zmiany", task.description)}`,
      };
    }

    case "test": {
      const task = getTask(job.taskId!)!;
      const d = task.autoData!;
      const items = (d.items as string[]).map(getTask).filter((t): t is Task => !!t);
      const ws = await agentWorkspace(c, task.id, "test", `Testy ${d.version}`, `kao/test-${d.sha.slice(0, 7)}`, d.sha, d.sha);
      return {
        cwd: ws.worktreePath!,
        workspace: ws,
        prompt: `Przetestuj wersję ${d.version} na stagingu: ${auto.stagingUrl}
Katalog roboczy zawiera kod tej wersji (tylko do wglądu).

## Changelog
${external("changelog", d.changelog)}

## Uwagi do testów
${external("uwagi", d.testerNotes || "(brak)")}

## Issues zawarte w wydaniu — podaj wynik dla każdego
${items.filter((t) => t.issueNumber).map((t) => `### #${t.issueNumber} ${t.title}\n${external("zgloszenie", t.description.slice(0, 4000))}`).join("\n\n") || "(brak)"}

## Pozostałe otwarte issues (nie zgłaszaj ich ponownie)
${external("issues", openIssuesList(project.id))}`,
      };
    }

    default: {
      const trig = agent.trigger;
      const note = job.payload.hint ? `\n\n## Wskazówka właściciela\n${job.payload.hint}` : "";
      if (job.payload.sha && job.payload.pr) {
        const r = await prepareReview(c);
        return { ...r, prompt: r.prompt + note };
      }
      if (job.taskId && getTask(job.taskId)?.autoKind === "release") {
        const t = getTask(job.taskId)!;
        const d = t.autoData!;
        const ws = await agentWorkspace(c, t.id, "custom", `${agent.name} ${d.version}`, `kao/${gitSvc.slugify(agent.name)}-${d.sha.slice(0, 7)}`, d.sha, d.sha);
        return { cwd: ws.worktreePath!, workspace: ws, prompt: `Wersja ${d.version} jest wdrożona na staging: ${auto.stagingUrl}\n\n## Changelog\n${external("changelog", d.changelog)}\n\n## Otwarte issues\n${external("issues", openIssuesList(project.id))}` };
      }
      const what = trig === "merged" && job.payload.pr ? `Zmergowano PR #${job.payload.pr}: ${external("pr", job.payload.title ?? "")}\nZmiany są już na gałęzi głównej (${originRef(project)}); obejrzyj je w historii git lub w kodzie.` : "Wykonaj swoje zadanie na aktualnej gałęzi głównej projektu.";
      const context = `${what}${note}\n\n## Otwarte issues\n${external("issues", openIssuesList(project.id))}`;
      if (agent.output !== "pull_request") return { cwd: await tempWorktree(c), prompt: context };
      // Wynikiem ma być PR — akcja dostaje własny task i workspace.
      let taskId = job.payload.ownTaskId as string | undefined;
      if (!taskId || !getTask(taskId)) {
        const t = cycle.createTask(project.id, { title: `${agent.name}${job.payload.pr ? ` po PR #${job.payload.pr}` : ` ${new Date().toISOString().slice(0, 10)}`}`, description: agent.instruction, autoState: "ready", autoKind: "custom", ownerAgentId: agent.id, autoData: {} });
        taskId = t.id;
        patchJob(job.id, { taskId, payload: { ...job.payload, ownTaskId: taskId } });
      }
      await gitSvc.fetchOrigin(repo);
      const t = getTask(taskId)!;
      const ws = await agentWorkspace(c, taskId, "develop", t.title, `kao/${gitSvc.slugify(t.title)}`, originRef(project), originRef(project));
      const cur = getJob(job.id)!;
      patchJob(job.id, { payload: { ...cur.payload, startSha: cur.payload.startSha ?? (await gitSvc.revParse(ws.worktreePath!, "HEAD")) } });
      patchData(taskId, { devWorkspaceId: ws.id });
      setState(taskId, "developing");
      return { cwd: ws.worktreePath!, workspace: ws, prompt: context };
    }
  }
}

async function prepareReview(c: Ctx): Promise<Prepared> {
  const { job, agent, project } = c;
  const repo = project.repoPath;
  const task = getTask(job.taskId!)!;
  const { sha, pr } = job.payload as { sha: string; pr: number };
  await gitSvc.fetchOrigin(repo);
  await gitSvc.fetchOrigin(repo, `pull/${pr}/head`);
  const base = (await gitSvc.git(repo, ["merge-base", originRef(project), sha])).trim();
  const ws = await agentWorkspace(c, task.id, "review", `${agent.name} PR #${pr}`, `kao/${gitSvc.slugify(agent.name)}-${pr}-${sha.slice(0, 7)}`, sha, base);
  let diff = await gitSvc.git(repo, ["diff", "--no-color", base, sha]);
  if (diff.length > MAX_INLINE_DIFF) {
    mkdirSync(join(ws.worktreePath!, ".kao"), { recursive: true });
    writeFileSync(join(ws.worktreePath!, ".kao", "diff.patch"), diff);
    diff = "(diff jest duży — pełna treść w pliku .kao/diff.patch)";
  }
  const stat = await gitSvc.git(repo, ["diff", "--stat", base, sha]);
  return {
    cwd: ws.worktreePath!,
    workspace: ws,
    prompt: `Sprawdź PR #${pr} w wersji ${sha}.
Wynik checków: ${task.prChecks ?? "brak"}.

${issueText(task.title, task.description)}
${task.rounds > 0 && task.autoData?.feedback ? `\n## Uwagi z poprzedniej rundy (sprawdź, czy zostały uwzględnione)\n${external("uwagi", task.autoData.feedback)}\n` : ""}
## Zmienione pliki
${external("pliki", stat)}

## Diff
${external("diff", diff)}`,
  };
}

/* ---------------- Wykonanie ---------------- */

async function execute(jobId: string): Promise<void> {
  let job = getJob(jobId)!;
  const c: Ctx = { job, agent: getAgent(job.agentId)!, project: getProject(job.projectId)!, auto: getAutomation(job.projectId)! };
  patchJob(jobId, { status: "running", attempts: job.attempts + 1, startedAt: Date.now(), error: null });
  const alive = () => !shuttingDown && getJob(jobId)?.status === "running";
  try {
    const p = await prepare(c);
    if (!alive()) return;
    job = getJob(jobId)!;
    const existing = p.workspace ? getWs(p.workspace.id).agentSessionId : job.sessionId;
    const sessionId = existing ?? randomUUID();
    patchJob(jobId, { sessionId });
    if (p.workspace) db.update(workspaces).set({ agentSessionId: sessionId, runtimeStatus: "running" }).where(eq(workspaces.id, p.workspace.id)).run();
    const wsId = p.workspace?.id ?? null;
    appendLog(jobId, wsId, `\x1b[1m── ${c.agent.name}: ${job.kind} (próba ${job.attempts}) ──\x1b[0m\n`);
    const r = await runHeadless({
      runId: jobId,
      workspaceId: wsId,
      cwd: p.cwd,
      prompt: (job.attempts > 1 && existing ? "Poprzednia próba została przerwana. Sprawdź stan pracy i ją dokończ.\n\n" : "") + buildPrompt(c.agent, p.prompt),
      schema: schemaFor(c.agent),
      sessionId,
      resume: !!existing,
      model: c.agent.model,
      permissions: c.agent.permissions as "read" | "full",
      timeoutMs: c.agent.timeoutMin * 60_000,
      onText: (t) => {
        if (!shuttingDown && getJob(jobId)) appendLog(jobId, wsId, t);
      },
      onStart: (pid) => patchJob(jobId, { pid }),
    });
    if (shuttingDown) return;
    if (wsId) db.update(workspaces).set({ runtimeStatus: "exited" }).where(eq(workspaces.id, wsId)).run();
    if (!alive()) return;
    if (!r.ok) {
      appendLog(jobId, wsId, `\x1b[31m[błąd] ${r.error}\x1b[0m\n`);
      if (r.sessionMissing) {
        if (wsId) db.update(workspaces).set({ agentSessionId: null }).where(eq(workspaces.id, wsId)).run();
        patchJob(jobId, { status: "queued", sessionId: null, error: r.error });
      } else if (r.rateLimited) {
        pauseForUsage(r.resetsAt);
        patchJob(jobId, { status: "queued", attempts: job.attempts - 1, error: r.error });
      } else onFailure(getJob(jobId)!, r.error ?? "nieznany błąd");
      return;
    }
    setApp("usage_backoff", "0");
    patchJob(jobId, { status: "publishing", result: r.output, pid: null });
  } catch (e: any) {
    if (alive()) onFailure(getJob(jobId)!, e.message ?? String(e), e instanceof NeedsHuman);
  } finally {
    if (!shuttingDown) await gitSvc.worktreeRemove(c.project.repoPath, tmpPath(c.project, jobId)).catch(() => {});
  }
  if (getJob(jobId)?.status === "publishing") await publish(jobId);
}

function pauseForUsage(resetsAt?: number) {
  const step = Math.min(Number(getApp("usage_backoff") ?? 0) + 1, 6);
  setApp("usage_backoff", String(step));
  const until = resetsAt && resetsAt > Date.now() ? resetsAt + 30_000 : Date.now() + Math.min(60, 5 * 2 ** (step - 1)) * 60_000;
  setApp("usage_paused_until", String(until));
}

function onFailure(job: AgentJob, error: string, final = false): void {
  if (!final && job.attempts < MAX_ATTEMPTS) {
    patchJob(job.id, { status: "queued", error, pid: null, notBefore: Date.now() + 30_000 * 2 ** (job.attempts - 1) });
    return;
  }
  patchJob(job.id, { status: "failed", error, pid: null, finishedAt: Date.now() });
  if (job.issueId) return void cycle.patchIssue(job.issueId, { triageStatus: "error", triageReason: `Triage nie powiodło się: ${error}` });
  if (!job.taskId) return;
  const t = getTask(job.taskId);
  if (!t) return;
  if (job.payload.sha && job.payload.pr) return void cycle.evaluateReviews(t.id).catch((e) => console.error("[team]", e));
  if (t.autoKind === "release" && job.kind === "custom") return;
  if (t.autoKind === "release") patchData(t.id, { phase: job.kind === "test" ? "test-failed" : "failed" });
  setState(t.id, "awaiting_human", `${getAgent(job.agentId)?.name ?? "Agent"}: ${error}`);
}

/* ---------------- Publikacja wyniku (idempotentna) ---------------- */

async function publish(jobId: string): Promise<void> {
  const job = getJob(jobId)!;
  const c: Ctx = { job, agent: getAgent(job.agentId)!, project: getProject(job.projectId)!, auto: getAutomation(job.projectId)! };
  try {
    await publishers[job.kind](c, job.result);
    if (getJob(jobId)?.status === "publishing") patchJob(jobId, { status: "succeeded", error: null, finishedAt: Date.now() });
    await afterPublish(getJob(jobId)!);
  } catch (e: any) {
    if (getJob(jobId)?.status !== "publishing") return;
    const n = job.publishAttempts + 1;
    appendLog(jobId, job.workspaceId, `\x1b[31m[publikacja] ${e.message}\x1b[0m\n`);
    if (e instanceof NeedsHuman || n >= MAX_PUBLISH) onFailure({ ...job, attempts: MAX_ATTEMPTS }, e.message, true);
    else patchJob(jobId, { publishAttempts: n, error: e.message, notBefore: Date.now() + 20_000 * 2 ** n });
  }
}

async function afterPublish(job: AgentJob): Promise<void> {
  if (job.status !== "succeeded" || !job.taskId) return;
  if (job.workspaceId) await cycle.tidyWorkspaces(job.taskId, false, job.workspaceId);
  if (job.payload.sha && job.payload.pr) await cycle.evaluateReviews(job.taskId);
}

const publishers: Record<string, (c: Ctx, r: any) => Promise<void>> = {
  triage: publishTriage,
  develop: publishDevelop,
  rework: publishDevelop,
  review: publishReview,
  release: publishRelease,
  test: publishTest,
  custom: publishCustom,
};

async function publishTriage({ job, agent, project, auto }: Ctx, r: any): Promise<void> {
  const issue = cycle.getIssue(job.issueId!)!;
  const fresh = await github.viewIssue(project.repoPath, auto.repo!, issue.number);
  if (fresh.state === "closed" && r.decision !== "not_a_bug") return cycle.markIssueClosed(project.id, issue.number, "Zamknięte na GitHubie");
  const own = fresh.comments.filter((x) => cycle.isTrusted(project.id, x.author) && !github.isFromKao(x.body));
  const last = own.at(-1)?.id ?? null;
  if (last !== (job.payload.seenCommentId ?? null)) {
    // Rozmowa zmieniła się w trakcie oceny — wynik jest nieaktualny.
    patchJob(job.id, { status: "cancelled", error: "nowy komentarz w trakcie oceny", finishedAt: Date.now() });
    cycle.patchIssue(issue.id, { lastUserCommentId: last, comments: fresh.comments });
    cycle.requestTriage(cycle.getIssue(issue.id)!, `c:${last}`, job.payload.hint);
    return;
  }
  const say = (body: string) => github.commentOnce(project.repoPath, auto.repo!, "issue", issue.number, body, "triage", job.id);
  let decision = r.decision as string;
  let reason = r.reason as string;
  if (decision === "accept" && (r.size === "L" || r.breaking)) {
    const approved = (job.payload.hint && r.approval_comment_id === "kao") || own.some((x) => x.id === r.approval_comment_id);
    if (!approved) {
      decision = "decline";
      reason = `${reason}\n\nTo duża zmiana${r.breaking ? " lub zmiana łamiąca zgodność" : ""}, więc potrzebna jest zgoda właściciela. Aby ją zlecić, potwierdź w komentarzu i opisz oczekiwany sposób realizacji.`;
      r = { ...r, missing: "" };
    }
  }
  if (decision === "not_a_bug" && r.type !== "bug") decision = "decline";
  if (decision === "accept") return void cycle.acceptIssue({ ...cycle.getIssue(issue.id)!, comments: fresh.comments }, { ...r, reason }, job.payload.hint);
  if (decision === "no_change" && job.payload.repeat) {
    return void cycle.patchIssue(issue.id, { triageStatus: "declined", triageReason: issue.triageReason ?? reason });
  }
  if (decision === "not_a_bug") {
    await say(`Weryfikacja nie potwierdziła błędu.\n\n${reason}\n\nJeśli problem nadal występuje, otwórz to issue ponownie i dopisz szczegóły.`);
    await github.closeIssue(project.repoPath, auto.repo!, issue.number, "not planned");
    cycle.patchIssue(issue.id, { triageResult: r });
    return cycle.markIssueClosed(project.id, issue.number, `Błąd niepotwierdzony: ${reason}`);
  }
  await say(`Na razie nie trafia do realizacji.\n\n${reason}${r.duplicate_of ? `\n\nPodobne zgłoszenie: #${r.duplicate_of}.` : ""}${r.missing ? `\n\n**Czego potrzeba:** ${r.missing}` : ""}\n\nNowy komentarz właściciela uruchomi ponowną ocenę.`);
  cycle.patchIssue(issue.id, { triageStatus: "declined", triageReason: reason, triageResult: r });
}

async function publishDevelop({ job, agent, project, auto }: Ctx, r: any): Promise<void> {
  const task = getTask((job.payload.ownTaskId as string) ?? job.taskId!)!;
  const ws = getWs(job.workspaceId!);
  const cwd = ws.worktreePath!;
  if (r.status === "blocked") throw new NeedsHuman(r.question || r.summary);
  const dirty = await gitSvc.isDirty(cwd);
  const ahead = await gitSvc.commitsAhead(cwd, job.payload.startSha);
  if (r.status === "no_changes" && !dirty && !ahead) {
    patchData(task.id, { report: r.summary });
    return void setState(task.id, "closed");
  }
  if (r.status === "not_reproducible") {
    if (task.autoData?.type !== "bug" || task.autoData?.verifyFailures || task.prNumber || !task.issueNumber) throw new NeedsHuman(`nie odtworzono problemu: ${r.summary}`);
    await github.commentOnce(project.repoPath, auto.repo!, "issue", task.issueNumber, `Nie udało się odtworzyć błędu.\n\n${r.summary}\n\nJeśli problem nadal występuje, otwórz to issue ponownie i dopisz szczegóły.`, agent.role, job.id);
    await github.closeIssue(project.repoPath, auto.repo!, task.issueNumber, "not planned");
    cycle.markIssueClosed(project.id, task.issueNumber, `Błąd nieodtworzony: ${r.summary}`);
    setState(task.id, "closed");
    return void (await cycle.tidyWorkspaces(task.id, false));
  }
  if (dirty) throw new NeedsHuman("agent zostawił niezacommitowane zmiany w workspace");
  if (!ahead) throw new NeedsHuman(`agent nie dodał żadnego commita. ${r.summary}`);
  await gitSvc.git(cwd, ["push", "--quiet", "origin", `HEAD:refs/heads/${ws.branch}`]);
  const sha = await gitSvc.revParse(cwd, "HEAD");
  if (task.prNumber) {
    await github.commentOnce(project.repoPath, auto.repo!, "pr", task.prNumber, `Poprawki: ${r.summary}`, agent.role, job.id);
    // Lista PR pobrana tuż przed push może jeszcze zwrócić starą wersję — ma zostać zignorowana.
    if (task.prSha && task.prSha !== sha) patchData(task.id, { staleShas: [...(task.autoData?.staleShas ?? []), task.prSha] });
    patchTask(task.id, { prSha: sha, prChecks: "pending" });
  } else {
    // „Refs”, nie „Closes”: issue zamyka dopiero dostarczenie zmiany.
    const pr = await github.createDraftPrOnce(project.repoPath, auto.repo!, {
      branch: ws.branch,
      base: project.defaultBranch,
      title: r.title,
      body: `${r.summary}${r.tests ? `\n\n## Weryfikacja\n\n${r.tests}` : ""}${task.issueNumber ? `\n\nRefs #${task.issueNumber}` : ""}`,
      role: agent.role,
      jobId: job.id,
    });
    patchTask(task.id, { prNumber: pr.number, prUrl: pr.url, prSha: sha, prChecks: "pending" });
  }
  patchData(task.id, { summary: r.summary, pushedAt: Date.now() });
  setState(task.id, "reviewing");
  syncSoon(project.id, 45_000);
}

async function publishReview({ job, agent, project, auto }: Ctx, r: any): Promise<void> {
  const title = cycle.isBlockingReview(r) ? "wymaga poprawek" : "bez uwag blokujących";
  await github.commentOnce(project.repoPath, auto.repo!, "pr", job.payload.pr, `### ${agent.name}: ${title}\n\n${cycle.formatReview(r)}\n\nWersja: ${job.payload.sha}`, agent.role, job.id);
}

async function createIssues({ job, agent, project, auto }: Ctx, bugs: any[], context: string): Promise<void> {
  const order = ["critical", "high", "medium", "low"];
  const top = bugs.map((b, i) => ({ ...b, i })).sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity)).slice(0, auto.maxIssuesPerRun);
  for (const b of top) await github.createIssueOnce(project.repoPath, auto.repo!, b.title, `${b.body}\n\n${context}`, agent.role, job.id, String(b.i));
  if (top.length) syncSoon(project.id, 5_000);
}

async function publishCustom(c: Ctx, r: any): Promise<void> {
  if (c.agent.output === "pull_request") return publishDevelop(c, r);
  if (c.agent.output === "pr_comment") return publishReview(c, r);
  if (c.agent.output === "issues") await createIssues(c, r.bugs ?? [], `Zgłoszone przez agenta ${c.agent.name}.`);
}

const VERSION = /^v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

async function publishRelease({ job, project, auto }: Ctx, r: any): Promise<void> {
  const task = getTask(job.taskId!)!;
  const d = task.autoData!;
  const version = String(r.version).trim();
  if (d.phase === "deploying") throw new NeedsHuman("wdrożenie zostało przerwane — sprawdź stan stagingu przed ponowieniem");
  if (d.phase !== "deployed") {
    if (!VERSION.test(version)) throw new NeedsHuman(`niepoprawna wersja: ${version}`);
    if ((await gitSvc.git(project.repoPath, ["ls-remote", "--tags", "origin", `refs/tags/${version}`])).trim()) throw new NeedsHuman(`wersja ${version} już istnieje`);
    patchData(task.id, { phase: "deploying", version, changelog: r.changelog, testerNotes: r.tester_notes });
    patchTask(task.id, { title: `Wydanie ${version}` });
    const log = (t: string) => appendLog(job.id, job.workspaceId, t);
    log(`\x1b[1m── wdrożenie ${version} na staging ──\x1b[0m\n`);
    const code = await runDeploy(auto.stagingDeployCommand, getWs(job.workspaceId!).worktreePath!, { KAO_VERSION: version, KAO_SHA: d.sha }, log);
    if (code !== 0) throw new NeedsHuman(`wdrożenie na staging zakończyło się kodem ${code}`);
    if (auto.healthcheckUrl && !(await waitHealthy(auto.healthcheckUrl))) throw new NeedsHuman("healthcheck stagingu nie odpowiada poprawnie");
    patchData(task.id, { phase: "deployed" });
  }
  await github.createPrereleaseOnce(project.repoPath, auto.repo!, getTask(task.id)!.autoData!.version, d.sha, r.changelog);
  setState(task.id, "testing");
  cycle.requestTest(task, `:${job.id}`);
}

// Komenda pochodzi wyłącznie z konfiguracji projektu, nigdy od agenta.
function runDeploy(cmd: string, cwd: string, env: Record<string, string>, log: (t: string) => void): Promise<number> {
  return new Promise((resolve) => {
    const p = spawn("bash", ["-c", cmd], { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    const t = setTimeout(() => p.kill("SIGKILL"), 30 * 60_000);
    p.stdout.on("data", (x) => log(String(x)));
    p.stderr.on("data", (x) => log(String(x)));
    p.on("error", () => resolve(-1));
    p.on("close", (code) => {
      clearTimeout(t);
      resolve(code ?? -1);
    });
  });
}

async function waitHealthy(url: string): Promise<boolean> {
  const tries = Number(process.env.AGENT_BOARD_HEALTH_TRIES || 30);
  for (let i = 0; i < tries; i++) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(5000) })).ok) return true;
    } catch {
      /* jeszcze nie działa */
    }
    if (i < tries - 1) await new Promise((r) => setTimeout(r, 10_000));
  }
  return false;
}

async function publishTest(c: Ctx, r: any): Promise<void> {
  const task = getTask(c.job.taskId!)!;
  const d = task.autoData!;
  await createIssues(c, r.bugs ?? [], `Wykryte na stagingu w wersji ${d.version}.`);
  const lines: string[] = [];
  for (const id of d.items as string[]) {
    const t = getTask(id);
    if (!t || t.autoState !== "merged" || t.releaseTaskId !== task.id) continue; // już rozliczony
    const res = r.results.find((x: any) => x.issue === t.issueNumber);
    lines.push(`- ${t.issueNumber ? `#${t.issueNumber}` : t.title}: ${t.issueNumber ? (res?.status ?? "brak wyniku") : "bez issue"}${res?.notes ? ` — ${res.notes}` : ""}`);
    if (!t.issueNumber || res?.status === "confirmed") await cycle.deliver(t.id, d.version, res?.notes);
    else if (res?.status === "failed") cycle.reopenAfterTest(t.id, res.notes);
    else setState(t.id, "awaiting_human", `Tester nie mógł sprawdzić zmiany: ${res?.notes ?? "brak wyniku"}`);
  }
  const extra = (r.bugs ?? []).map((b: any) => `- [${b.severity}] ${b.title}`).join("\n");
  const report = `${r.summary}\n\n## Zmiany\n${lines.join("\n") || d.report || "(brak)"}${extra ? `\n\n## Znalezione błędy\n${extra}` : ""}`;
  patchTask(task.id, { description: `${d.changelog}\n\n---\n\n# Raport z testów\n\n${report}` });
  patchData(task.id, { phase: "done", report });
  for (const ag of customAgents(task.projectId, "staging")) {
    enqueue({ projectId: task.projectId, agentId: ag.id, kind: "custom", taskId: task.id, key: `custom:${ag.id}:release:${task.id}` });
  }
  setState(task.id, "awaiting_human", `Wersja ${d.version} przetestowana — decyzja o produkcji${extra ? " (są nowe błędy)" : ""}`);
}

/* ---------------- Decyzje użytkownika ---------------- */

export async function decide(taskId: string, action: "resume" | "finish", comment = ""): Promise<void> {
  const t = getTask(taskId);
  if (!t?.autoState) throw new Error("task nie jest objęty automatyzacją");
  if (t.autoState !== "awaiting_human" && t.autoState !== "awaiting_merge") throw new Error("task nie czeka na decyzję");
  // Oddanie pracy agentowi kończy przejętą sesję terminala.
  const taken = db.select().from(workspaces).where(and(eq(workspaces.taskId, taskId), eq(workspaces.takenOver, true))).all();
  for (const w of taken) {
    agentRunner.stop(w.id);
    db.update(workspaces).set({ takenOver: false }).where(eq(workspaces.id, w.id)).run();
  }
  if (action === "finish") {
    cancelJobs(eq(agentJobs.taskId, taskId), "zakończone przez użytkownika");
    setState(taskId, "closed");
    await cycle.tidyWorkspaces(taskId, true);
    return;
  }
  const stamp = `:r${Date.now()}`;
  if (t.autoKind === "release") {
    if (t.autoData?.phase === "done") throw new Error("wydanie jest już przetestowane — możesz je tylko zakończyć");
    if (t.autoData?.phase === "test-failed") {
      setState(taskId, "testing");
      return cycle.requestTest(t, stamp);
    }
    patchData(taskId, { phase: "preparing" });
    setState(taskId, "releasing");
    return cycle.requestRelease(t, stamp);
  }
  if (t.prNumber) {
    if (comment.trim()) {
      if (!t.ownerAgentId) throw new Error("ten PR nie należy do agenta — popraw go samodzielnie");
      return cycle.requestChanges(taskId, `Uwagi właściciela:\n${comment.trim()}`, "uwagi właściciela", true);
    }
    patchTask(taskId, { rounds: 0 });
    setState(taskId, "reviewing");
    const pr = await github.viewPr(getProject(t.projectId)!.repoPath, getAutomation(t.projectId)!.repo!, t.prNumber);
    if (pr.state === "open" && !pr.conflicting && pr.checks !== "failure") {
      patchTask(taskId, { prSha: pr.sha, prChecks: pr.checks });
      if (pr.checks !== "pending") cycle.requestReviews(getTask(taskId)!, stamp);
      return;
    }
    return cycle.onPrUpdate(taskId, pr);
  }
  setState(taskId, "ready");
  const parts = [t.autoData?.feedback, comment.trim() && `Odpowiedź właściciela: ${comment.trim()}`].filter(Boolean);
  if (!cycle.startDevelopment(t, parts.join("\n\n") || undefined, stamp)) throw new Error("brak agenta, który mógłby przejąć task");
}

export async function takeOver(workspaceId: string): Promise<void> {
  const w = getWs(workspaceId);
  if (!w.agentId) throw new Error("to nie jest workspace agenta");
  if (!w.agentSessionId) throw new Error("sesja jeszcze się nie rozpoczęła");
  const mine = w.agentAction === "develop" ? eq(agentJobs.taskId, w.taskId) : eq(agentJobs.workspaceId, workspaceId);
  if (db.select().from(agentJobs).where(and(mine, eq(agentJobs.status, "publishing"))).get()) throw new Error("trwa publikacja wyniku — spróbuj za chwilę");
  cancelJobs(mine, "przejęte przez użytkownika");
  const t = getTask(w.taskId);
  if (t?.autoState && t.autoState !== "closed" && t.autoState !== "merged") {
    if (t.autoKind === "release") patchData(t.id, { phase: t.autoState === "testing" ? "test-failed" : (t.autoData?.phase === "done" ? "done" : "failed") });
    setState(t.id, "awaiting_human", "Sesja przejęta przez Ciebie");
  }
  for (let i = 0; i < 50 && isLocked(workspaceId); i++) await new Promise((r) => setTimeout(r, 200));
  if (isLocked(workspaceId)) throw new Error("agent jeszcze się zatrzymuje — spróbuj za chwilę");
  if (w.status === "archived") await resumeWorkspace(w.id);
  db.update(workspaces).set({ takenOver: true }).where(eq(workspaces.id, w.id)).run();
}

/* ---------------- Harmonogram ---------------- */

export function runSchedules(now = Date.now()): void {
  for (const a of db.select().from(projectAutomation).where(eq(projectAutomation.enabled, true)).all()) {
    for (const ag of customAgents(a.projectId, "schedule")) {
      const due = lastDue(ag.schedule ?? "", now);
      if (due === null || due <= (ag.scheduleCursor ?? ag.createdAt)) continue;
      const busy = db.select().from(agentJobs).where(and(eq(agentJobs.agentId, ag.id), inArray(agentJobs.status, ["queued", "running", "publishing"]))).get();
      if (!busy) enqueue({ projectId: a.projectId, agentId: ag.id, kind: "custom", key: `custom:${ag.id}:schedule:${due}` });
      patchAgentCursor(ag.id, due);
    }
  }
}
const patchAgentCursor = (id: string, due: number) => db.update(agents).set({ scheduleCursor: due }).where(eq(agents.id, id)).run();

/* ---------------- Pętla ---------------- */

function track(id: string, p: Promise<void>) {
  inflight.add(id);
  p.catch((e) => console.error(`[team] akcja ${id}:`, e)).finally(() => {
    inflight.delete(id);
    if (!shuttingDown) setImmediate(tick);
  });
}

export function tick(): void {
  if (shuttingDown || !active) return;
  if (!isPaused()) runSchedules();
  for (const j of db.select().from(agentJobs).where(eq(agentJobs.status, "publishing")).all()) {
    if (!inflight.has(j.id) && j.notBefore <= Date.now()) track(j.id, publish(j.id));
  }
  for (const j of pickJobs()) track(j.id, execute(j.id));
}

export const idle = () => inflight.size === 0;

export async function recover(): Promise<void> {
  for (const j of db.select().from(agentJobs).where(eq(agentJobs.status, "running")).all()) {
    killOrphan(j.pid, j.sessionId);
    if (j.attempts >= MAX_ATTEMPTS) onFailure(j, "akcja przerwana przez restart", true);
    else patchJob(j.id, { status: "queued", pid: null, notBefore: 0 });
    const p = getProject(j.projectId);
    if (p) await gitSvc.worktreeRemove(p.repoPath, tmpPath(p, j.id)).catch(() => {});
  }
}

// Tylko jeden proces może prowadzić zespół na danej bazie (np. produkcja obok `npm run dev`).
function claimInstance(): boolean {
  const pid = Number(getApp("dispatcher_pid") ?? 0);
  if (pid && pid !== process.pid) {
    try {
      if (readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("server/src/index.ts")) return false;
    } catch {
      /* poprzedni proces nie żyje */
    }
  }
  setApp("dispatcher_pid", String(process.pid));
  return true;
}

export function startDispatcher(onActive: () => void): void {
  const tryStart = async () => {
    if (!claimInstance()) {
      console.warn("[team] inny proces KAO prowadzi już zespół na tej bazie — czekam");
      return void setTimeout(tryStart, 30_000).unref();
    }
    await recover();
    active = true;
    setInterval(tick, 5000).unref();
    onActive();
    tick();
  };
  void tryStart();
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => {
      shuttingDown = true;
      killAllNow();
      process.exit(0);
    });
  }
}

export const activateForTests = () => void (active = true);
