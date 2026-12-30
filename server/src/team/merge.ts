import * as gitSvc from "../git/gitService.ts";
import type { Automation, Task } from "../db/schema.ts";
import * as cycle from "./cycle.ts";
import * as github from "./github.ts";
import { getAgent, getAutomation, getProject, getTask, isPaused, patchTask } from "./store.ts";

// Merging the team's own PRs into the main branch — only when the user turned it on for the project.
// The user's PRs are never merged, and nothing here deploys anything.

export const MERGE_METHODS = ["squash", "merge", "rebase"];
const merging = new Set<string>();

// "dir/" = that directory anywhere in the path; otherwise a file name or a path, * matches anything.
export function isProtected(path: string, patterns: string): boolean {
  const p = path.toLowerCase();
  return patterns.toLowerCase().split(",").map((x) => x.trim().replace(/^\.?\//, "")).filter(Boolean).some((pat) => {
    if (pat.endsWith("/") && !pat.includes("*")) return `/${p}`.includes(`/${pat}`);
    const re = new RegExp(`^${pat.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*")}${pat.endsWith("/") ? ".*" : ""}$`);
    return re.test(pat.includes("/") ? p : p.split("/").at(-1)!);
  });
}

// null = merge now; "" = not yet, try again at the next check; text = the user has to merge.
async function obstacle(task: Task, a: Automation, cwd: string): Promise<string | null> {
  const owner = getAgent(task.ownerAgentId!);
  // Without a person in between, agents reacting to each other's merges could go on forever.
  if (owner?.trigger === "merged") return "opened by an agent that runs after merges";
  const gates = cycle.gatesOf(task);
  if (!gates.some((j) => j.kind === "review") || gates.some((j) => j.status !== "succeeded" || cycle.isBlockingReview(j.result))) return "this version has no complete approval";
  if (cycle.holdingOf(task).length) return "review remarks are still open";
  const pr = await github.viewPr(cwd, a.repo!, task.prNumber!);
  if (pr.state !== "open" || pr.sha !== task.prSha) return "";
  if (pr.draft) return "the PR is a draft";
  if (pr.base !== getProject(task.projectId)!.defaultBranch) return `it targets ${pr.base}`;
  if (pr.checks === "none") return "the repository has no checks for it";
  if (pr.checks !== "success" || !pr.mergeable) return "";
  await gitSvc.fetchOrigin(cwd);
  await gitSvc.fetchOrigin(cwd, `pull/${pr.number}/head`);
  const files = (await gitSvc.git(cwd, ["diff", "--name-only", "--no-renames", "-z", `origin/${pr.base}...${pr.sha}`])).split("\0").filter(Boolean);
  const held = files.filter((f) => isProtected(f, a.mergeHold));
  return held.length ? `it changes ${held.slice(0, 3).join(", ")}${held.length > 3 ? ` and ${held.length - 3} more` : ""}` : null;
}

// Never throws: a failed merge leaves the PR waiting and is tried again at the next check.
export async function tryMerge(taskId: string): Promise<void> {
  const task = getTask(taskId);
  const a = task && getAutomation(task.projectId);
  if (!task || !a?.enabled || !a.autoMerge || isPaused() || task.autoState !== "awaiting_merge" || !task.ownerAgentId || !task.prNumber || !task.prSha || merging.has(taskId)) return;
  merging.add(taskId);
  const cwd = getProject(task.projectId)!.repoPath;
  const wait = (waitReason: string) => {
    if (getTask(taskId)?.autoState === "awaiting_merge") patchTask(taskId, { waitReason });
  };
  try {
    const why = await obstacle(task, a, cwd);
    if (why) return wait(`PR ready — waiting for your merge: ${why}`);
    if (why === "") return;
    // The settings or the task may have changed in the meantime.
    const now = getTask(taskId);
    if (isPaused() || !getAutomation(task.projectId)?.enabled || !getAutomation(task.projectId)?.autoMerge || now?.autoState !== "awaiting_merge" || now.prSha !== task.prSha) return;
    await github.mergePr(cwd, a.repo!, task.prNumber, task.prSha, a.autoMerge);
    await cycle.onPrUpdate(taskId, await github.viewPr(cwd, a.repo!, task.prNumber));
  } catch (e: any) {
    console.warn(`[team] merge of PR #${task.prNumber}: ${e.message}`);
    wait(`Merging failed: ${e.message}`);
  } finally {
    merging.delete(taskId);
  }
}
