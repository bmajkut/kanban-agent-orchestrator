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
export type Checks = "none" | "pending" | "success" | "failure";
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

// Końcówka logów nieudanych checków z GitHub Actions — kontekst do poprawek.
export async function failedLogs(cwd: string, repo: string, failed: { name: string; url: string }[]): Promise<string> {
  const runs = [...new Set(failed.map((f) => f.url.match(/\/runs\/(\d+)/)?.[1]).filter(Boolean))].slice(0, 3) as string[];
  let out = "";
  for (const id of runs) {
    try {
      out += `\n--- run ${id} ---\n${(await gh(cwd, ["run", "view", id, "-R", repo, "--log-failed"])).slice(-8000)}`;
    } catch {
      /* logi niedostępne */
    }
  }
  return out;
}
