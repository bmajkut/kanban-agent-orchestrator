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
export interface Automation {
  projectId: string;
  enabled: boolean;
  repo: string | null;
  login: string | null;
  trustedAuthors: string;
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
  enable: (p: string) => req<Automation>("POST", `/projects/${p}/automation/enable`),
  disable: (p: string) => req<Automation>("POST", `/projects/${p}/automation/disable`),
  sync: (p: string) => req<Automation>("POST", `/projects/${p}/sync`),
  release: (p: string) => req<Task>("POST", `/projects/${p}/release`),
  agents: (p: string) => req<Agent[]>("GET", `/projects/${p}/agents`),
  createTeam: (p: string) => req<Agent[]>("POST", `/projects/${p}/team`),
  createAgent: (p: string, v: Partial<Agent>) => req<Agent>("POST", `/projects/${p}/agents`, v),
  saveAgent: (id: string, v: Partial<Agent>) => req<Agent>("PATCH", `/agents/${id}`, v),
  deleteAgent: (id: string) => req("DELETE", `/agents/${id}`),
  rules: (id: string) => req<{ contract: string; defaultInstruction: string | null }>("GET", `/agents/${id}/rules`),
  jobs: (id: string) => req<Job[]>("GET", `/agents/${id}/jobs`),
  run: (id: string, hint: string) => req("POST", `/agents/${id}/run`, { hint }),
  issues: (p: string) => req<{ issues: Issue[]; foreignPrs: ForeignPr[] }>("GET", `/projects/${p}/issues`),
  triage: (id: string, hint: string) => req("POST", `/issues/${id}/triage`, { hint }),
  triageAll: (p: string) => req<number>("POST", `/projects/${p}/issues/triage-all`),
  accept: (id: string, hint: string) => req<Task>("POST", `/issues/${id}/accept`, { hint }),
  reviewPr: (p: string, n: number) => req<Task>("POST", `/projects/${p}/prs/${n}/review`),
  decide: (taskId: string, action: "resume" | "finish", comment = "") => req<Task>("POST", `/tasks/${taskId}/decision`, { action, comment }),
  takeOver: (wsId: string) => req("POST", `/workspaces/${wsId}/takeover`),
};

export const STATE_LABEL: Record<string, string> = {
  ready: "w kolejce",
  developing: "w realizacji",
  reviewing: "w review",
  changes_requested: "poprawki",
  awaiting_merge: "czeka na merge",
  awaiting_human: "czeka na mnie",
  merged: "czeka na wydanie",
  releasing: "wdrażanie",
  testing: "testy",
  closed: "zakończone",
};
export const JOB_LABEL: Record<string, string> = { queued: "w kolejce", running: "pracuje", publishing: "publikuje", succeeded: "gotowe", failed: "błąd", cancelled: "anulowane" };
export const TRIGGER_LABEL: Record<string, string> = {
  pr_version: "nowa wersja PR",
  merged: "po merge",
  staging: "po wdrożeniu na staging",
  schedule: "według harmonogramu",
  manual: "tylko ręcznie",
};
export const OUTPUT_LABEL: Record<string, string> = { report: "raport", pr_comment: "komentarz w PR", issues: "nowe issues", pull_request: "PR ze zmianami" };
export const OUTPUTS: Record<string, string[]> = {
  pr_version: ["report", "pr_comment", "issues"],
  merged: ["report", "issues", "pull_request"],
  staging: ["report", "issues"],
  schedule: ["report", "issues", "pull_request"],
  manual: ["report", "issues", "pull_request"],
};
export const isWaiting = (s?: string | null) => s === "awaiting_human" || s === "awaiting_merge";
