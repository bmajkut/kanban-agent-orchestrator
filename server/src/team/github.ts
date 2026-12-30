import { spawn } from "node:child_process";
import { GH_BIN } from "../config.ts";
import type { IssueComment } from "../db/schema.ts";

// Klient GitHuba oparty na `gh`. Argumenty zawsze jako tablica, treści przez stdin — bez powłoki.
export function gh(cwd: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(GH_BIN, args, { cwd, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } });
    let out = "";
    let err = "";
    const timer = setTimeout(() => p.kill("SIGKILL"), 90_000);
    p.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    p.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    p.stdin.on("error", () => {});
    p.stdin.end(input ?? "");
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`gh: ${e.message}`));
    });
    p.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`gh ${args.slice(0, 2).join(" ")}: ${err.trim() || `kod ${code}`}`));
    });
  });
}
const json = async (cwd: string, args: string[]) => JSON.parse(await gh(cwd, args));

export const jobMarker = (jobId: string, part = "") => `<!-- kao:job=${jobId}${part ? `:${part}` : ""} -->`;
export const agentMarker = (role: string) => `<!-- kao:agent=${role} -->`;
export const isFromKao = (body: string) => body.includes("<!-- kao:");
const signed = (body: string, role: string, jobId: string, part = "") => `${body.trim()}\n\n${agentMarker(role)}\n${jobMarker(jobId, part)}`;

export interface GhIssue {
  number: number;
  title: string;
  body: string;
  author: string;
  url: string;
  createdAt: string;
  state: "open" | "closed";
  comments: IssueComment[];
  labels: string[];
}
// "blocked" = CI never started the jobs (billing, spending limit, no runner), so the result says nothing about the code.
export type Checks = "none" | "pending" | "success" | "failure" | "blocked";
export interface GhPr {
  number: number;
  title: string;
  body: string;
  author: string;
  url: string;
  branch: string;
  sha: string;
  base: string;
  draft: boolean;
  conflicting: boolean;
  mergeable: boolean; // false also while GitHub is still working it out
  checks: Checks;
  failedChecks: { name: string; url: string }[];
  allChecks: { name: string; url: string; result: string }[];
  state: "open" | "merged" | "closed";
  labels: string[];
}

const ISSUE_FIELDS = "number,title,body,author,url,createdAt,state,comments,labels";
const PR_FIELDS = "number,title,body,author,url,headRefName,headRefOid,baseRefName,isDraft,mergeable,statusCheckRollup,state,labels";

const toLabels = (x: any): string[] => (x.labels ?? []).map((l: any) => l.name);
const toIssue = (i: any): GhIssue => ({
  number: i.number,
  title: i.title,
  body: i.body ?? "",
  author: i.author?.login ?? "",
  url: i.url,
  createdAt: i.createdAt,
  state: String(i.state).toLowerCase() === "open" ? "open" : "closed",
  comments: (i.comments ?? []).map((c: any) => ({ id: String(c.id), author: c.author?.login ?? "", body: c.body ?? "", createdAt: c.createdAt })),
  labels: toLabels(i),
});

export function summarizeChecks(rollup: any[] | null | undefined): { checks: Checks; failed: { name: string; url: string }[] } {
  if (!rollup?.length) return { checks: "none", failed: [] };
  let pending = false;
  const failed: { name: string; url: string }[] = [];
  for (const c of rollup) {
    const status = c.state ? (c.state === "PENDING" || c.state === "EXPECTED" ? "PENDING" : c.state) : c.status !== "COMPLETED" ? "PENDING" : c.conclusion;
    if (status === "PENDING") pending = true;
    else if (!["SUCCESS", "NEUTRAL", "SKIPPED"].includes(status)) failed.push({ name: c.name ?? c.context ?? "check", url: c.detailsUrl ?? c.targetUrl ?? "" });
  }
  return { checks: pending ? "pending" : failed.length ? "failure" : "success", failed };
}

const toPr = (p: any): GhPr => {
  const { checks, failed } = summarizeChecks(p.statusCheckRollup);
  return {
    number: p.number,
    title: p.title,
    body: p.body ?? "",
    author: p.author?.login ?? "",
    url: p.url,
    branch: p.headRefName,
    sha: p.headRefOid,
    base: p.baseRefName,
    draft: !!p.isDraft,
    conflicting: p.mergeable === "CONFLICTING",
    mergeable: p.mergeable === "MERGEABLE",
    checks,
    failedChecks: failed,
    allChecks: (p.statusCheckRollup ?? []).map((c: any) => ({ name: c.name ?? c.context ?? "check", url: c.detailsUrl ?? c.targetUrl ?? "", result: String(c.conclusion || c.state || c.status || "unknown").toLowerCase() })),
    state: String(p.state).toLowerCase() as GhPr["state"],
    labels: toLabels(p),
  };
};

export async function repoInfo(cwd: string): Promise<{ repo: string; login: string }> {
  const r = await json(cwd, ["repo", "view", "--json", "nameWithOwner,viewerPermission"]);
  if (!["ADMIN", "MAINTAIN", "WRITE"].includes(r.viewerPermission)) throw new Error(`no write access to ${r.nameWithOwner}`);
  const login = (await gh(cwd, ["api", "user", "--jq", ".login"])).trim();
  return { repo: r.nameWithOwner, login };
}

export const listOpenIssues = async (cwd: string, repo: string): Promise<GhIssue[]> =>
  (await json(cwd, ["issue", "list", "-R", repo, "--state", "open", "--limit", "200", "--json", ISSUE_FIELDS])).map(toIssue);
export const viewIssue = async (cwd: string, repo: string, n: number): Promise<GhIssue> =>
  toIssue(await json(cwd, ["issue", "view", String(n), "-R", repo, "--json", ISSUE_FIELDS]));
export const listOpenPrs = async (cwd: string, repo: string): Promise<GhPr[]> =>
  (await json(cwd, ["pr", "list", "-R", repo, "--state", "open", "--limit", "100", "--json", PR_FIELDS])).map(toPr);
export const viewPr = async (cwd: string, repo: string, n: number): Promise<GhPr> =>
  toPr(await json(cwd, ["pr", "view", String(n), "-R", repo, "--json", PR_FIELDS]));

export const createLabel = (cwd: string, repo: string, label: string) =>
  gh(cwd, ["label", "create", label, "-R", repo, "--description", "For the KAO agent team", "--color", "5E6AD2"]).catch((e) => {
    if (!/already exists/i.test(e.message)) throw e;
  });
// The REST endpoint serves both issues and PRs; repeating it changes nothing.
export async function addLabel(cwd: string, repo: string, n: number, label: string) {
  await createLabel(cwd, repo, label).catch(() => {});
  await gh(cwd, ["api", "-X", "POST", `repos/${repo}/issues/${n}/labels`, "-f", `labels[]=${label}`]);
}

// An issue can be deleted on GitHub for good; there is nothing left to read, comment on or close.
const isGone = (e: any) => /Could not resolve to an issue/i.test(e?.message ?? "");
export const issueIsOpen = (cwd: string, repo: string, n: number) =>
  viewIssue(cwd, repo, n).then((i) => i.state === "open", (e) => {
    if (isGone(e)) return false;
    throw e;
  });

// Publikacje sprawdzają najpierw znacznik — ponowienie po restarcie nie tworzy duplikatu.
export async function commentOnce(cwd: string, repo: string, kind: "issue" | "pr", n: number, body: string, role: string, jobId: string, part = "") {
  const cur = await json(cwd, [kind, "view", String(n), "-R", repo, "--json", "comments"]).catch((e) => {
    if (kind === "issue" && isGone(e)) return null;
    throw e;
  });
  if (!cur) return;
  if ((cur.comments ?? []).some((c: any) => c.body?.includes(jobMarker(jobId, part)))) return;
  await gh(cwd, [kind, "comment", String(n), "-R", repo, "--body-file", "-"], signed(body, role, jobId, part));
}

/* ---------------- Review threads ---------------- */

export interface GhThread {
  id: string;
  resolved: boolean;
  comments: { id: number; body: string; author: string }[];
}
const THREADS = `query($owner:String!,$name:String!,$n:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$n){reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{id isResolved comments(first:100){nodes{databaseId body author{login}}}}}}}}`;
export async function reviewThreads(cwd: string, repo: string, n: number): Promise<GhThread[]> {
  const [owner, name] = repo.split("/");
  const out: GhThread[] = [];
  for (let after: string | null = null; ; ) {
    const r: any = await json(cwd, ["api", "graphql", "-f", `query=${THREADS}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `n=${n}`, ...(after ? ["-f", `after=${after}`] : [])]);
    const page = r.data.repository.pullRequest.reviewThreads;
    for (const t of page.nodes) out.push({ id: t.id, resolved: t.isResolved, comments: t.comments.nodes.map((c: any) => ({ id: c.databaseId, body: c.body ?? "", author: c.author?.login ?? "" })) });
    if (!page.pageInfo.hasNextPage) return out;
    after = page.pageInfo.endCursor;
  }
}

const post = async (cwd: string, path: string, body: unknown) => JSON.parse(await gh(cwd, ["api", "-X", "POST", path, "--input", "-"], JSON.stringify(body)));
// GitHub accepts only lines and files that are part of the diff. Otherwise the thread goes to the file, or to the
// first changed file, and names the place in its text, so that every remark can be answered and resolved.
export async function openThread(cwd: string, repo: string, n: number, o: { sha: string; file?: string; line?: number; body: string; role: string; jobId: string; part: string }): Promise<number> {
  const path = `repos/${repo}/pulls/${n}/comments`;
  const refused = (e: any) => {
    if (!/HTTP 422/.test(e.message)) throw e;
    return null;
  };
  const at = (where: object, note = "") => post(cwd, path, { commit_id: o.sha, ...where, body: signed(note + o.body, o.role, o.jobId, o.part) });
  const place = o.file ? `\`${o.file}${o.line ? `:${o.line}` : ""}\`\n\n` : "";
  let r = o.file && o.line ? await at({ path: o.file, line: o.line, side: "RIGHT" }).catch(refused) : null;
  if (!r && o.file) r = await at({ path: o.file, subject_type: "file" }, o.line ? place : "").catch(refused);
  if (!r) {
    const [first] = await json(cwd, ["api", `repos/${repo}/pulls/${n}/files?per_page=1`]);
    r = await at({ path: first.filename, subject_type: "file" }, place);
  }
  return r.id;
}
export const replyToThread = (cwd: string, repo: string, n: number, commentId: number, body: string, role: string, jobId: string, part: string) =>
  post(cwd, `repos/${repo}/pulls/${n}/comments/${commentId}/replies`, { body: signed(body, role, jobId, part) });
export const resolveThread = (cwd: string, id: string) =>
  gh(cwd, ["api", "graphql", "-f", "query=mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{id}}}", "-f", `id=${id}`]);

export async function createIssueOnce(cwd: string, repo: string, title: string, body: string, role: string, jobId: string, part: string) {
  const recent = await json(cwd, ["issue", "list", "-R", repo, "--state", "all", "--limit", "100", "--json", "number,body"]);
  if (recent.some((i: any) => i.body?.includes(jobMarker(jobId, part)))) return;
  await gh(cwd, ["issue", "create", "-R", repo, "--title", title, "--body-file", "-"], signed(body, role, jobId, part));
}

export async function closeIssue(cwd: string, repo: string, n: number, reason: "completed" | "not planned") {
  if (!(await issueIsOpen(cwd, repo, n))) return;
  await gh(cwd, ["issue", "close", String(n), "-R", repo, "--reason", reason]);
}

export async function createDraftPrOnce(
  cwd: string,
  repo: string,
  o: { branch: string; base: string; title: string; body: string; role: string; jobId: string },
): Promise<GhPr> {
  const find = async () => (await json(cwd, ["pr", "list", "-R", repo, "--head", o.branch, "--state", "all", "--json", PR_FIELDS])).map(toPr)[0] as GhPr | undefined;
  const existing = await find();
  if (existing) return existing;
  await gh(cwd, ["pr", "create", "-R", repo, "--draft", "--head", o.branch, "--base", o.base, "--title", o.title, "--body-file", "-"], signed(o.body, o.role, o.jobId));
  const pr = await find();
  if (!pr) throw new Error("the PR is not visible on GitHub yet");
  return pr;
}

export const markReady = (cwd: string, repo: string, n: number) => gh(cwd, ["pr", "ready", String(n), "-R", repo]);

// GitHub refuses when the PR has moved past the reviewed commit.
export const mergePr = (cwd: string, repo: string, n: number, sha: string, method: string) => gh(cwd, ["pr", "merge", String(n), "-R", repo, `--${method}`, "--match-head-commit", sha]);

export async function createPrereleaseOnce(cwd: string, repo: string, version: string, sha: string, notes: string) {
  try {
    await gh(cwd, ["release", "view", version, "-R", repo, "--json", "tagName"]);
    return;
  } catch {
    await gh(cwd, ["release", "create", version, "-R", repo, "--target", sha, "--prerelease", "--title", version, "--notes-file", "-"], notes);
  }
}

// Why CI did not run at all, or null when at least one check really ran and failed.
// A job without a single step never reached a runner. Finished jobs do not change, so each one is looked up once.
const notStarted = new Map<string, string | null>();
export async function whyNotStarted(cwd: string, repo: string, failed: { url: string }[]): Promise<string | null> {
  let why = "";
  for (const { url } of failed) {
    const id = url.match(/\/actions\/runs\/\d+\/job\/(\d+)/)?.[1];
    if (!id) return null; // not GitHub Actions
    const key = `${repo}:${id}`;
    if (!notStarted.has(key)) {
      const job = await json(cwd, ["api", `repos/${repo}/actions/jobs/${id}`]);
      const notes = job.steps?.length ? null : await json(cwd, ["api", `repos/${repo}/check-runs/${id}/annotations`]);
      notStarted.set(key, notes && (notes.map((n: any) => n.message).filter(Boolean).join(" ") || "GitHub gave no reason"));
    }
    const reason = notStarted.get(key)!;
    if (reason === null) return null;
    why ||= reason;
  }
  return why || null;
}

const runIds = (failed: { url: string }[]) => [...new Set(failed.map((f) => f.url.match(/\/runs\/(\d+)/)?.[1]).filter((x) => !!x))] as string[];
export async function rerunFailed(cwd: string, repo: string, failed: { url: string }[]): Promise<void> {
  for (const id of runIds(failed)) await gh(cwd, ["run", "rerun", id, "-R", repo, "--failed"]);
}

// Full logs of the checks that ran, so the reviewer can see which tests passed.
export async function checkLogs(cwd: string, repo: string, checks: GhPr["allChecks"]): Promise<{ id: string; log: string }[]> {
  const out: { id: string; log: string }[] = [];
  for (const id of runIds(checks.filter((c) => !["skipped", "neutral"].includes(c.result))).slice(0, 5)) {
    const log = await gh(cwd, ["run", "view", id, "-R", repo, "--log"]).catch((e) => `The log could not be read: ${e.message}`);
    out.push({ id, log: log.slice(-5_000_000).replace(/\x1b\[[\d;]*m/g, "") || "The log is empty." });
  }
  return out;
}

// Końcówka logów nieudanych checków z GitHub Actions — kontekst do poprawek.
export async function failedLogs(cwd: string, repo: string, failed: { name: string; url: string }[]): Promise<string> {
  const runs = runIds(failed).slice(0, 3);
  let out = "";
  for (const id of runs) {
    try {
      out += `\n--- run ${id} ---\n${(await gh(cwd, ["run", "view", id, "-R", repo, "--log-failed"])).slice(-8000)}`;
    } catch (e: any) {
      out += `\n--- run ${id}: the log could not be read (${e.message}) ---`;
    }
  }
  return out;
}
