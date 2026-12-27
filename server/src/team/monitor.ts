import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.ts";
import { agentJobs, githubIssues, projectAutomation, tasks } from "../db/schema.ts";
import * as github from "./github.ts";
import { cancelJobs } from "./queue.ts";
import * as cycle from "./cycle.ts";
import { getApp, getAutomation, getProject, getTask, setState } from "./store.ts";

const POLL_MS = 120_000;
const syncing = new Map<string, Promise<void>>();
const timers = new Map<string, NodeJS.Timeout>();

const patch = (projectId: string, set: Partial<typeof projectAutomation.$inferInsert>) =>
  db.update(projectAutomation).set(set).where(eq(projectAutomation.projectId, projectId)).run();

export function syncProject(projectId: string): Promise<void> {
  const cur = syncing.get(projectId);
  if (cur) return cur;
  const p = doSync(projectId)
    .then(() => patch(projectId, { lastSyncAt: Date.now(), lastError: null }))
    .catch((e) => {
      console.warn(`[team] synchronizacja ${projectId}: ${e.message}`);
      patch(projectId, { lastError: e.message });
    })
    .then(() => void syncing.delete(projectId));
  syncing.set(projectId, p);
  return p;
}

export function syncSoon(projectId: string, ms: number): void {
  clearTimeout(timers.get(projectId));
  const t = setTimeout(() => {
    if (getAutomation(projectId)?.enabled) void syncProject(projectId);
  }, ms);
  t.unref();
  timers.set(projectId, t);
}

async function doSync(projectId: string): Promise<void> {
  const a = getAutomation(projectId);
  const project = getProject(projectId);
  if (!a?.enabled || !a.repo || !project) return;
  await syncIssues(projectId, project.repoPath, a.repo, a.since!);
  await syncPrs(projectId, project.repoPath, a.repo);
  await cycle.maybeRelease(projectId);
}

async function syncIssues(projectId: string, cwd: string, repo: string, since: string): Promise<void> {
  const open = await github.listOpenIssues(cwd, repo);
  for (const i of open.sort((x, y) => x.number - y.number)) {
    const trusted = cycle.isTrusted(projectId, i.author);
    const last = i.comments.filter((c) => cycle.isTrusted(projectId, c.author) && !github.isFromKao(c.body)).at(-1)?.id ?? null;
    const row = cycle.issueByNumber(projectId, i.number);
    if (!row) {
      const id = nanoid();
      db.insert(githubIssues)
        .values({ id, projectId, number: i.number, title: i.title, body: i.body, author: i.author, url: i.url, state: "open", trusted, comments: i.comments, lastUserCommentId: last, createdAt: i.createdAt })
        .run();
      if (trusted && Date.parse(i.createdAt) >= Date.parse(since)) cycle.requestTriage(cycle.getIssue(id)!, "new");
      continue;
    }
    const reopened = row.state === "closed";
    const commented = last !== null && last !== row.lastUserCommentId;
    cycle.patchIssue(row.id, { title: i.title, body: i.body, comments: i.comments, trusted, state: "open", lastUserCommentId: last });
    const cur = cycle.getIssue(row.id)!;
    if (!trusted || cycle.activeTaskOf(cur)) continue;
    if (reopened) cycle.requestTriage(cur, `reopen:${Date.now()}`);
    else if (commented) cycle.requestTriage(cur, `c:${last}`);
  }
  // Znikły z listy otwartych: sprawdź pojedynczo (lista ma limit).
  const seen = new Set(open.map((i) => i.number));
  for (const row of db.select().from(githubIssues).where(and(eq(githubIssues.projectId, projectId), eq(githubIssues.state, "open"))).all()) {
    if (seen.has(row.number)) continue;
    if ((await github.viewIssue(cwd, repo, row.number)).state === "open") continue;
    cycle.markIssueClosed(projectId, row.number, "Zamknięte na GitHubie");
    cancelJobs(eq(agentJobs.issueId, row.id), "issue zamknięte");
    const t = row.taskId ? getTask(row.taskId) : undefined;
    if (t && t.autoState !== "closed") {
      cancelJobs(eq(agentJobs.taskId, t.id), "issue zamknięte");
      setState(t.id, "closed");
    }
  }
}

export const ignoredPr = (projectId: string, n: number) => `ignored_pr:${projectId}:${n}`;

async function syncPrs(projectId: string, cwd: string, repo: string): Promise<void> {
  const open = await github.listOpenPrs(cwd, repo);
  const foreign: { number: number; title: string; author: string; url: string }[] = [];
  const base = getProject(projectId)!.defaultBranch;
  const tracked = db
    .select()
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), isNotNull(tasks.prNumber), inArray(tasks.autoState, ["reviewing", "changes_requested", "awaiting_merge", "awaiting_human"])))
    .all();
  for (const pr of open) {
    if (tracked.some((t) => t.prNumber === pr.number)) continue;
    if (github.isFromKao(pr.body) || pr.base !== base || getApp(ignoredPr(projectId, pr.number))) continue; // PR agenta obsłuży jego publikacja
    if (db.select().from(tasks).where(and(eq(tasks.projectId, projectId), eq(tasks.prNumber, pr.number))).get()) continue;
    if (!cycle.isTrusted(projectId, pr.author)) {
      foreign.push({ number: pr.number, title: pr.title, author: pr.author, url: pr.url });
      continue;
    }
    if (pr.draft) continue; // szkic użytkownika — jeszcze nie do review
    const t = cycle.trackPr(projectId, pr);
    await cycle.onPrUpdate(t.id, pr);
  }
  patch(projectId, { untrustedPrs: foreign });
  for (const t of tracked) {
    const pr = open.find((p) => p.number === t.prNumber) ?? (await github.viewPr(cwd, repo, t.prNumber!));
    await cycle.onPrUpdate(t.id, pr);
  }
}

export function startMonitor(): void {
  const all = () => {
    for (const a of db.select().from(projectAutomation).where(eq(projectAutomation.enabled, true)).all()) void syncProject(a.projectId);
  };
  all();
  setInterval(all, POLL_MS).unref();
}
