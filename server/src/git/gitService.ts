import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { WORKTREES_SUBDIR } from "../config.ts";

const execFileAsync = promisify(execFile);

export async function git(cwd: string, args: string[], opts: { timeoutMs?: number } = {}): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
    maxBuffer: 64 * 1024 * 1024,
    // Under pm2 (fork mode, no attached console) each git.exe would otherwise pop a fresh
    // console window on Windows — CREATE_NO_WINDOW keeps these frequent calls in the background.
    windowsHide: true,
    timeout: opts.timeoutMs,
    // A credential prompt would hang forever with no terminal attached — fail instead.
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return stdout;
}

// A git failure translated into something a person can act on: `code` lets the UI offer a
// fix (e.g. LONG_PATHS), `details` keeps git's own output minus progress noise.
export class GitError extends Error {
  constructor(
    message: string,
    public code?: string,
    public hint?: string,
    public details?: string,
  ) {
    super(message);
  }
}

const GIT_NOISE =
  /^(Updating files:|Preparing worktree|HEAD is now at|Enumerating objects|Counting objects|Compressing objects|Receiving objects|Resolving deltas|Total \d|remote: |Command failed: git)/;

export function explainGitError(e: any, context: string): GitError {
  if (e instanceof GitError) return e;
  const raw = String(e?.stderr || e?.message || e || "");
  const lines = raw
    .split(/\r?\n|\r/)
    .map((l) => l.trim())
    .filter((l) => l && !GIT_NOISE.test(l));
  const details = lines.join("\n").slice(0, 4000) || undefined;
  if (/Filename too long/i.test(raw)) {
    return new GitError(
      `${context}: some file paths exceed the Windows path length limit.`,
      "LONG_PATHS",
      "Enable long paths for this repository (git config core.longpaths true) and try again.",
      details,
    );
  }
  const inUse = raw.match(/already (?:checked out|used by worktree) at '([^']+)'/);
  if (inUse) {
    return new GitError(
      `${context}: the branch is already checked out in another worktree (${inUse[1]}).`,
      "BRANCH_IN_USE",
      "Pick another branch, or open the workspace that already uses it.",
      details,
    );
  }
  if (/invalid reference|not a valid object name|unknown revision|bad revision|couldn't find remote ref/i.test(raw)) {
    return new GitError(`${context}: the branch or ref doesn't exist.`, "BAD_REF", "Fetch from origin or pick another branch.", details);
  }
  if (/could not read Username|Authentication failed|terminal prompts disabled|Permission denied \(publickey\)/i.test(raw)) {
    return new GitError(
      `${context}: git needs credentials to reach origin.`,
      "AUTH",
      "Run `git fetch` once in a terminal on this machine so the credentials get stored.",
      details,
    );
  }
  if (e?.killed || e?.signal === "SIGTERM") return new GitError(`${context}: git took too long and was stopped.`, "TIMEOUT", undefined, details);
  const first = lines.find((l) => /^(fatal|error):/i.test(l)) ?? lines[0] ?? "git command failed";
  return new GitError(`${context}: ${first.replace(/^(fatal|error):\s*/i, "")}`, undefined, undefined, details);
}

export async function isGitRepo(path: string): Promise<boolean> {
  if (!path || !existsSync(path)) return false;
  try {
    const out = await git(path, ["rev-parse", "--is-inside-work-tree"]);
    return out.trim() === "true";
  } catch {
    return false;
  }
}

// Creates a brand-new local repo at `repoPath` (creating the directory if needed) with an
// initial empty commit, so `defaultBranch` immediately exists as a real branch ref — lets a
// project be created without pointing at a pre-existing repo. Uses inline `-c user.*` so it
// doesn't depend on the host having a global git identity configured.
export async function initRepo(repoPath: string, defaultBranch: string): Promise<void> {
  mkdirSync(repoPath, { recursive: true });
  await git(repoPath, ["init"]);
  await git(repoPath, ["symbolic-ref", "HEAD", `refs/heads/${defaultBranch}`]);
  await git(repoPath, [
    "-c", "user.email=agent-board@localhost",
    "-c", "user.name=agent-board",
    "commit", "--allow-empty", "-m", "Initial commit",
  ]);
}

// True for anything that looks like a git remote (URL or scp-like git@host:path) rather than
// a local filesystem path, so the "repo path" field can accept either.
export function isRepoUrl(input: string): boolean {
  const s = input.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^[\w.-]+@[\w.-]+:/.test(s);
}

// Best-effort project name derived from a remote URL, for the default clone destination
// (e.g. "https://github.com/user/my-repo.git" -> "my-repo").
export function repoNameFromUrl(url: string): string {
  const cleaned = url.trim().replace(/\.git\/?$/, "").replace(/\/+$/, "");
  const last = cleaned.split(/[/:]/).filter(Boolean).pop() || "project";
  return slugify(last);
}

export async function cloneRepo(url: string, destPath: string): Promise<void> {
  mkdirSync(dirname(destPath), { recursive: true });
  await execFileAsync("git", ["clone", url, destPath], {
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

// The branch a freshly cloned repo actually checked out (its remote's HEAD) — may not be
// "main", so callers can pre-fill the project's default branch with the real one.
export async function currentBranch(repoPath: string): Promise<string | null> {
  try {
    const out = await git(repoPath, ["symbolic-ref", "--short", "HEAD"]);
    return out.trim() || null;
  } catch {
    return null;
  }
}

export async function branchExists(repoPath: string, branch: string): Promise<boolean> {
  try {
    await git(repoPath, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

// Any commit-ish: local branch, remote-tracking branch (origin/x), tag or sha.
export async function refExists(repoPath: string, ref: string): Promise<boolean> {
  try {
    await git(repoPath, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

export async function listBranches(repoPath: string): Promise<string[]> {
  const out = await git(repoPath, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]);
  return out.split("\n").map((s) => s.trim()).filter(Boolean);
}

// Remote-tracking branches ("origin/feature-x"), without the symbolic origin/HEAD.
export async function listRemoteBranches(repoPath: string): Promise<string[]> {
  const out = await git(repoPath, ["for-each-ref", "--format=%(refname:short)", "refs/remotes"]);
  return out
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s.includes("/") && !s.endsWith("/HEAD"));
}

export async function hasRemote(repoPath: string, remote = "origin"): Promise<boolean> {
  try {
    const out = await git(repoPath, ["remote"]);
    return out.split("\n").map((s) => s.trim()).includes(remote);
  } catch {
    return false;
  }
}

export async function fetchRemote(repoPath: string, branch?: string, timeoutMs = 60_000): Promise<void> {
  await git(repoPath, ["fetch", "--prune", "origin", ...(branch ? [branch] : [])], { timeoutMs });
}

export async function setLocalConfig(repoPath: string, key: string, value: string): Promise<void> {
  await git(repoPath, ["config", key, value]);
}

// Letters NFKD doesn't decompose into an ASCII base + combining mark.
const TRANSLITERATE: Record<string, string> = { ł: "l", Ł: "L", đ: "d", Đ: "D", ß: "ss", æ: "ae", Æ: "AE", ø: "o", Ø: "O", œ: "oe", Œ: "OE" };

export function slugify(input: string): string {
  return (
    input
      .replace(/[łŁđĐßæÆøØœŒ]/g, (c) => TRANSLITERATE[c] ?? c)
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || "workspace"
  );
}

// Picks a unique branch name (the desired name + optional numeric suffix).
export async function uniqueBranchName(repoPath: string, desired: string): Promise<string> {
  if (!(await branchExists(repoPath, desired))) return desired;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${desired}-${i}`;
    if (!(await branchExists(repoPath, candidate))) return candidate;
  }
  return `${desired}-${Date.now()}`;
}

// Worktree folder for a branch (or any name): <repo>/.worktrees/<name with slashes flattened>.
export function worktreePathFor(repoPath: string, name: string): string {
  return join(repoPath, WORKTREES_SUBDIR, name.replace(/[\\/]+/g, "-"));
}

// Keeps the worktrees folder out of the main checkout's `git status` (and out of `git add -A`)
// without touching the tracked .gitignore: appends it to the repo-local info/exclude.
export async function ensureWorktreesExcluded(repoPath: string): Promise<void> {
  const common = (await git(repoPath, ["rev-parse", "--git-common-dir"])).trim();
  const file = join(isAbsolute(common) ? common : resolve(repoPath, common), "info", "exclude");
  const line = `/${WORKTREES_SUBDIR}/`;
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (current.split(/\r?\n/).some((l) => l.trim() === line)) return;
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${current && !current.endsWith("\n") ? "\n" : ""}${line}\n`);
}

// Creates a new branch + worktree (maximum automation when creating a workspace). --no-track:
// a branch started from origin/<base> must not get origin/<base> as its upstream.
export async function worktreeAddNew(
  repoPath: string,
  worktreePath: string,
  branch: string,
  baseBranch: string,
): Promise<void> {
  await git(repoPath, ["worktree", "add", "--no-track", "-b", branch, worktreePath, baseBranch]);
}

// Worktree na nowej gałęzi od wskazanego commita/refa, bez śledzenia zdalnej gałęzi.
export async function worktreeAddAt(repoPath: string, worktreePath: string, branch: string, ref: string): Promise<void> {
  await git(repoPath, ["worktree", "add", "--no-track", "-b", branch, worktreePath, ref]);
}

// A worktree without a branch of its own (reviews, read-only investigation, team actions
// without a task such as triage).
export async function worktreeAddDetached(repoPath: string, worktreePath: string, ref: string): Promise<void> {
  await git(repoPath, ["worktree", "add", "--detach", worktreePath, ref]);
}

export async function fetchOrigin(repoPath: string, ...refs: string[]): Promise<void> {
  await git(repoPath, ["fetch", "--quiet", "--tags", "origin", ...refs]);
}

export async function revParse(cwd: string, ref: string): Promise<string> {
  return (await git(cwd, ["rev-parse", "--verify", `${ref}^{commit}`])).trim();
}

export async function isDirty(cwd: string): Promise<boolean> {
  return (await git(cwd, ["status", "--porcelain"])).trim() !== "";
}

export async function commitsAhead(cwd: string, base: string): Promise<number> {
  return Number((await git(cwd, ["rev-list", "--count", `${base}..HEAD`])).trim());
}

// Recreates the worktree on an EXISTING branch (resume after archiving — same path!).
export async function worktreeAddExisting(
  repoPath: string,
  worktreePath: string,
  branch: string,
): Promise<void> {
  await git(repoPath, ["worktree", "add", worktreePath, branch]);
}

// A local branch tracking a remote-tracking one (e.g. a colleague's PR branch).
export async function worktreeAddTracking(
  repoPath: string,
  worktreePath: string,
  localBranch: string,
  remoteRef: string,
): Promise<void> {
  await git(repoPath, ["worktree", "add", "--track", "-b", localBranch, worktreePath, remoteRef]);
}

// Returns the path of an existing worktree for the given branch (or null). Lets callers adopt
// an already-existing worktree instead of trying to create it again (which git would reject).
export async function worktreeForBranch(repoPath: string, branch: string): Promise<string | null> {
  const list = await listWorktrees(repoPath);
  const match = list.find((w) => w.branch === branch);
  return match ? match.path : null;
}

export async function worktreeRemove(repoPath: string, worktreePath: string): Promise<void> {
  try {
    await git(repoPath, ["worktree", "remove", "--force", worktreePath]);
  } finally {
    await git(repoPath, ["worktree", "prune"]).catch(() => {});
  }
}

export async function deleteBranch(repoPath: string, branch: string, force = false): Promise<void> {
  await git(repoPath, ["branch", force ? "-D" : "-d", branch]);
}

export async function pruneWorktrees(repoPath: string): Promise<void> {
  await git(repoPath, ["worktree", "prune"]);
}

export async function listWorktrees(repoPath: string): Promise<{ path: string; branch: string }[]> {
  const out = await git(repoPath, ["worktree", "list", "--porcelain"]);
  const entries: { path: string; branch: string }[] = [];
  let cur: { path?: string; branch?: string } = {};
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) cur.path = line.slice(9).trim();
    else if (line.startsWith("branch ")) cur.branch = line.slice(7).replace("refs/heads/", "").trim();
    else if (line.trim() === "") {
      if (cur.path) entries.push({ path: cur.path, branch: cur.branch || "" });
      cur = {};
    }
  }
  if (cur.path) entries.push({ path: cur.path, branch: cur.branch || "" });
  return entries;
}

// What a worktree currently has checked out, read straight from its HEAD file — cheap enough
// to run for every workspace in a list (no git process per workspace).
export function readWorktreeHead(worktreePath: string): { branch: string | null; detached: boolean } | null {
  try {
    const dotGit = join(worktreePath, ".git");
    let gitDir = dotGit;
    if (statSync(dotGit).isFile()) {
      const m = readFileSync(dotGit, "utf8").match(/^gitdir:\s*(.+?)\s*$/m);
      if (!m) return null;
      gitDir = resolve(worktreePath, m[1]);
    }
    const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
    const ref = head.match(/^ref:\s*refs\/heads\/(.+)$/);
    return ref ? { branch: ref[1], detached: false } : { branch: null, detached: true };
  } catch {
    return null;
  }
}

export async function headCommit(worktreePath: string): Promise<string> {
  return (await git(worktreePath, ["rev-parse", "HEAD"])).trim();
}

export async function uncommittedCount(worktreePath: string): Promise<number> {
  try {
    return (await git(worktreePath, ["status", "--porcelain"])).split("\n").filter((l) => l.trim()).length;
  } catch {
    return 0;
  }
}

// Commits in `range` (e.g. "origin/master..feature"), or -1 if it can't be computed.
export async function countCommits(repoPath: string, range: string): Promise<number> {
  try {
    return Number((await git(repoPath, ["rev-list", "--count", range])).trim()) || 0;
  } catch {
    return -1;
  }
}

async function mergeBase(cwd: string, a: string, b: string): Promise<string | null> {
  try {
    return (await git(cwd, ["merge-base", a, b])).trim() || null;
  } catch {
    return null;
  }
}

async function isAncestor(cwd: string, ancestor: string, descendant: string): Promise<boolean> {
  try {
    await git(cwd, ["merge-base", "--is-ancestor", ancestor, descendant]);
    return true;
  } catch {
    return false;
  }
}

// The commit the workspace's work started from: its merge-base with the base branch — and with
// the remote-tracking copy of it, whichever is newer, so a base that moved on (pulled master,
// agent rebased onto origin/master) doesn't show other people's changes as the agent's.
export async function diffBase(worktreePath: string, baseBranch: string): Promise<{ ref: string; commit: string }> {
  const candidates = [baseBranch];
  if (!baseBranch.startsWith("origin/")) candidates.push(`origin/${baseBranch}`);
  let best: { ref: string; commit: string } | null = null;
  for (const ref of candidates) {
    if (!(await refExists(worktreePath, ref))) continue;
    const commit = await mergeBase(worktreePath, ref, "HEAD");
    if (!commit) continue;
    if (!best || (best.commit !== commit && (await isAncestor(worktreePath, best.commit, commit)))) best = { ref, commit };
  }
  return best ?? { ref: baseBranch, commit: baseBranch };
}

export interface WorkspaceGitInfo {
  baseRef: string;
  ahead: number;
  behind: number;
  files: number;
  additions: number;
  deletions: number;
  uncommitted: number;
}

export async function workspaceGitInfo(worktreePath: string, baseBranch: string): Promise<WorkspaceGitInfo> {
  const base = await diffBase(worktreePath, baseBranch);
  const [counts, shortstat, untracked, uncommitted] = await Promise.all([
    git(worktreePath, ["rev-list", "--left-right", "--count", `${base.ref}...HEAD`]).catch(() => ""),
    git(worktreePath, ["diff", "--shortstat", base.commit]).catch(() => ""),
    git(worktreePath, ["ls-files", "--others", "--exclude-standard"]).catch(() => ""),
    uncommittedCount(worktreePath),
  ]);
  const [behind, ahead] = counts.trim().split(/\s+/).map(Number);
  const num = (re: RegExp) => Number(shortstat.match(re)?.[1] ?? 0);
  return {
    baseRef: base.ref,
    ahead: ahead || 0,
    behind: behind || 0,
    files: num(/(\d+) files? changed/) + untracked.split("\n").filter((l) => l.trim()).length,
    additions: num(/(\d+) insertions?/),
    deletions: num(/(\d+) deletions?/),
    uncommitted,
  };
}

export interface DiffFile {
  path: string;
  oldPath: string | null;
  status: string; // A | M | D | R | untracked
  patch: string;
  additions: number;
  deletions: number;
  binary: boolean;
}

// Diff of the workspace against where its work started (see diffBase): committed + uncommitted
// + untracked.
export async function getDiff(worktreePath: string, baseBranch: string): Promise<DiffFile[]> {
  const { commit } = await diffBase(worktreePath, baseBranch);
  const raw = await git(worktreePath, ["-c", "core.quotepath=false", "diff", "--no-color", commit]);
  const files = parseUnifiedDiff(raw);

  // Untracked files — shown as added.
  const untrackedOut = await git(worktreePath, ["ls-files", "--others", "--exclude-standard"]);
  const untracked = untrackedOut.split("\n").map((s) => s.trim()).filter(Boolean);
  for (const path of untracked) {
    try {
      const patch = await git(worktreePath, [
        "-c", "core.quotepath=false", "diff", "--no-color", "--no-index", "/dev/null", path,
      ]).catch((e: any) => String(e.stdout || ""));
      const additions = (patch.match(/^\+/gm) || []).length;
      files.push({ path, oldPath: null, status: "untracked", patch, additions, deletions: 0, binary: /Binary files/.test(patch) });
    } catch {
      files.push({ path, oldPath: null, status: "untracked", patch: "", additions: 0, deletions: 0, binary: false });
    }
  }
  return files;
}

function parseUnifiedDiff(raw: string): DiffFile[] {
  if (!raw.trim()) return [];
  const blocks = raw.split(/(?=^diff --git )/m).filter((b) => b.startsWith("diff --git"));
  return blocks.map((block) => {
    const lines = block.split("\n");
    const header = lines[0];
    const m = header.match(/^diff --git a\/(.+?) b\/(.+)$/);
    let oldPath = m ? m[1] : "";
    let path = m ? m[2] : "";
    let status = "M";
    let binary = false;
    for (const l of lines.slice(1, 8)) {
      if (l.startsWith("new file")) status = "A";
      else if (l.startsWith("deleted file")) status = "D";
      else if (l.startsWith("rename from") || l.startsWith("rename to")) status = "R";
      if (l.startsWith("Binary files")) binary = true;
    }
    const additions = (block.match(/^\+(?!\+\+ )/gm) || []).length;
    const deletions = (block.match(/^-(?!-- )/gm) || []).length;
    return { path, oldPath: status === "R" ? oldPath : oldPath === path ? null : oldPath, status, patch: block, additions, deletions, binary };
  });
}
