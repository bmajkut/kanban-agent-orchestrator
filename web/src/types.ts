export interface Project {
  id: string;
  name: string;
  repoPath: string;
  defaultBranch: string;
  createdAt: number;
  available?: boolean;
}

export interface Stage {
  id: string;
  projectId: string;
  name: string;
  position: number;
}

export type Priority = "low" | "medium" | "high" | "urgent";

export interface Task {
  id: string;
  projectId: string;
  stageId: string;
  title: string;
  description: string;
  priority: Priority;
  position: number;
  createdAt: number;
  // cykl zespołu agentów (brak = task ręczny)
  autoState?: string | null;
  autoKind?: string | null;
  waitReason?: string | null;
  issueNumber?: number | null;
  issueUrl?: string | null;
  prNumber?: number | null;
  prUrl?: string | null;
  rounds?: number;
  ownerAgentId?: string | null;
  autoData?: Record<string, any> | null;
}

export type RuntimeStatus = "idle" | "running" | "waiting-for-input" | "exited";

export interface Workspace {
  id: string;
  taskId: string;
  name: string;
  branch: string;
  worktreePath: string | null;
  baseBranch: string;
  agentType: string;
  agentSessionId: string | null;
  runtimeStatus: RuntimeStatus;
  status: "active" | "archived";
  isPrimary: boolean;
  createdAt: number;
  live?: boolean;
  agentId?: string | null;
  takenOver?: boolean;
  taskTitle?: string; // dołączany przez globalne API listy workspace'ów
  projectName?: string; // dołączany przez globalne API listy workspace'ów
}

export interface DiffFile {
  path: string;
  oldPath: string | null;
  status: string;
  patch: string;
  additions: number;
  deletions: number;
  binary: boolean;
}
