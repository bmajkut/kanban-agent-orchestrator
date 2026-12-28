import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Musi być zaimportowane PRZED kodem serwera: ustawia odizolowaną bazę i atrapy narzędzi.
export const DIR = mkdtempSync(join(tmpdir(), "kao-test-"));
const fake = (n: string) => fileURLToPath(new URL(`./fakes/${n}.mjs`, import.meta.url));
Object.assign(process.env, {
  FAKE_DIR: DIR,
  AGENT_BOARD_DATA_DIR: join(DIR, "data"),
  AGENT_BOARD_GH_BIN: fake("gh"),
  AGENT_BOARD_CLAUDE_BIN: fake("claude"),
  AGENT_BOARD_CHECKS_GRACE_MS: "0",
  AGENT_BOARD_HEALTH_TRIES: "1",
  ANTHROPIC_API_KEY: "nie-powinien-dotrzec",
});

export const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
export const REPO = join(DIR, "app");
export function initRepo() {
  mkdirSync(join(DIR, "claude"), { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", join(DIR, "origin.git")]);
  execFileSync("git", ["clone", "-q", join(DIR, "origin.git"), REPO], { stdio: "ignore" });
  git(REPO, "checkout", "-q", "-B", "main");
  writeFileSync(join(REPO, "a.txt"), "a\n");
  git(REPO, "add", "-A");
  git(REPO, "commit", "-qm", "init");
  git(REPO, "push", "-q", "origin", "main");
  setGh({ next: 1, issues: [], prs: [], releases: [] });
}
export const gh = () => JSON.parse(readFileSync(join(DIR, "gh.json"), "utf8"));
export const setGh = (s: any) => writeFileSync(join(DIR, "gh.json"), JSON.stringify(s));
export const editGh = (fn: (s: any) => void) => { const s = gh(); fn(s); setGh(s); };
export const script = (role: string, ...steps: any[]) => writeFileSync(join(DIR, "claude", `${role}.json`), JSON.stringify(steps));
export const calls = (role?: string): any[] => {
  const f = join(DIR, "claude.log");
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((c) => !role || c.role === role);
};
export function addIssue(title: string, author = "me", body = "opis") {
  let n = 0;
  editGh((s) => {
    n = s.next++;
    s.issues.push({ number: n, title, body, author: { login: author }, url: `http://gh/${n}`, createdAt: new Date().toISOString(), state: "OPEN", comments: [] });
  });
  return n;
}
export const comment = (n: number, body: string, author = "me") => {
  let cid = "";
  editGh((s) => {
    cid = `C${s.next++}`;
    s.issues.find((i: any) => i.number === n).comments.push({ id: cid, author: { login: author }, body, createdAt: new Date().toISOString() });
  });
  return cid;
};
export const issue = (n: number) => gh().issues.find((i: any) => i.number === n);
export const pr = (n: number) => gh().prs.find((i: any) => i.number === n);
export function mergePr(n: number) {
  const p = pr(n);
  git(REPO, "fetch", "-q", "origin");
  const sha = git(REPO, "rev-parse", `origin/${p.headRefName}`);
  const wt = join(DIR, `m${n}`);
  git(REPO, "worktree", "add", "-q", "--detach", wt, "origin/main");
  git(wt, "merge", "-q", "--no-ff", "-m", `merge ${n}`, sha);
  git(wt, "push", "-q", "origin", "HEAD:main");
  git(REPO, "worktree", "remove", "--force", wt);
  editGh((s) => Object.assign(s.prs.find((x: any) => x.number === n), { state: "MERGED", headRefOid: sha }));
}
// `git fetch origin pull/N/head` — GitHub udostępnia te refy sam, atrapa tworzy je z gałęzi.
export function publishPrRefs() {
  for (const p of gh().prs) {
    try {
      git(join(DIR, "origin.git"), "update-ref", `refs/pull/${p.number}/head`, git(join(DIR, "origin.git"), "rev-parse", p.headRefName));
    } catch { /* gałąź jeszcze nie istnieje */ }
  }
}
export const TRIAGE_OK = { decision: "accept", type: "bug", priority: "high", size: "S", breaking: false, reason: "realny błąd", plan: "popraw a.txt" };
export const APPROVE = { verdict: "approve", summary: "ok", findings: [] };
export const CHANGES = { verdict: "request_changes", summary: "źle", findings: [{ severity: "blocking", file: "a.txt", comment: "napraw" }] };
export const DONE = { status: "done", title: "fix: błąd", summary: "naprawione" };
