import { req } from "../api.ts";
import type { Task } from "../types.ts";

export interface Agent {
  id: string;
  projectId: string;
  kind: "core" | "custom";
  role: string;
  name: string;
  instruction: string;
  model: string | null;
  timeoutMin: number;
  enabled: boolean;
  trigger: string | null;
  schedule: string | null;
  output: string | null;
  permissions: "read" | "full";
  blocking: boolean;
  label: string | null;
  blocked: string | null;
  queued: number;
  current: { id: string; kind: string; status: string; workspaceId: string | null; taskId: string | null; startedAt: number } | null;
}
export interface Job {
  id: string;
  kind: string;
  status: string;
  error: string | null;
  attempts: number;
  taskId: string | null;
  workspaceId: string | null;
  result: any;
  subject: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}
export interface Step {
  id: number;
  kind: "text" | "tool" | "attempt" | "error";
  tool: string | null;
  title: string;
  failed: boolean;
  at: number;
  finishedAt: number | null;
  more: boolean;
}
export interface JobActivity extends Omit<Job, "subject" | "taskId" | "workspaceId"> {
  agentName: string;
  plan: string | null;
  question: string | null;
  steps: Step[];
}
export interface Automation {
  projectId: string;
  enabled: boolean;
  repo: string | null;
  login: string | null;
  trustedAuthors: string;
  label: string;
  labelIssues: boolean;
  labelPrs: boolean;
  autoMerge: "" | "squash" | "merge" | "rebase";
  mergeHold: string;
  stageTodo: string | null;
  stageProgress: string | null;
  stageReview: string | null;
  stageDone: string | null;
  stagingDeployCommand: string;
  stagingUrl: string;
  healthcheckUrl: string;
  releaseMinPrs: number;
  releaseMaxAgeH: number;
  maxRounds: number;
  maxOpenPrs: number;
  maxIssuesPerRun: number;
  lastSyncAt: number | null;
  lastError: string | null;
}
export interface Issue {
  id: string;
  number: number;
  title: string;
  author: string;
  url: string;
  state: "open" | "closed";
  trusted: boolean;
  picked: boolean;
  triageStatus: string;
  triageReason: string | null;
  taskId: string | null;
  taskActive: boolean;
}
export interface ForeignPr {
  number: number;
  title: string;
  author: string;
  url: string;
  reason?: "author" | "label" | "skipped";
}
export interface Waiting {
  id: string;
  title: string;
  projectName: string;
  autoState: string;
  autoKind: string;
  phase: string | null;
  waitReason: string | null;
  prUrl: string | null;
  prNumber: number | null;
  issueUrl: string | null;
  issueNumber: number | null;
  ownerAgentId: string | null;
}
export interface Overview {
  paused: boolean;
  maxConcurrency: number;
  usagePausedUntil: number | null;
  running: number;
  activeInstance: boolean;
  yolo: boolean;
  waiting: Waiting[];
}

export const teamApi = {
  overview: () => req<Overview>("GET", "/team/overview"),
  stop: () => req("POST", "/team/stop"),
  resume: () => req("POST", "/team/resume"),
  settings: (maxConcurrency: number) => req("PATCH", "/team/settings", { maxConcurrency }),
  automation: (p: string) => req<Automation>("GET", `/projects/${p}/automation`),
  saveAutomation: (p: string, v: Partial<Automation>) => req<Automation>("PATCH", `/projects/${p}/automation`, v),
  existing: (p: string) => req<{ issues: number; prs: number }>("GET", `/projects/${p}/automation/existing`),
  enable: (p: string, v: { existingIssues: boolean; existingPrs: boolean }) => req<Automation>("POST", `/projects/${p}/automation/enable`, v),
  disable: (p: string) => req<Automation>("POST", `/projects/${p}/automation/disable`),
  sync: (p: string) => req<Automation>("POST", `/projects/${p}/sync`),
  release: (p: string) => req<Task>("POST", `/projects/${p}/release`),
  agents: (p: string) => req<Agent[]>("GET", `/projects/${p}/agents`),
  createTeam: (p: string) => req<Agent[]>("POST", `/projects/${p}/team`),
  createAgent: (p: string, v: Partial<Agent>) => req<Agent>("POST", `/projects/${p}/agents`, v),
  saveAgent: (id: string, v: Partial<Agent>) => req<Agent>("PATCH", `/agents/${id}`, v),
  deleteAgent: (id: string) => req("DELETE", `/agents/${id}`),
  rules: (id: string) => req<{ contract: string; defaultInstruction: string | null }>("GET", `/agents/${id}/rules`),
  jobActivity: (id: string) => req<JobActivity[]>("GET", `/jobs/${id}/activity`),
  workspaceActivity: (id: string) => req<JobActivity[]>("GET", `/workspaces/${id}/activity`),
  step: (id: number) => req<{ detail: string | null; output: string | null }>("GET", `/steps/${id}`),
  jobs: (id: string) => req<Job[]>("GET", `/agents/${id}/jobs`),
  run: (id: string, hint: string) => req("POST", `/agents/${id}/run`, { hint }),
  issues: (p: string) => req<{ issues: Issue[]; foreignPrs: ForeignPr[] }>("GET", `/projects/${p}/issues`),
  triage: (id: string, hint: string) => req("POST", `/issues/${id}/triage`, { hint }),
  triageAll: (p: string) => req<number>("POST", `/projects/${p}/issues/triage-all`),
  accept: (id: string, hint: string) => req<Task>("POST", `/issues/${id}/accept`, { hint }),
  reviewPr: (p: string, n: number) => req<Task>("POST", `/projects/${p}/prs/${n}/review`),
  decide: (taskId: string, action: "resume" | "finish" | "merged", comment = "") => req<Task>("POST", `/tasks/${taskId}/decision`, { action, comment }),
  ask: (wsId: string, question: string) => req("POST", `/workspaces/${wsId}/ask`, { question }),
  change: (wsId: string, text: string) => req("POST", `/workspaces/${wsId}/change`, { text }),
  takeOver: (wsId: string) => req("POST", `/workspaces/${wsId}/takeover`),
};

export const STATE_LABEL: Record<string, string> = {
  ready: "queued",
  developing: "in development",
  reviewing: "in review",
  changes_requested: "rework",
  awaiting_merge: "waiting for merge",
  awaiting_human: "waiting for me",
  merged: "waiting for release",
  releasing: "deploying",
  testing: "testing",
  closed: "finished",
};
export const STATE_TIP: Record<string, string> = {
  ready: "Accepted. The Developer starts when an agent is free.",
  developing: "The Developer is writing the change.",
  reviewing: "Waiting for GitHub checks, then for the Reviewer.",
  changes_requested: "The Developer is fixing review findings, failed checks or a conflict.",
  awaiting_merge: "The PR passed review and waits to be merged on GitHub. The reason is on the task.",
  awaiting_human: "The agents stopped here and need your answer or decision.",
  merged: "Merged. The team takes it from here: staging, tests, then closing the issue. You don't have to do anything.",
  releasing: "The version is being deployed to staging.",
  testing: "The Tester is checking the change on staging.",
  closed: "Nothing more to do here.",
};
export const JOB_LABEL: Record<string, string> = { queued: "queued", running: "working", publishing: "publishing", succeeded: "done", failed: "failed", cancelled: "cancelled" };
export const TRIGGER_LABEL: Record<string, string> = {
  pr_version: "new PR version",
  merged: "after merge",
  staging: "after staging deploy",
  schedule: "on a schedule",
  manual: "manual only",
};
export const OUTPUT_LABEL: Record<string, string> = { report: "report", pr_comment: "PR comment", issues: "new issues", pull_request: "PR with changes" };
export const OUTPUTS: Record<string, string[]> = {
  pr_version: ["report", "pr_comment", "issues"],
  merged: ["report", "issues", "pull_request"],
  staging: ["report", "issues"],
  schedule: ["report", "issues", "pull_request"],
  manual: ["report", "issues", "pull_request"],
};
const WHAT: Record<string, string> = {
  develop: "The work",
  review: "The review",
  "conflict with the base branch": "Conflict with the main branch: the fix",
  "failed checks": "Failed checks: the fix",
  "review remarks": "Review remarks: the fix",
  "owner's feedback": "Your feedback: the fix",
};
// Why the next step of a task has not started yet.
export function queueNote(q: NonNullable<Task["queue"]>): string {
  const what = WHAT[q.what] ?? "The next step";
  const at = q.until ? new Date(q.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  if (q.hold === "stopped") return `${what} waits: all agents are stopped`;
  if (q.hold === "limit") return `${what} waits for the Claude limit to reset at ${at}`;
  if (q.hold === "retry") return `${what} will be tried again at ${at}`;
  return `${what} ${q.ahead ? `waits in the queue, ${q.ahead} ahead` : "is next in the queue"}`;
}
export const isWaiting = (s?: string | null) => s === "awaiting_human" || s === "awaiting_merge";
