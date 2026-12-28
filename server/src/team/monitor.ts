import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.ts";
import { agentJobs, githubIssues, projectAutomation, tasks, type GithubIssue } from "../db/schema.ts";
import * as github from "./github.ts";
import { cancelJobs } from "./queue.ts";
import * as cycle from "./cycle.ts";
import { tryMerge } from "./merge.ts";
import { wantsIssue, wantsPr } from "./labels.ts";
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
      console.warn(`[team] sync ${projectId}: ${e.message}`);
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
  // One item GitHub cannot serve must not stop the rest; the first problem is still reported.
  const errors: Error[] = [];
  const attempt: Attempt = (fn) => fn().catch((e) => void errors.push(e));
  await attempt(() => syncIssues(projectId, project.repoPath, a.repo!, a.since!, attempt));
  await attempt(() => syncPrs(projectId, project.repoPath, a.repo!, attempt));
  await attempt(async () => void (await cycle.maybeRelease(projectId)));
  if (errors.length) throw errors[0];
}
type Attempt = (fn: () => Promise<void>) => Promise<void>;

const lastTrusted = (projectId: string, i: github.GhIssue) =>
  i.comments.filter((c) => cycle.isTrusted(projectId, c.author) && !github.isFromKao(c.body)).at(-1)?.id ?? null;

function addIssueRow(projectId: string, i: github.GhIssue) {
  const id = nanoid();
  db.insert(githubIssues)
    .values({ id, projectId, number: i.number, title: i.title, body: i.body, author: i.author, url: i.url, state: "open", trusted: cycle.isTrusted(projectId, i.author), comments: i.comments, labels: i.labels, lastUserCommentId: lastTrusted(projectId, i), createdAt: i.createdAt })
    .run();
  return cycle.getIssue(id)!;
}

// Issues the user chose to leave alone when turning automation on: seen, so only a later label or comment starts the team.
export function leaveIssues(projectId: string, issues: github.GhIssue[]): void {
  for (const i of issues) {
    const row = cycle.issueByNumber(projectId, i.number);
    if (!row) addIssueRow(projectId, i);
    else if (row.triageStatus === "none") cycle.patchIssue(row.id, { labels: i.labels, lastUserCommentId: lastTrusted(projectId, i) });
  }
}

async function syncIssues(projectId: string, cwd: string, repo: string, since: string, attempt: Attempt): Promise<void> {
  const open = await github.listOpenIssues(cwd, repo);
  for (const i of open.sort((x, y) => x.number - y.number)) {
    const trusted = cycle.isTrusted(projectId, i.author);
    const last = lastTrusted(projectId, i);
    const row = cycle.issueByNumber(projectId, i.number);
    if (!row) {
      const added = addIssueRow(projectId, i);
      if (trusted && wantsIssue(projectId, added) && Date.parse(i.createdAt) >= Date.parse(since)) cycle.requestTriage(added, "new");
      continue;
    }
    const reopened = row.state === "closed";
    const commented = last !== null && last !== row.lastUserCommentId;
    cycle.patchIssue(row.id, { title: i.title, body: i.body, comments: i.comments, labels: i.labels, trusted, state: "open", lastUserCommentId: last });
    const cur = cycle.getIssue(row.id)!;
    if (!trusted || !wantsIssue(projectId, cur) || cycle.activeTaskOf(cur)) continue;
    if (reopened) cycle.requestTriage(cur, `reopen:${Date.now()}`);
    else if (commented) cycle.requestTriage(cur, `c:${last}`);
    else if (!wantsIssue(projectId, row)) cycle.requestTriage(cur, `label:${Date.now()}`); // the label has just been added
  }
  // Znikły z listy otwartych: sprawdź pojedynczo (lista ma limit).
  const seen = new Set(open.map((i) => i.number));
  for (const row of db.select().from(githubIssues).where(and(eq(githubIssues.projectId, projectId), eq(githubIssues.state, "open"))).all()) {
    if (seen.has(row.number)) continue;
    await attempt(async () => {
      if (!(await github.issueIsOpen(cwd, repo, row.number))) closeRow(projectId, row);
    });
  }
}

function closeRow(projectId: string, row: GithubIssue): void {
  cycle.markIssueClosed(projectId, row.number, "Closed on GitHub");
  cancelJobs(eq(agentJobs.issueId, row.id), "issue closed");
  const t = row.taskId ? getTask(row.taskId) : undefined;
  if (t && t.autoState !== "closed") {
    cancelJobs(eq(agentJobs.taskId, t.id), "issue closed");
    setState(t.id, "closed");
  }
}

export const ignoredPr = (projectId: string, n: number) => `ignored_pr:${projectId}:${n}`;

async function syncPrs(projectId: string, cwd: string, repo: string, attempt: Attempt): Promise<void> {
  const open = await github.listOpenPrs(cwd, repo);
  const foreign: NonNullable<typeof projectAutomation.$inferSelect.untrustedPrs> = [];
  const base = getProject(projectId)!.defaultBranch;
  const tracked = db
    .select()
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), isNotNull(tasks.prNumber), inArray(tasks.autoState, ["reviewing", "changes_requested", "awaiting_merge", "awaiting_human"])))
    .all();
  for (const pr of open) {
    if (tracked.some((t) => t.prNumber === pr.number)) continue;
    if (github.isFromKao(pr.body) || pr.base !== base) continue; // PR agenta obsłuży jego publikacja
    if (db.select().from(tasks).where(and(eq(tasks.projectId, projectId), eq(tasks.prNumber, pr.number))).get()) continue;
    const reason = !cycle.isTrusted(projectId, pr.author) ? "author" : getApp(ignoredPr(projectId, pr.number)) ? "skipped" : !wantsPr(projectId, pr.labels) ? "label" : null;
    if (pr.draft && (!reason || reason === "label")) continue; // szkic użytkownika — jeszcze nie do review
    if (reason) {
      foreign.push({ number: pr.number, title: pr.title, author: pr.author, url: pr.url, reason });
      continue;
    }
    await attempt(() => cycle.onPrUpdate(cycle.trackPr(projectId, pr).id, pr));
  }
  patch(projectId, { untrustedPrs: foreign });
  for (const t of tracked) {
    await attempt(async () => cycle.onPrUpdate(t.id, open.find((p) => p.number === t.prNumber) ?? (await github.viewPr(cwd, repo, t.prNumber!))));
    await tryMerge(t.id);
  }
}

export function startMonitor(): void {
  const all = () => {
    for (const a of db.select().from(projectAutomation).where(eq(projectAutomation.enabled, true)).all()) void syncProject(a.projectId);
  };
  all();
  setInterval(all, POLL_MS).unref();
}
