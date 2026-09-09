import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { PROJECTS_DIR } from "../config.ts";
import { isGitRepo, slugify } from "../git/gitService.ts";

export interface FsEntry {
  name: string;
  path: string;
}

export interface BrowseResult {
  path: string;
  parent: string | null;
  exists: boolean;
  isGitRepo: boolean;
  entries: FsEntry[];
  error: string | null;
}

function expandHome(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return join(homedir(), p.slice(2));
  return p;
}

// Lists subdirectories of the given path (or the home directory if omitted), for the
// repo-path folder picker. Hidden directories (.git, .worktrees, ...) are filtered out.
export async function browse(rawPath: string | undefined): Promise<BrowseResult> {
  const target = resolve(expandHome(rawPath?.trim() || homedir()));
  let exists = false;
  let entries: FsEntry[] = [];
  let error: string | null = null;
  try {
    exists = existsSync(target) && statSync(target).isDirectory();
    if (exists) {
      entries = readdirSync(target, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith("."))
        .map((e) => ({ name: e.name, path: join(target, e.name) }))
        .sort((a, b) => a.name.localeCompare(b.name));
    }
  } catch (e: any) {
    error = e.message;
  }
  const parent = target === dirname(target) ? null : dirname(target);
  const repo = exists && (await isGitRepo(target));
  return { path: target, parent, exists, isGitRepo: repo, entries, error };
}

// Default location for a repo created without an explicit path: PROJECTS_DIR/<slugified name>.
export function defaultRepoPath(name: string): string {
  return join(PROJECTS_DIR, slugify(name || "project"));
}

export function pathExists(path: string): boolean {
  return existsSync(path);
}
