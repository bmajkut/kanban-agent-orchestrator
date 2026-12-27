import type { Agent, Automation, GithubIssue, Task } from "../db/schema.ts";
import * as github from "./github.ts";
import { coreAgent, customAgents, getAutomation, listAgents } from "./store.ts";

// Which GitHub issues and PRs an agent takes on. The team has one label, an agent may have its own instead.
// Work the team started itself (its PRs, issues reported by agents) never needs a label.

type Kind = "issue" | "pr";
const norm = (s: string) => s.trim().toLowerCase(); // GitHub labels are case-insensitive
const has = (labels: string[], label: string) => labels.some((l) => norm(l) === norm(label));

// null = the agent takes everything.
export function labelFor(agent: Agent | undefined, auto: Automation, kind: Kind): string | null {
  return agent?.label ?? ((kind === "issue" ? auto.labelIssues : auto.labelPrs) ? auto.label : null);
}
const wants = (agent: Agent | undefined, auto: Automation, kind: Kind, labels: string[]) => {
  const label = labelFor(agent, auto, kind);
  return !label || has(labels, label);
};

export const issueLabel = (projectId: string) => labelFor(coreAgent(projectId, "triage"), getAutomation(projectId)!, "issue");
export const prLabel = (projectId: string) => labelFor(coreAgent(projectId, "reviewer"), getAutomation(projectId)!, "pr");

export const wantsIssue = (projectId: string, i: Pick<GithubIssue, "body" | "labels">) =>
  github.isFromKao(i.body) || wants(coreAgent(projectId, "triage"), getAutomation(projectId)!, "issue", i.labels ?? []);

const prAgents = (projectId: string) => [coreAgent(projectId, "reviewer"), ...customAgents(projectId, "pr_version")].filter((x) => !!x);
export const wantsPr = (projectId: string, labels: string[]) => prAgents(projectId).some((ag) => wants(ag, getAutomation(projectId)!, "pr", labels));

// The team's own PR always gets the Reviewer; an agent with its own label joins only when the PR or its issue has it.
export function reviewersOf(task: Task, labels: string[]): Agent[] {
  const auto = getAutomation(task.projectId)!;
  return prAgents(task.projectId).filter((ag) => (task.ownerAgentId && (ag.kind === "core" || !ag.label) ? true : wants(ag, auto, "pr", labels)));
}
export const afterMergeAgents = (task: Task, labels: string[]) => customAgents(task.projectId, "merged").filter((ag) => !ag.label || has(labels, ag.label));

export function parseLabel(v: unknown): string {
  const s = String(v ?? "").trim();
  if (s.length > 50 || s.includes(",")) throw new Error("a label can have up to 50 characters and no commas");
  return s;
}

// So the labels can be picked on GitHub right away. Failure is harmless: adding a label creates it as well.
export async function createLabels(projectId: string, cwd: string): Promise<void> {
  const a = getAutomation(projectId);
  if (!a?.enabled || !a.repo) return;
  const all = [a.labelIssues || a.labelPrs ? a.label : null, ...listAgents(projectId).map((x) => x.label)].filter((x) => !!x) as string[];
  for (const l of new Set(all)) await github.createLabel(cwd, a.repo, l).catch((e) => console.warn(`[team] label ${l}: ${e.message}`));
}
