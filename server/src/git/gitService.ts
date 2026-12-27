import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { WORKTREES_SUBDIR } from "../config.ts";

const execFileAsync = promisify(execFile);

export async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
    maxBuffer: 64 * 1024 * 1024,
    // Under pm2 (fork mode, no attached console) each git.exe would otherwise pop a fresh
    // console window on Windows — CREATE_NO_WINDOW keeps these frequent calls in the background.
    windowsHide: true,
  });
  return stdout;
}

export async function isGitRepo(path: string): Promise<boolean> {
  if (!existsSync(path)) return false;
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
  await execFileAsync("git", ["clone", url, destPath], { maxBuffer: 64 * 1024 * 1024, windowsHide: true });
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

export async function listBranches(repoPath: string): Promise<string[]> {
  const out = await git(repoPath, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]);
  return out.split("\n").map((s) => s.trim()).filter(Boolean);
}

export function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "workspace"
  );
}

// Picks a unique branch name (slug + optional numeric suffix).
export async function uniqueBranchName(repoPath: string, base: string): Promise<string> {
  const slug = slugify(base);
  if (!(await branchExists(repoPath, slug))) return slug;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${slug}-${i}`;
    if (!(await branchExists(repoPath, candidate))) return candidate;
  }
  return `${slug}-${Date.now()}`;
}

export function worktreePathFor(repoPath: string, branch: string): string {
  return join(repoPath, WORKTREES_SUBDIR, branch);
}

// Creates a new branch + worktree (maximum automation when creating a workspace).
export async function worktreeAddNew(
  repoPath: string,
  worktreePath: string,
  branch: string,
  baseBranch: string,
): Promise<void> {
  await git(repoPath, ["worktree", "add", "-b", branch, worktreePath, baseBranch]);
}

// Worktree na nowej gałęzi od wskazanego commita/refa, bez śledzenia zdalnej gałęzi.
export async function worktreeAddAt(repoPath: string, worktreePath: string, branch: string, ref: string): Promise<void> {
  await git(repoPath, ["worktree", "add", "--no-track", "-b", branch, worktreePath, ref]);
}

// Worktree bez gałęzi (tymczasowy — akcje bez taska, np. triage).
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

export interface DiffFile {
  path: string;
  oldPath: string | null;
  status: string; // A | M | D | R | untracked
  patch: string;
  additions: number;
  deletions: number;
  binary: boolean;
}

// Diff of the workspace against the base branch: committed + uncommitted (two-dot) + untracked.
export async function getDiff(worktreePath: string, baseBranch: string): Promise<DiffFile[]> {
  const raw = await git(worktreePath, ["-c", "core.quotepath=false", "diff", "--no-color", baseBranch]);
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
